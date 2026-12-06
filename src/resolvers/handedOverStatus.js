import { getIssuesByKeys } from '../services/jira';

/** Jira keys look like "CONT-101"; anything else is rejected. */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;

/** Same cap as the absence record (`handedOver` keeps at most 50). */
const MAX_KEYS = 50;

/**
 * Current state of the issues that were handed over during an absence, so
 * "Welcome back" only offers back the ones that are still open.
 *
 * Read-only: nothing is written in Jira.
 *
 * @param {{ payload?: { keys?: string[] } }} req
 * @returns {Promise<{ issues: { key: string, summary: string, status: string, isDone: boolean, assigneeId: string }[] }>}
 */
export const handedOverStatus = async (req) => {
  const keys = req?.payload?.keys;

  if (!Array.isArray(keys)) {
    throw new Error('Missing the list of issue keys.');
  }

  // Never trust the frontend: keep only real issue keys, no duplicates.
  const validKeys = [...new Set(keys)]
    .filter((key) => typeof key === 'string' && ISSUE_KEY_PATTERN.test(key))
    .slice(0, MAX_KEYS);

  if (validKeys.length === 0) {
    return { issues: [] };
  }

  try {
    const issues = await getIssuesByKeys(validKeys);
    console.log(`[handedOverStatus] ${issues.filter((i) => i.isDone).length}/${issues.length} done`);
    return { issues };
  } catch (err) {
    console.error('[handedOverStatus] lookup failed:', err?.message);
    throw new Error('Could not read the current state of the handed-over issues.');
  }
};