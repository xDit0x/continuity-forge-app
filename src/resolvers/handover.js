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
 * A Forge invocation has a time budget and every issue means one Jira write,
 * so we refuse huge batches instead of timing out halfway (the worst outcome:
 * some issues reassigned and no page created).
 */
const MAX_ISSUES_PER_HANDOVER = 25;

/**
 * Jira keys look like "CONT-101". Validating here prevents a caller from
 * sending arbitrary paths into the assignee endpoint.
 */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;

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
const buildTitle = () => {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16);
  return `Traspaso de trabajo — ${date} ${time}`;
};

/**
 * Reassigns the issues one by one, stopping at the first failure.
 *
 * Sequential on purpose: Jira write endpoints are not designed for bursts, and
 * stopping early lets us tell the user exactly which issues already moved.
 *
 * @param {string[]} issueKeys Issues to move.
 * @param {string} assignee AccountId of the new owner.
 * @returns {Promise<{ key: string, to: string }[]>} Reassigned issues.
 */
const reassignAll = async (issueKeys, assignee) => {
  const reassigned = [];

  for (const key of issueKeys) {
    try {
      await reassignIssue(key, assignee);
      reassigned.push({ key, to: assignee });
    } catch (err) {
      const done = reassigned.map((item) => item.key).join(', ') || 'ninguno';
      throw new Error(
        `${err.message} Ya se habían reasignado: ${done}. Revisa permisos y vuelve a intentarlo.`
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

  const assigneeName = await getUserDisplayName(assignee);
  const notes = await generateHandoverNotes(issues);
  const reassigned = await reassignAll(uniqueKeys, assignee);

  let page;
  try {
    page = await createHandoverPage({
      title: buildTitle(),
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
