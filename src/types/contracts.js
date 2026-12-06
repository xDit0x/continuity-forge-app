/**
 * Shared contract between the backend (resolvers) and the UI Kit frontend.
 *
 * FROZEN CONTRACT: this file is the single source of truth for the payloads
 * exchanged through `invoke()`. Do not change it without a team sync, because
 * both people (and both AIs) code against these shapes.
 *
 * We use JSDoc instead of TypeScript on purpose: the Forge runtime executes
 * the backend JavaScript as-is (there is no transpile step), so types must be
 * documentation only. Editors still autocomplete them.
 */

/**
 * Risk levels returned by the simulator.
 *
 * Using an object instead of bare strings avoids typos like 'High' vs 'high'
 * and lets the UI iterate over the possible values.
 *
 * @readonly
 * @enum {string}
 */
export const RISK_LEVELS = Object.freeze({
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
});

/**
 * @typedef {typeof RISK_LEVELS[keyof typeof RISK_LEVELS]} RiskLevel
 */

/**
 * Input of the `simulate` resolver.
 *
 * @typedef {object} SimulateRequest
 * @property {string} assignee Atlassian accountId of the person going away.
 * @property {string} from     First day of the absence, ISO-8601 (YYYY-MM-DD).
 * @property {string} to       Last day of the absence, ISO-8601 (YYYY-MM-DD).
 */

/**
 * A Jira issue that will be left without its owner during the absence.
 *
 * @typedef {object} AffectedIssue
 * @property {string} key     Issue key, for example "CONT-101".
 * @property {string} summary Issue summary as shown in Jira.
 * @property {string} status  Current workflow status name.
 * @property {string} dueDate ISO-8601 due date, or an empty string if unset.
 */

/**
 * An issue that cannot move forward because it depends on another one.
 *
 * @typedef {object} BlockedIssue
 * @property {string}   key        Issue key of the blocked issue.
 * @property {string}   summary    Summary of the blocked issue.
 * @property {string[]} blockedBy  Issue keys this one depends on.
 * @property {string}   team       Owning team name, used to group the UI list.
 */

/**
 * Output of the `simulate` resolver.
 *
 * `explanation` is ALWAYS a string, never null: during week 1 it is a static
 * template, from week 2 it comes from the LLM. Keeping the same type means the
 * frontend does not change between both weeks.
 *
 * @typedef {object} SimulateResponse
 * @property {RiskLevel}      riskLevel      Overall risk of the absence.
 * @property {AffectedIssue[]} affectedIssues Issues owned by the absent person.
 * @property {BlockedIssue[]}  blockedIssues  Cross-team blockers found.
 * @property {string}          explanation    Human readable summary.
 */

/**
 * One issue and the person who receives it.
 *
 * Used by `HandoverRequest.assignments` so a handover can split the work:
 * backend issues to one person, compliance issues to another.
 *
 * @typedef {object} HandoverAssignment
 * @property {string} key      Issue key, for example "CONT-101".
 * @property {string} assignee Atlassian accountId of the new owner for that issue.
 */

/**
 * Input of the `handover` resolver.
 *
 * Two accepted shapes:
 * - `assignments`: one owner per issue (preferred, week 4).
 * - `issueKeys` + `assignee`: everyone goes to the same person (the week 3
 *   shape, still supported so the current UI keeps working while B migrates).
 *
 * When both are present, `assignments` wins.
 *
 * `skipCommentKeys` is optional and additive: those issues are still
 * reassigned, but no AI comment is posted on them. The UI uses it for the
 * per-issue "AI note" opt-out; omitting it keeps the previous behaviour.
 *
 * `customComments` is also optional and additive: each entry replaces the AI
 * note for that issue with text written by the user, signed with their name.
 *
 * @typedef {object} HandoverRequest
 * @property {HandoverAssignment[]} [assignments] One owner per issue.
 * @property {string[]}             [issueKeys]   Issues to reassign (legacy).
 * @property {string}               [assignee]    Single new owner (legacy).
 * @property {string[]}             [skipCommentKeys] Issues that should not get the AI comment.
 * @property {{ key: string, comment: string }[]} [customComments] User-written comments per issue.
 */

/**
 * Output of the `handover` resolver.
 *
 * @typedef {object} HandoverResponse
 * @property {{ key: string, to: string }[]} reassigned        Issues already reassigned.
 * @property {string}                        confluencePageUrl Public URL of the handover page.
 * @property {{ key: string, note: string }[]} notes           Per-issue context note.
 */

/**
 * Input of the `returnSummary` resolver (week 4).
 *
 * Same shape as `SimulateRequest` on purpose: B can reuse the user picker and
 * the two date pickers instead of building a second form.
 *
 * @typedef {object} ReturnSummaryRequest
 * @property {string} assignee Atlassian accountId of the person coming back.
 * @property {string} from     First day of the absence, ISO-8601 (YYYY-MM-DD).
 * @property {string} to       Last day of the absence, ISO-8601 (YYYY-MM-DD).
 */

/**
 * Output of the `returnSummary` resolver (week 4).
 *
 * Answers "what happened while I was away?": what is waiting for you, what got
 * finished without you, and a two-sentence summary written by the LLM.
 *
 * @typedef {object} ReturnSummaryResponse
 * @property {number}          absentDays           Days covered by the absence.
 * @property {AffectedIssue[]} openIssues           Open issues assigned to you right now.
 * @property {AffectedIssue[]} completedWhileAway   Issues finished during the absence.
 * @property {string}          explanation          Human readable summary.
 */

/**
 * Input of the `registerAbsence` resolver: sent by the UI right after a
 * handover succeeds, so the absence shows up in "Welcome back".
 *
 * @typedef {object} RegisterAbsenceRequest
 * @property {string} assignee          Atlassian accountId of the absent person.
 * @property {string} from              First day of the absence, ISO-8601.
 * @property {string} to                Last day of the absence, ISO-8601.
 * @property {string} [handoverPageUrl] Confluence page created by the handover.
 */

/**
 * One registered absence, as stored in Forge Storage and returned by
 * `registerAbsence` and `listAbsences` (the latter returns an array).
 *
 * @typedef {object} AbsenceRecord
 * @property {string} assignee        Atlassian accountId of the absent person.
 * @property {string} assigneeName    Display name at registration time.
 * @property {string} from            First day of the absence, ISO-8601.
 * @property {string} to              Last day of the absence, ISO-8601.
 * @property {string} handoverPageUrl Confluence handover page, or ''.
 * @property {string} registeredAt    ISO timestamp.
 * @property {string} registeredBy    accountId of who confirmed the handover.
 */

// Re-exported for convenience so consumers can import types and values from
// the same module: `import { RISK_LEVELS } from '../types/contracts'`.
export default { RISK_LEVELS };
