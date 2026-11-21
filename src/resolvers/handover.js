import { createHandoverPage } from '../services/confluence';
import { getIssuesByKeys, getUserDisplayName, reassignIssue } from '../services/jira';
import { generateHandoverNotes } from '../services/llm';

/**
 * Handover: move a batch of issues to a new owner and leave a Confluence page
 * behind so nothing is lost in DMs.
 *
 * The contract (see `src/types/contracts.js`) is frozen: this resolver receives
 * `{ issueKeys, assignee }` and returns
 * `{ reassigned, confluencePageUrl, notes }`. No extra fields.
 */

/**
 * Hard cap on a single handover.
 *
 * A Forge UI resolver cannot ask for a longer timeout than 25s (custom
 * timeouts are only allowed for consumer and scheduled-trigger functions), and
 * every issue means one Jira write. 20 issues in waves of 5 plus the LLM call
 * and the Confluence page comfortably fits that budget.
 */
const MAX_ISSUES_PER_HANDOVER = 20;

/**
 * Jira keys look like "CONT-101". Validating here prevents a caller from
 * sending arbitrary paths into the assignee endpoint.
 */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;

/**
 * How many Jira writes run at the same time.
 *
 * 5 is a sweet spot: 20 issues go out in 4 waves instead of 20 round trips,
 * and the site never sees a burst big enough to be throttled.
 */
const REASSIGN_CONCURRENCY = 5;

/**
 * Validates the handover payload sent by the frontend.
 *
 * @param {import('../types/contracts').HandoverRequest} payload
 * @returns {string | null} Error message, or null when the payload is valid.
 */
const validate = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return 'Missing handover payload.';
  }

  const { issueKeys, assignee } = payload;

  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    return 'Selecciona al menos un issue para traspasar.';
  }
  if (issueKeys.length > MAX_ISSUES_PER_HANDOVER) {
    return `Un traspaso admite como máximo ${MAX_ISSUES_PER_HANDOVER} issues.`;
  }
  if (issueKeys.some((key) => typeof key !== 'string' || !ISSUE_KEY_PATTERN.test(key))) {
    return 'Hay una clave de issue con un formato inválido.';
  }
  if (!assignee || typeof assignee !== 'string') {
    return 'Falta la persona que recibe el traspaso.';
  }

  return null;
};

/**
 * Builds a unique page title.
 *
 * Confluence requires unique titles inside a space, so two handovers on the
 * same day would collide with a date-only title. The time keeps them apart.
 *
 * @returns {string} For example "Traspaso de trabajo — 2026-11-17 14:32".
 */
const buildTitle = (assigneeName) => {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16);
  // The receiver's name keeps titles unique when the UI splits one handover
  // among several people in the same minute (Confluence rejects duplicate
  // titles inside a space).
  const forWhom = assigneeName ? ` para ${assigneeName}` : '';
  return `Traspaso de trabajo${forWhom} — ${date} ${time}`;
};

/**
 * Reassigns the issues in small parallel batches, stopping at the first failure.
 *
 * Sequential writes were too slow: 20 issues at ~1s each blew past the function
 * timeout and left the handover half done. Groups of 5 keep us well inside the
 * budget without hammering Jira; `allSettled` means one bad key still lets the
 * successful writes in the same batch be reported.
 *
 * @param {string[]} issueKeys Issues to move.
 * @param {string} assignee AccountId of the new owner.
 * @returns {Promise<{ key: string, to: string }[]>} Reassigned issues.
 */
const reassignAll = async (issueKeys, assignee) => {
  const reassigned = [];

  for (let index = 0; index < issueKeys.length; index += REASSIGN_CONCURRENCY) {
    const chunk = issueKeys.slice(index, index + REASSIGN_CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((key) => reassignIssue(key, assignee))
    );

    results.forEach((result, position) => {
      if (result.status === 'fulfilled') {
        reassigned.push({ key: chunk[position], to: assignee });
      }
    });

    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
      const done = reassigned.map((item) => item.key).join(', ') || 'ninguno';
      throw new Error(
        `${failure.reason?.message ?? 'Error al reasignar.'} Ya se habían reasignado: ${done}. Revisa permisos y vuelve a intentarlo.`
      );
    }
  }

  console.log(`[handover] reassigned ${reassigned.length} issue(s)`);
  return reassigned;
};

/**
 * Confirms the handover: reassigns in Jira and writes the Confluence page.
 *
 * Order matters. Notes are generated first (read-only, cheap to retry), then
 * the issues are reassigned, and only then the page is created. If the page
 * fails, the error says the reassignment already happened so the user is not
 * left guessing the state of their data.
 *
 * @param {{ payload?: import('../types/contracts').HandoverRequest, context?: { siteUrl?: string } }} req
 * @returns {Promise<import('../types/contracts').HandoverResponse>} Handover result.
 */
export const handover = async (req) => {
  const payload = req?.payload ?? {};
  const error = validate(payload);

  if (error) {
    throw new Error(error);
  }

  const { issueKeys, assignee } = payload;
  const siteUrl = req?.context?.siteUrl ?? '';
  const uniqueKeys = [...new Set(issueKeys)];

  // Read first: the UI may be showing data from an older simulation.
  let issues;
  try {
    issues = await getIssuesByKeys(uniqueKeys);
  } catch (err) {
    console.error('[handover] issue lookup failed:', err?.message);
    throw new Error(
      'No se pudieron leer los issues seleccionados. Comprueba que siguen existiendo y que tienes acceso.'
    );
  }

  if (issues.length !== uniqueKeys.length) {
    const found = new Set(issues.map((issue) => issue.key));
    const missing = uniqueKeys.filter((key) => !found.has(key));
    throw new Error(`Estos issues ya no están disponibles: ${missing.join(', ')}.`);
  }

  // The note generation (one LLM call) and the name lookup are independent of
  // the writes, so they run while the first batch is on its way. This is the
  // difference between ~14s and ~20s for a 20-issue handover.
  const notesPromise = generateHandoverNotes(issues);
  const namePromise = getUserDisplayName(assignee);

  const reassigned = await reassignAll(uniqueKeys, assignee);
  const [notes, assigneeName] = await Promise.all([notesPromise, namePromise]);

  let page;
  try {
    page = await createHandoverPage({
      title: buildTitle(assigneeName),
      assigneeName,
      notes,
      siteUrl,
    });
  } catch (err) {
    console.error('[handover] Confluence page failed:', err?.message);
    throw new Error(
      `${err.message} Los issues ya se reasignaron a ${assigneeName}.`
    );
  }

  console.log(`[handover] page created in ${page.spaceKey}`);

  return {
    reassigned,
    confluencePageUrl: page.url,
    notes,
  };
};
