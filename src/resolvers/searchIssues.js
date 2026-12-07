import { searchIssues as searchJiraIssues } from '../services/jira';

/**
 * Resolver for the "Issue keys" autocomplete in the Teamwork Graph screen.
 *
 * Input: `{ query: string }` — the last comma-separated token the user typed.
 * Output: `{ key, summary }[]` (at most 8 suggestions).
 *
 * Read-only: it only reads issues the current user is allowed to see, using
 * `.asUser()` so permissions are always enforced by Jira.
 *
 * @param {{ payload?: { query?: string } }} req
 * @returns {Promise<{ key: string, summary: string }[]>}
 */
export const searchIssues = async (req) => {
  const query = req?.payload?.query ?? '';
  return await searchJiraIssues(query);
};
