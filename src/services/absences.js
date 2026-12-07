import { kvs, WhereConditions } from '@forge/kvs';

/**
 * Registered absences, kept in Forge Key-Value Storage (`@forge/kvs`).
 *
 * Jira has no vacation calendar, so Continuity remembers every absence that
 * was confirmed with a handover. The "Welcome back" screen lists them, so the
 * person coming back does not have to type their dates again.
 *
 * Storage is per app installation (one site), shared by every user of the
 * app on that site. Only `storage:app` is needed in the manifest.
 */

/** Every absence key starts with this, so one prefix query lists them all. */
const PREFIX = 'absence:';

/** Upper bound for the list; a demo site never gets close. */
const MAX_LISTED = 50;

/**
 * One key per person and start date: registering the same absence twice
 * (e.g. two handovers for the same trip) overwrites instead of duplicating.
 *
 * Forge keys allow letters, digits and `:._-#`; accountIds fit that set.
 *
 * @param {string} assignee Atlassian accountId.
 * @param {string} from     ISO date.
 */
const keyFor = (assignee, from) => `${PREFIX}${from}:${assignee}`;

/**
 * @param {import('../types/contracts').AbsenceRecord} record
 * @returns {Promise<void>}
 */
export const saveAbsence = async (record) => {
  await kvs.set(keyFor(record.assignee, record.from), record);
};

/**
 * Lists registered absences, most recent start date first.
 *
 * @returns {Promise<import('../types/contracts').AbsenceRecord[]>}
 */
export const listAbsences = async () => {
  const page = await kvs
    .query()
    .where('key', WhereConditions.beginsWith(PREFIX))
    .limit(MAX_LISTED)
    .getMany();

  return page.results
    .map((item) => item.value)
    .filter(Boolean)
    .sort((a, b) => String(b.from).localeCompare(String(a.from)));
};

/**
 * Reads one registered absence (same person + start date = same absence).
 *
 * @param {string} assignee Atlassian accountId.
 * @param {string} from     ISO date.
 * @returns {Promise<import('../types/contracts').AbsenceRecord | undefined>}
 */
export const getAbsence = async (assignee, from) => kvs.get(keyFor(assignee, from));

/**
 * Deletes one registered absence (same key as saveAbsence / getAbsence).
 *
 * @param {string} assignee Atlassian accountId.
 * @param {string} from     ISO date.
 */
export const deleteAbsence = async (assignee, from) => kvs.delete(keyFor(assignee, from));