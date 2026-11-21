/**
 * Date helpers shared by the resolvers and the Jira service.
 *
 * All dates travel through the contract as ISO-8601 strings (YYYY-MM-DD), which
 * is what Jira expects in JQL and what the UI Kit DatePicker produces.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Number of calendar days covered by a range, both ends included.
 *
 * @param {string} from ISO-8601 date.
 * @param {string} to   ISO-8601 date.
 * @returns {number} Positive integer.
 */
export const countDaysInclusive = (from, to) => {
  const fromTime = Date.parse(from);
  const toTime = Date.parse(to);
  // Dates are validated before reaching this helper, so the result is positive.
  return Math.floor((toTime - fromTime) / MS_PER_DAY) + 1;
};

/**
 * Adds one day to an ISO date.
 *
 * JQL date literals are day-precision, and `updated <= "2026-11-15"` is
 * compared against midnight: using `< nextDay` is the only way to include
 * everything that happened on the last day of the absence.
 *
 * @param {string} isoDate ISO-8601 date (YYYY-MM-DD).
 * @returns {string} The following day, same format.
 */
export const nextDay = (isoDate) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};
