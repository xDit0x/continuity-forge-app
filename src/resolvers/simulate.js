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
 * Maps the length of the absence to a risk level.
 *
 * This is a placeholder heuristic for week 1. From week 2 the risk is derived
 * from the real Jira dependency graph instead of the calendar.
 *
 * @param {number} days Total days of the absence.
 * @returns {import('../types/contracts').RiskLevel} Risk level.
 */
const riskFromDuration = (days) => {
  if (days <= 2) {
    return RISK_LEVELS.LOW;
  }
  if (days <= 5) {
    return RISK_LEVELS.MEDIUM;
  }
  return RISK_LEVELS.HIGH;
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
 * Deterministic mock of the absence simulation.
 *
 * IMPORTANT: this returns fixed data on purpose. It exists so the frontend can
 * be built in parallel with the real Jira integration. In week 1 this function
 * is replaced by a call to `src/services/jira.js`, keeping the exact same
 * returned shape (see `SimulateResponse` in types/contracts.js).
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

  const { from, to } = payload;
  const days = countDaysInclusive(from, to);
  const riskLevel = riskFromDuration(days);

  return {
    riskLevel,
    affectedIssues: [
      {
        key: 'CONT-101',
        summary: 'Migrar backups al nuevo proveedor',
        status: 'In Progress',
        dueDate: to,
      },
      {
        key: 'CONT-104',
        summary: 'Revisar plan de continuidad Q4',
        status: 'To Do',
        dueDate: from,
      },
    ],
    blockedIssues: [
      {
        key: 'CONT-112',
        summary: 'Publicar informe de auditoría',
        blockedBy: ['CONT-101'],
        team: 'Compliance',
      },
    ],
    // Week 1: static template. Week 2: replaced by an @forge/llm response.
    explanation:
      `Ausencia de ${days} día(s), del ${from} al ${to}. ` +
      `Riesgo ${riskLevel}: hay 2 issues abiertos sin responsable alternativo ` +
      'y 1 dependencia cross-team bloqueada por CONT-101.',
  };
};
