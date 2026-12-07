import { getAbsenceImpact, getCompletedDuringAbsence } from '../services/jira';
import { generateReturnSummary } from '../services/llm';
import { countDaysInclusive } from '../utils/dates';
import { validateAbsencePayload } from './absence';

/**
 * "What happened while I was away?"
 *
 * Week 4 resolver for B's welcome-back screen. It reuses the same payload as
 * `simulate` on purpose: the UI can keep one form and just call a second
 * resolver with the same three values.
 *
 * Contract: ReturnSummaryRequest -> ReturnSummaryResponse (see
 * `src/types/contracts.js`).
 */

/**
 * Builds the welcome-back payload.
 *
 * @param {{ payload?: import('../types/contracts').ReturnSummaryRequest }} req
 * @returns {Promise<import('../types/contracts').ReturnSummaryResponse>}
 */
export const returnSummary = async (req) => {
  const payload = req?.payload ?? {};
  const error = validateAbsencePayload(payload);

  if (error) {
    throw new Error(error);
  }

  const { assignee, from, to } = payload;
  const absentDays = countDaysInclusive(from, to);

  // Where the absence stands today, so the summary does not say "welcome
  // back" to someone who has not left yet or is still away. ISO dates
  // compare correctly as text.
  const today = new Date().toISOString().slice(0, 10);
  const phase = today < from ? 'upcoming' : today <= to ? 'ongoing' : 'past';

  // Both lookups are independent, so they run together to stay inside the
  // function time budget (the LLM call comes after).
  const [impactResult, completedResult] = await Promise.allSettled([
    getAbsenceImpact({ assignee, includeLinks: false }),
    getCompletedDuringAbsence({ assignee, from, to }),
  ]);

  if (impactResult.status === 'rejected') {
    console.error('[returnSummary] issue lookup failed:', impactResult.reason?.message);
    throw new Error(
      'Could not read Jira. Check that the app is installed and that you have permissions on the project.'
    );
  }

  const openIssues = impactResult.value.affectedIssues;

  // Secondary data. If this query fails, the screen is still useful with the
  // open issues and the template summary, so we degrade instead of failing.
  if (completedResult.status === 'rejected') {
    console.error(
      '[returnSummary] completed lookup failed:',
      completedResult.reason?.message
    );
  }

  const completedWhileAway =
    completedResult.status === 'fulfilled' ? completedResult.value : [];

  const explanation = await generateReturnSummary({
    phase,
    absentDays,
    from,
    to,
    openIssues,
    completedWhileAway,
  });

  return {
    absentDays,
    openIssues,
    completedWhileAway,
    // Same field name as `simulate` so the UI can reuse its text block.
    explanation,
  };
};
