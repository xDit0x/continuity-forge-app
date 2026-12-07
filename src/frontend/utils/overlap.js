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

/** Number of days in a month. `month` is 0-based (0 = January, 11 = December). */
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** "YYYY-MM-DD" for a day of a month (month 0-based), e.g. (2026, 11, 5) -> "2026-12-05". */
export const isoDay = (year, month, day) =>
  `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** True when the person is away on that day, according to any of their absences. */
export const isAwayOn = (absences, day) =>
  absences.some((absence) => absence.from <= day && day <= absence.to);