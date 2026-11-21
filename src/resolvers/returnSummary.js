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

  let impact;
  let completedWhileAway;

  try {
    // Both lookups are independent: run them together to stay inside the
    // function time budget (the LLM call comes after).
    [impact, completedWhileAway] = await Promise.all([
      getAbsenceImpact({ assignee }),
      getCompletedDuringAbsence({ assignee, from, to }),
    ]);
  } catch (err) {
    console.error('[returnSummary] Jira lookup failed:', err?.message);
    throw new Error(
      'No se pudo leer Jira. Comprueba que la app está instalada y que tienes permisos en el proyecto.'
    );
  }

  const openIssues = impact.affectedIssues;

  const explanation = await generateReturnSummary({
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
