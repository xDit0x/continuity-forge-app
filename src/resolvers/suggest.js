import { getAssignableUsers } from '../services/jira';
import { generateAssigneeSuggestions } from '../services/llm';

/**
 * Suggests who should take over each affected issue.
 *
 * Gathers the assignable users of every project involved, then asks the LLM
 * to pick one owner per issue. The UI uses the result to pre-fill the
 * distribution; nothing is written here.
 *
 * @param {{ payload?: { issues?: { key: string, summary: string, team?: string }[] } }} req
 * @returns {Promise<{ suggestions: { key: string, assigneeAccountId: string, assigneeName: string, reason: string }[] }>}
 */
export const suggestAssignees = async (req) => {
  const issues = req?.payload?.issues ?? [];

  if (!Array.isArray(issues) || issues.length === 0) {
    throw new Error('There are no issues to assign.');
  }

  const projectKeys = [...new Set(issues.map((issue) => String(issue.key).split('-')[0]))];

  const candidateMaps = await Promise.all(
    projectKeys.map(async (projectKey) => {
      try {
        return await getAssignableUsers(projectKey);
      } catch (err) {
        console.error(`[suggest] assignable search failed for ${projectKey}:`, err?.message);
        return [];
      }
    })
  );

  // Deduplicate candidates by accountId, keeping the first occurrence.
  const seen = new Set();
  const candidates = [];
  for (const list of candidateMaps) {
    for (const user of list) {
      if (seen.has(user.accountId)) continue;
      seen.add(user.accountId);
      candidates.push(user);
    }
  }

  if (candidates.length === 0) {
    throw new Error('No assignable users found in the affected projects.');
  }

  const suggestions = await generateAssigneeSuggestions({
    issues: issues.map((issue) => ({
      key: issue.key,
      summary: issue.summary ?? '',
      team: issue.team ?? '',
    })),
    candidates,
  });

  console.log(`[suggest] ${suggestions.length} suggestion(s) for ${issues.length} issue(s)`);
  return { suggestions };
};