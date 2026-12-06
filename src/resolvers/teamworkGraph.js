import { getTeamworkGraph as fetchTeamworkGraph, testTeamworkGraph as runTwgTest } from '../services/jira';
import { listAbsences } from '../services/absences';

/**
 * Resolver for the "Teamwork Graph" feature (Task 5).
 *
 * The heavy lifting lives in the service (`src/services/jira.js`): it reads
 * labels, issuelinks and assignees, and best-effort scans the last comments of
 * each issue for @mentions. This resolver validates the payload, loads the
 * registered absences (so the graph can flag who is away) and delegates.
 *
 * Input: `{ issueKeys: string[], proposedAssignments?: { key, assignee }[] }`.
 * Output:
 * ```
 * {
 *   issues: Record<key, { summary, labels, assignee, blockedBy, blocks, related, relatedPeople }>,
 *   people: Record<accountId, { name, issues, absent, absence }>,
 *   edges: { from, to, fromName, toName, weight }[],
 *   bottlenecks: { accountId, name, blocking, blocked, total }[],
 *   absences: Record<accountId, { from, to }>,
 *   after: { people, edges, bottlenecks } | null
 * }
 * ```
 * `after` is only present when `proposedAssignments` is sent; it shows the
 * graph as it would look after that distribution. Blocking links are followed
 * one hop, so `people`/`edges` include the owners of the linked issues too.
 *
 * @param {{ payload?: { issueKeys: string[], proposedAssignments?: { key: string, assignee: string }[] } }} req
 * @returns {Promise<object>} Teamwork graph.
 */
export const getTeamworkGraph = async (req) => {
  const issueKeys = req?.payload?.issueKeys ?? [];
  const proposedAssignments = Array.isArray(req?.payload?.proposedAssignments)
    ? req.payload.proposedAssignments
    : [];

  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    throw new Error('I need at least one issue key.');
  }

  // Deduplicate keys to avoid duplicate Jira reads.
  const uniqueKeys = [...new Set(issueKeys.map((key) => String(key)))];

  // Absences are optional context: a KVS hiccup must not break the graph.
  const absences = await listAbsences().catch((err) => {
    console.error('[teamwork] could not read registered absences:', err?.message);
    return [];
  });

  return await fetchTeamworkGraph(uniqueKeys, { proposedAssignments, absences });
};

/**
 * Endpoint for testing the Teamwork Graph API availability.
 */
export const testTeamworkGraph = async () => {
  return await runTwgTest();
};
