import { createHandoverPage } from '../services/confluence';
import { getIssuesByKeys, getUserDisplayName, reassignIssue } from '../services/jira';
import { generateHandoverNotes } from '../services/llm';

/**
 * Handover: move each issue to the owner the user picked and leave a Confluence
 * page behind so nothing is lost in DMs.
 *
 * Contract: `HandoverRequest -> HandoverResponse` (see `src/types/contracts.js`).
 * Two input shapes are accepted on purpose:
 * - `assignments: [{ key, assignee }]` — one owner per issue (week 4);
 * - `issueKeys + assignee` — everyone to the same person (week 3 shape).
 *
 * Supporting both means B can ship the per-issue picker whenever it is ready
 * without the backend breaking the current UI in the meantime.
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
 * Validates the normalized assignment list.
 *
 * @param {import('../types/contracts').HandoverAssignment[]} assignments
 * @returns {string | null} Error message, or null when valid.
 */
const validateAssignments = (assignments) => {
  if (assignments.length === 0) {
    return 'Selecciona al menos un issue para traspasar.';
  }
  if (assignments.length > MAX_ISSUES_PER_HANDOVER) {
    return `Un traspaso admite como máximo ${MAX_ISSUES_PER_HANDOVER} issues.`;
  }
  if (
    assignments.some(
      (item) => typeof item.key !== 'string' || !ISSUE_KEY_PATTERN.test(item.key)
    )
  ) {
    return 'Hay una clave de issue con un formato inválido.';
  }
  if (
    assignments.some((item) => !item.assignee || typeof item.assignee !== 'string')
  ) {
    return 'Cada issue necesita una persona que lo reciba.';
  }

  const keys = assignments.map((item) => item.key);
  if (new Set(keys).size !== keys.length) {
    return 'Hay issues repetidos en el traspaso.';
  }

  return null;
};

/**
 * Reads either payload shape and returns one normalized list.
 *
 * @param {import('../types/contracts').HandoverRequest} payload
 * @returns {{ assignments: import('../types/contracts').HandoverAssignment[], error: string | null }}
 */
const normalizeAssignments = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return { assignments: [], error: 'Missing handover payload.' };
  }

  if (Array.isArray(payload.assignments) && payload.assignments.length > 0) {
    const assignments = payload.assignments.map((item) => ({
      key: item?.key,
      assignee: item?.assignee,
    }));
    return { assignments, error: validateAssignments(assignments) };
  }

  // Week 3 shape: the whole batch goes to one person.
  const { issueKeys, assignee } = payload;
  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    return { assignments: [], error: 'Selecciona al menos un issue para traspasar.' };
  }

  const assignments = issueKeys.map((key) => ({ key, assignee }));
  return { assignments, error: validateAssignments(assignments) };
};

/**
 * Builds a unique page title.
 *
 * Confluence requires unique titles inside a space, so two handovers on the
 * same day would collide with a date-only title. The time keeps them apart.
 *
 * @returns {string} For example "Traspaso de trabajo — 2026-11-17 14:32".
 */
const buildTitle = () => {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16);
  return `Traspaso de trabajo — ${date} ${time}`;
};

/**
 * Reassigns the issues in small parallel batches, stopping at the first failure.
 *
 * Sequential writes were too slow: 20 issues at ~1s each blew past the function
 * timeout and left the handover half done. Waves of 5 keep us well inside the
 * budget without hammering Jira; `allSettled` means one bad key still lets the
 * successful writes in the same wave be reported.
 *
 * @param {import('../types/contracts').HandoverAssignment[]} assignments
 * @returns {Promise<{ key: string, to: string }[]>} Reassigned issues.
 */
const reassignAll = async (assignments) => {
  const reassigned = [];

  for (let index = 0; index < assignments.length; index += REASSIGN_CONCURRENCY) {
    const wave = assignments.slice(index, index + REASSIGN_CONCURRENCY);
    const results = await Promise.allSettled(
      wave.map((item) => reassignIssue(item.key, item.assignee))
    );

    results.forEach((result, position) => {
      if (result.status === 'fulfilled') {
        const { key, assignee } = wave[position];
        reassigned.push({ key, to: assignee });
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
 * Order matters. Notes and owner names are read first (cheap to retry), then
 * the issues are reassigned, and only then the page is created. If the page
 * fails, the error says the reassignment already happened so the user is not
 * left guessing the state of their data.
 *
 * @param {{ payload?: import('../types/contracts').HandoverRequest, context?: { siteUrl?: string } }} req
 * @returns {Promise<import('../types/contracts').HandoverResponse>} Handover result.
 */
export const handover = async (req) => {
  const payload = req?.payload ?? {};
  const { assignments, error } = normalizeAssignments(payload);

  if (error) {
    throw new Error(error);
  }

  const siteUrl = req?.context?.siteUrl ?? '';
  const uniqueKeys = assignments.map((item) => item.key);
  const assignees = [...new Set(assignments.map((item) => item.assignee))];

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

  // Notes (one LLM call) and owner names are independent of the writes, so they
  // run while the first wave is on its way.
  const notesPromise = generateHandoverNotes(issues);
  const namesPromise = Promise.all(
    assignees.map(async (accountId) => [accountId, await getUserDisplayName(accountId)])
  );

  const reassigned = await reassignAll(assignments);
  const [notes, nameEntries] = await Promise.all([notesPromise, namesPromise]);
  const nameByAccount = new Map(nameEntries);

  // One section per owner in the page: "quién se queda qué".
  const groups = assignees.map((accountId) => ({
    name: nameByAccount.get(accountId) ?? accountId,
    keys: assignments
      .filter((item) => item.assignee === accountId)
      .map((item) => item.key),
  }));

  let page;
  try {
    page = await createHandoverPage({
      title: buildTitle(),
      groups,
      notes,
      siteUrl,
    });
  } catch (err) {
    console.error('[handover] Confluence page failed:', err?.message);
    throw new Error(
      `${err.message} Los issues ya se reasignaron a ${groups
        .map((group) => group.name)
        .join(', ')}.`
    );
  }

  console.log(`[handover] page created in ${page.spaceKey}`);

  return {
    reassigned,
    confluencePageUrl: page.url,
    notes,
  };
};
