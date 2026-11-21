import { listAbsences, saveAbsence } from '../services/absences';
import { getUserDisplayName } from '../services/jira';
import { validateAbsencePayload } from './absence';

/**
 * Registers an absence once its handover is confirmed (called by the UI right
 * after `handover` succeeds). Contract: RegisterAbsenceRequest -> AbsenceRecord.
 *
 * @param {{ payload?: import('../types/contracts').RegisterAbsenceRequest, context?: object }} req
 * @returns {Promise<import('../types/contracts').AbsenceRecord>}
 */
export const registerAbsence = async (req) => {
  const payload = req?.payload ?? {};
  const error = validateAbsencePayload(payload);

  if (error) {
    throw new Error(error);
  }

  const { assignee, from, to, handoverPageUrl } = payload;

  /** @type {import('../types/contracts').AbsenceRecord} */
  const record = {
    assignee,
    // Stored so the list renders without one Jira call per absence.
    assigneeName: await getUserDisplayName(assignee),
    from,
    to,
    // Only keep real links: this value is rendered as a link later.
    handoverPageUrl:
      typeof handoverPageUrl === 'string' && handoverPageUrl.startsWith('https://')
        ? handoverPageUrl
        : '',
    registeredAt: new Date().toISOString(),
    registeredBy: req?.context?.accountId ?? '',
  };

  try {
    await saveAbsence(record);
  } catch (err) {
    console.error('[absences] save failed:', err?.message);
    throw new Error('Could not save the absence. The handover itself is already done.');
  }

  console.log(`[absences] registered ${from} → ${to}`);
  return record;
};

/**
 * Lists registered absences for the "Welcome back" picker.
 *
 * @returns {Promise<import('../types/contracts').AbsenceRecord[]>}
 */
export const getAbsences = async () => {
  try {
    return await listAbsences();
  } catch (err) {
    console.error('[absences] list failed:', err?.message);
    throw new Error('Could not read the registered absences.');
  }
};
