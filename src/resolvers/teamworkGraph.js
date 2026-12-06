import { getTeamworkGraph as fetchTeamworkGraph } from '../services/jira';

/**
 * Resolver for the "Teamwork Graph" feature (Task 5).
 *
 * The heavy lifting lives in the service (`src/services/jira.js`): it reads
 * labels and issuelinks (the fallback path) and best-effort scans the last
 * comments of each issue for @mentions. This resolver only validates the
 * payload and delegates.
 *
 * Input: `{ issueKeys: string[] }`.
 * Output: `Record<issueKey, { relatedPeople: string[], labels: string[], blockedBy: string[] }>`.
 *
 * @param {{ payload?: { issueKeys: string[] } }} req
 * @returns {Promise<Record<string, { relatedPeople: string[], labels: string[], blockedBy: string[] }>>}
 */
export const getTeamworkGraph = async (req) => {
  const issueKeys = req?.payload?.issueKeys ?? [];

  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    throw new Error('I need at least one issue key.');
  }

  // Deduplicate keys to avoid duplicate Jira reads.
  const uniqueKeys = [...new Set(issueKeys.map((key) => String(key)))];

  return await fetchTeamworkGraph(uniqueKeys);
};
