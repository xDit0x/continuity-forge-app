import { countDaysInclusive } from '../utils/dates';
import { validateAbsencePayload } from './absence';
import { getAbsenceImpact } from '../services/jira';
import { generateExplanation } from '../services/llm';
import { RISK_LEVELS } from '../types/contracts';

/**
 * Turns the raw impact into a risk level.
 *
 * Week 1 heuristic, deliberately simple and explainable:
 * - any cross-team blocker means the absence breaks someone else's work;
 * - many open issues or a long absence means nobody can pick everything up.
 *
 * @param {number} days          Total days of the absence.
 * @param {number} affectedCount Open issues left without owner.
 * @param {number} blockedCount  Cross-team issues that would be blocked.
 * @returns {import('../types/contracts').RiskLevel} Risk level.
 */
const riskFromImpact = (days, affectedCount, blockedCount) => {
  if (affectedCount === 0) {
    // Sin issues abiertos no hay nada que traspasar: riesgo minimo.
    return RISK_LEVELS.LOW;
  }
  if (blockedCount > 0 || affectedCount >= 5 || days >= 10) {
    return RISK_LEVELS.HIGH;
  }
  if (affectedCount >= 2 || days >= 4) {
    return RISK_LEVELS.MEDIUM;
  }
  return RISK_LEVELS.LOW;
};

/**
 * Simulates an absence and returns its operational impact.
 *
 * Reads real Jira data through `src/services/jira.js`, then asks the LLM for a
 * human explanation. The LLM helper never throws: it falls back to a template,
 * so a model outage degrades the wording but never the simulation itself.
 *
 * Any Jira failure is rethrown with a short message so the UI can show
 * something actionable instead of a stack trace.
 *
 * @param {{ payload?: import('../types/contracts').SimulateRequest }} req Forge resolver argument.
 * @returns {Promise<import('../types/contracts').SimulateResponse>} Simulation result.
 */
export const simulateAbsence = async (req) => {
  const payload = req?.payload ?? {};
  const error = validateAbsencePayload(payload);

  if (error) {
    throw new Error(error);
  }

  const { assignee, from, to } = payload;
  const days = countDaysInclusive(from, to);

  let impact;
  try {
    impact = await getAbsenceImpact({ assignee });
  } catch (err) {
    console.error('[simulate] Jira lookup failed:', err?.message);
    throw new Error(
      'Could not read Jira. Check that the app is installed and that you have permissions on the project.'
    );
  }

  const { affectedIssues, blockedIssues } = impact;
  const riskLevel = riskFromImpact(days, affectedIssues.length, blockedIssues.length);

  // Awaited on purpose: the contract promises a finished string, and the
  // helper already caps its own latency by falling back on failure.
  const explanation = await generateExplanation({
    days,
    from,
    to,
    affectedIssues,
    blockedIssues,
    riskLevel,
  });

  return {
    riskLevel,
    affectedIssues,
    blockedIssues,
    explanation,
  };
};
