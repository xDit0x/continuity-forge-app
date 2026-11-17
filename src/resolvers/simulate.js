import { getAbsenceImpact } from '../services/jira';
import { generateExplanation } from '../services/llm';
import { RISK_LEVELS } from '../types/contracts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Number of calendar days covered by the absence, both ends included.
 *
 * @param {string} from ISO-8601 date.
 * @param {string} to   ISO-8601 date.
 * @returns {number} Positive integer.
 */
const countDaysInclusive = (from, to) => {
  const fromTime = Date.parse(from);
  const toTime = Date.parse(to);
  // Both dates are already validated, so the difference is never negative.
  return Math.floor((toTime - fromTime) / MS_PER_DAY) + 1;
};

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
 * Validates the payload sent by the frontend.
 *
 * Throwing inside a resolver rejects the `invoke()` promise on the frontend,
 * which is how we surface validation errors to the UI.
 *
 * @param {import('../types/contracts').SimulateRequest} payload
 * @returns {string | null} Error message, or null when the payload is valid.
 */
const validate = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return 'Missing simulate payload.';
  }
  const { assignee, from, to } = payload;

  if (!assignee || typeof assignee !== 'string') {
    return 'The "assignee" field is required.';
  }
  if (Number.isNaN(Date.parse(from))) {
    return 'The "from" field must be a valid ISO-8601 date.';
  }
  if (Number.isNaN(Date.parse(to))) {
    return 'The "to" field must be a valid ISO-8601 date.';
  }
  if (Date.parse(from) > Date.parse(to)) {
    return 'The "from" date must be before or equal to the "to" date.';
  }
  return null;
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
  const error = validate(payload);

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
      'No se pudo leer Jira. Comprueba que la app está instalada y que tienes permisos en el proyecto.'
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
