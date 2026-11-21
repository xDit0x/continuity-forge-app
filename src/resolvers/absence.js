/**
 * Validation shared by the resolvers that receive an absence window.
 *
 * `simulate` and `returnSummary` take the same `{ assignee, from, to }` payload,
 * so the rules live here instead of being copy-pasted into both files.
 */

/**
 * Validates an absence payload sent by the frontend.
 *
 * Throwing inside a resolver rejects the `invoke()` promise on the frontend,
 * which is how we surface validation errors to the UI.
 *
 * @param {object} payload
 * @returns {string | null} Error message, or null when the payload is valid.
 */
export const validateAbsencePayload = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return 'Missing absence payload.';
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
