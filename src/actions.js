/**
 * Handlers for the Rovo / MCP tools.
 *
 * These are **not** a second implementation of the business logic: each handler
 * adapts the Rovo payload (plain text written by a language model) to the same
 * request shape the UI resolvers receive, then delegates. That keeps one source
 * of truth for validation, limits and error messages.
 *
 * Contract with Rovo (see the `action` module in manifest.yml):
 * - the handler receives `(payload, context)`;
 * - `payload` contains the declared inputs plus `payload.context` (Jira context);
 * - `context.principal.accountId` is the *invoking* user, not the absent person.
 *
 * Security note: inputs come from an LLM and can be wrong or malicious. They are
 * never used for authorization — every Jira/Confluence call runs with
 * `api.asUser()`, so the site enforces the caller's own permissions.
 */

import { handover } from './resolvers/handover';
import { returnSummary } from './resolvers/returnSummary';
import { simulateAbsence } from './resolvers/simulate';
import { suggestAssignees } from './resolvers/suggest';
import { getTeamworkGraph } from './resolvers/teamworkGraph';
import { getIssuesByKeys, resolveUserAccountId } from './services/jira';

/**
 * Base site URL taken from the Jira context Rovo sends with the action.
 *
 * It is only used to build "open issue" links on the Confluence page. When it
 * is missing we return an empty string and the page renders plain keys instead
 * of failing the whole handover.
 *
 * @param {object} payload Action payload.
 * @returns {string} For example "https://site.atlassian.net", or "".
 */
const siteUrlFrom = (payload) => {
  const url = payload?.context?.jira?.url;

  if (!url) {
    return '';
  }

  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

/**
 * Splits the comma/space separated key list an agent writes.
 *
 * @param {string} value For example "ITO-1, ITO-2".
 * @returns {string[]} Normalized keys in upper case, duplicates removed.
 */
const parseIssueKeys = (value) => {
  const keys = String(value ?? '')
    .split(/[\s,]+/)
    .map((key) => key.trim().toUpperCase())
    .filter(Boolean);

  return [...new Set(keys)];
};

/**
 * Parses optional "KEY=accountId" pairs for the before/after graph.
 *
 * Rovo inputs are strings, so a proposed distribution arrives as
 * `"ITO-1=5b10..., ITO-2=5b10..."`. Anything malformed is ignored: the graph
 * still renders with the current owners.
 *
 * @param {unknown} value Raw input.
 * @returns {{ key: string, assignee: string }[]}
 */
const parseProposedAssignments = (value) => {
  return String(value ?? '')
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [key, assignee] = pair.split('=');
      return { key: String(key ?? '').trim().toUpperCase(), assignee: String(assignee ?? '').trim() };
    })
    .filter((item) => item.key && item.assignee);
};

/**
 * `simulate-absence` tool.
 *
 * Answers "what happens if X is away from A to B?".
 *
 * @param {object} payload Rovo inputs.
 * @param {{ principal?: { accountId?: string } }} [context] Forge function context.
 * @returns {Promise<import('./types/contracts').SimulateResponse>} Impact.
 */
export const simulateAction = async (payload = {}, context = {}) => {
  console.log(`[mcp] simulate-absence invoked by ${context?.principal?.accountId ?? 'unknown'}`);

  const accountId = await resolveUserAccountId(payload.assignee);

  return simulateAbsence({
    payload: {
      assignee: accountId,
      from: payload.from,
      to: payload.to,
    },
  });
};

/**
 * `return-summary` tool.
 *
 * Same data as the "welcome back" screen, with the same input shape as
 * `simulate-absence` so the agent can reuse the dates from the conversation.
 *
 * @param {object} payload Rovo inputs.
 * @param {{ principal?: { accountId?: string } }} [context] Forge function context.
 * @returns {Promise<import('./types/contracts').ReturnSummaryResponse>} Summary.
 */
export const returnSummaryAction = async (payload = {}, context = {}) => {
  console.log(`[mcp] return-summary invoked by ${context?.principal?.accountId ?? 'unknown'}`);

  const accountId = await resolveUserAccountId(payload.assignee);

  return returnSummary({
    payload: {
      assignee: accountId,
      from: payload.from,
      to: payload.to,
    },
  });
};

/**
 * `create-handover` tool.
 *
 * Uses the multi-issue / single-owner shape (`issueKeys` + `assignee`) because
 * an agent cannot reasonably produce 20 per-issue assignments in one prompt.
 * Splitting work per person is still available from the UI.
 *
 * @param {object} payload Rovo inputs.
 * @param {{ principal?: { accountId?: string } }} [context] Forge function context.
 * @returns {Promise<import('./types/contracts').HandoverResponse>} Handover result.
 */
export const handoverAction = async (payload = {}, context = {}) => {
  console.log(`[mcp] create-handover invoked by ${context?.principal?.accountId ?? 'unknown'}`);

  const issueKeys = parseIssueKeys(payload.issueKeys);

  if (issueKeys.length === 0) {
    throw new Error(
      'I need at least one issue key, for example "ITO-9632". You can separate several with commas.'
    );
  }

  const assignee = await resolveUserAccountId(payload.assignee);

  return handover({
    payload: { issueKeys, assignee },
    context: { siteUrl: siteUrlFrom(payload) },
  });
};

/**
 * `suggest-assignees` tool.
 *
 * Proposes who should take over a set of issues. Read-only: nothing is
 * reassigned and no page is created.
 *
 * @param {object} payload Rovo inputs.
 * @param {{ principal?: { accountId?: string } }} [context] Forge function context.
 * @returns {Promise<{ suggestions: { key: string, assigneeAccountId: string, assigneeName: string, reason: string }[] }>}
 */
export const suggestAssigneesAction = async (payload = {}, context = {}) => {
  console.log(`[mcp] suggest-assignees invoked by ${context?.principal?.accountId ?? 'unknown'}`);

  const issueKeys = parseIssueKeys(payload.issueKeys);

  if (issueKeys.length === 0) {
    throw new Error('I need at least one issue key, for example "ITO-9632".');
  }

  const issues = await getIssuesByKeys(issueKeys);

  return suggestAssignees({
    payload: {
      issues: issues.map((issue) => ({
        key: issue.key,
        summary: issue.summary,
        team: String(issue.key).split('-')[0],
      })),
    },
  });
};

/**
 * `get-teamwork-graph` tool.
 *
 * Returns hidden context for a set of issues: labels, owners, blocking and
 * related links, @mentioned people, collaboration weights, bottlenecks and
 * registered absences. Optionally accepts a proposed distribution to return
 * the graph after that handover. Read-only.
 *
 * @param {object} payload Rovo inputs.
 * @param {{ principal?: { accountId?: string } }} [context] Forge function context.
 * @returns {Promise<object>} Teamwork graph.
 */
export const getTeamworkGraphAction = async (payload = {}, context = {}) => {
  console.log(`[mcp] get-teamwork-graph invoked by ${context?.principal?.accountId ?? 'unknown'}`);

  const issueKeys = parseIssueKeys(payload.issueKeys);

  if (issueKeys.length === 0) {
    throw new Error('I need at least one issue key, for example "ITO-9632".');
  }

  const proposedAssignments = parseProposedAssignments(payload.assignments);

  // The resolver validates and deduplicates internally.
  return getTeamworkGraph({ payload: { issueKeys, proposedAssignments } });
};