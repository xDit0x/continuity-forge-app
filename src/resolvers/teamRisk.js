import { getAbsenceImpact, getAssignableUsers } from '../services/jira';
import { listProjects } from '../services/projects';
import { RISK_LEVELS } from '../types/contracts';

/** At most this many people are analysed: one Jira search per person. */
const MAX_PEOPLE = 15;

/** An issue counts as "due soon" if it is overdue or due within these days. */
const DUE_SOON_DAYS = 14;

/** Jira project keys: uppercase letter, then letters, digits or underscores. */
const PROJECT_KEY = /^[A-Z][A-Z0-9_]*$/;

/**
 * `getAbsenceImpact` stops reading at this many open issues (MAX_ISSUES in
 * `src/services/jira.js`), so reaching it means "this many or more".
 */
const ISSUE_CAP = 100;

/** Share of the team's total score that makes someone critical or worth watching. */
const CRITICAL_SHARE = 0.2;
const WATCH_SHARE = 0.1;

/**
 * Weighted score of one person's open work.
 *
 * A blocker weighs the most because it breaks another team's work; a close
 * due date weighs more than an ordinary open issue.
 *
 * @param {{ openCount: number, blockedCount: number, dueSoonCount: number }} counts
 * @returns {number}
 */
export const scorePerson = ({ openCount, blockedCount, dueSoonCount }) =>
  openCount + blockedCount * 3 + dueSoonCount * 2;

/**
 * Risk level relative to the team: what matters is how much of the team's
 * risk sits on one person, not an absolute number of issues (a big project
 * would make everyone "critical", a small one nobody).
 *
 * @param {number} share Person's score divided by the team's total (0..1).
 * @returns {string} One of RISK_LEVELS.
 */
export const levelFromShare = (share) => {
  if (share >= CRITICAL_SHARE) {
    return RISK_LEVELS.HIGH;
  }
  if (share >= WATCH_SHARE) {
    return RISK_LEVELS.MEDIUM;
  }
  return RISK_LEVELS.LOW;
};

/**
 * ISO date (YYYY-MM-DD) `days` days after today, in UTC.
 *
 * @param {number} days Days to add (0 = today).
 * @returns {string}
 */
const isoInDays = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Resolver: projects the user can pick in the "Who's critical" view.
 *
 * @returns {Promise<{ projects: { key: string, name: string }[] }>}
 */
export const getProjects = async () => ({ projects: await listProjects() });

/**
 * Resolver: ranks the members of a project by how much work would be left
 * without an owner if they were away tomorrow.
 *
 * Reuses the same Jira reads as Simulate, one per person, in parallel.
 * Nothing is written.
 *
 * @param {{ payload?: { projectKey?: string } }} req
 * @returns {Promise<{ projectKey: string, people: object[], truncated: boolean }>}
 */
export const teamRisk = async (req) => {
  const projectKey = String(req?.payload?.projectKey ?? '').trim().toUpperCase();

  if (!PROJECT_KEY.test(projectKey)) {
    throw new Error('Choose a valid Jira project.');
  }

  const members = await getAssignableUsers(projectKey);
  const team = members.slice(0, MAX_PEOPLE);

  const today = isoInDays(0);
  const dueLimit = isoInDays(DUE_SOON_DAYS);

  const people = await Promise.all(
    team.map(async (member) => {
      try {
        const { affectedIssues, blockedIssues } = await getAbsenceImpact({
          assignee: member.accountId,
        });

        // ISO strings compare correctly as text, so no Date objects needed.
        const dueSoon = affectedIssues.filter(
          (issue) => issue.dueDate && issue.dueDate <= dueLimit
        );
        const overdueCount = dueSoon.filter((issue) => issue.dueDate < today).length;

        // Issues in the analysed project are this team's own work: only the
        // ones in other projects count as "blocks other teams".
        const otherTeams = blockedIssues.filter((issue) => issue.team !== projectKey);

        const counts = {
          openCount: affectedIssues.length,
          blockedCount: otherTeams.length,
          dueSoonCount: dueSoon.length,
        };

        return {
          accountId: member.accountId,
          name: member.displayName,
          ...counts,
          openCapped: affectedIssues.length >= ISSUE_CAP,
          overdueCount,
          blockedTeams: [...new Set(otherTeams.map((issue) => issue.team))],
          score: scorePerson(counts),
        };
      } catch (err) {
        // One unreadable person must not break the whole ranking.
        console.error(`[teamRisk] could not read ${member.accountId}:`, err?.message);
        return null;
      }
    })
  );

  const scored = people.filter(Boolean);
  const totalScore = scored.reduce((sum, person) => sum + person.score, 0);

  // The level is decided only once everyone is scored: it depends on the total.
  const ranked = scored
    .map((person) => {
      const share = totalScore > 0 ? person.score / totalScore : 0;
      return { ...person, share, level: levelFromShare(share) };
    })
    .sort((a, b) => b.score - a.score);

  console.log(`[teamRisk] ${projectKey}: ranked ${ranked.length} of ${members.length} people`);

  return { projectKey, people: ranked, truncated: members.length > team.length };
};
