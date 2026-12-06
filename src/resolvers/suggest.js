import { getAssignableUsers } from '../services/jira';
import { generateAssigneeSuggestions } from '../services/llm';

/**
 * Hard cap on how many issues one AI suggestion batch handles.
 *
 * Must match MAX_ISSUES_PER_HANDOVER in `src/resolvers/handover.js`. Asking a
 * model to assign 100 issues in one call truncates its JSON response and the
 * whole batch falls back to the deterministic (worse) pick. The UI also caps
 * the list, but keeping the limit here protects the Rovo tool too.
 */
const MAX_SUGGESTED_ISSUES = 20;

/**
 * Suggests who should take over each affected issue.
 *
 * Gathers the assignable users of every project involved, then asks the LLM
 * to pick one owner per issue. The UI uses the result to pre-fill the
 * distribution; nothing is written here.
 *
 * `excludeAccountId` is the person going away: they are removed from the
 * candidate list so the AI never "hands over" an issue to its current owner.
 *
 * @param {{ payload?: { issues?: { key: string, summary: string, team?: string }[], excludeAccountId?: string } }} req
 * @returns {Promise<{ suggestions: { key: string, assigneeAccountId: string, assigneeName: string, reason: string }[] }>}
 */
export const suggestAssignees = async (req) => {
  const allIssues = req?.payload?.issues ?? [];
  const excludeAccountId = req?.payload?.excludeAccountId ?? '';

  if (!Array.isArray(allIssues) || allIssues.length === 0) {
    throw new Error('There are no issues to assign.');
  }

  // One handover handles at most 20 issues, so never ask the model for more.
  const issues = allIssues.slice(0, MAX_SUGGESTED_ISSUES);

  if (allIssues.length > issues.length) {
    console.log(
      `[suggest] ${allIssues.length} issues received, suggesting only the first ${issues.length}`
    );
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
  // The absent person is excluded: their own issues must go to someone else.
  const seen = new Set();
  const candidates = [];
  for (const list of candidateMaps) {
    for (const user of list) {
      if (excludeAccountId && user.accountId === excludeAccountId) continue;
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