/**
 * Date helpers for absence clashes. All dates are "YYYY-MM-DD" strings, which
 * compare correctly as plain text ("2026-12-09" < "2026-12-10").
 */

/** True when the ranges [aFrom, aTo] and [bFrom, bTo] share at least one day. */
export const rangesOverlap = (aFrom, aTo, bFrom, bTo) => aFrom <= bTo && bFrom <= aTo;

/** True when [outerFrom, outerTo] contains every day of [innerFrom, innerTo]. */
export const coversRange = (outerFrom, outerTo, innerFrom, innerTo) =>
  outerFrom <= innerFrom && outerTo >= innerTo;

/**
 * Where a possible receiver stands during the absence [from, to]:
 * - { level: 'free' }                       → never away in that period
 * - { level: 'partial', clashes: [...] }    → away some of those days
 * - { level: 'away', clashes: [...] }       → away the whole period
 *
 * @param {string} accountId Person who would receive the work.
 * @param {{ assignee: string, from: string, to: string }[]} absences Registered absences.
 * @param {string} from First day of the absence being planned.
 * @param {string} to   Last day of the absence being planned.
 */
export const availabilityOf = (accountId, absences, from, to) => {
  const clashes = absences.filter(
    (absence) => absence.assignee === accountId && rangesOverlap(absence.from, absence.to, from, to)
  );
  if (clashes.length === 0) {
    return { level: 'free', clashes };
  }
  const awayWholeTime = clashes.some((absence) => coversRange(absence.from, absence.to, from, to));
  return { level: awayWholeTime ? 'away' : 'partial', clashes };
};