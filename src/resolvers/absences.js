import { getAbsence, listAbsences, saveAbsence } from '../services/absences';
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

    const { assignee, from, to, handoverPageUrl, handedOver } = payload;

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
    // Who got each issue during the absence, so "Welcome back" can offer to
    // take the work back. Only { key, to } pairs with real strings are kept.
    handedOver: Array.isArray(handedOver)
      ? handedOver
          .filter((item) => typeof item?.key === 'string' && typeof item?.to === 'string')
          .map((item) => ({ key: item.key, to: item.to }))
          .slice(0, 50)
      : [],
  };
  

  try {
    await saveAbsence(record);
  } catch (err) {
    throw new Error('Could not save the absence. The handover itself is already done.');
  }

  console.log(`[absences] registered ${from} → ${to} with ${record.handedOver.length} handed-over issue(s)`);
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

/**
 * Notes in the absence record which issues were given back, by whom and when,
 * so "Welcome back" can say "returned to you on ... by ...".
 *
 * @param {{ payload?: { assignee?: string, from?: string, keys?: string[] }, context?: object }} req
 * @returns {Promise<import('../types/contracts').AbsenceRecord>} The updated record.
 */
export const recordHandBack = async (req) => {
  const { assignee, from, keys } = req?.payload ?? {};

  if (typeof assignee !== 'string' || typeof from !== 'string' || !Array.isArray(keys)) {
    throw new Error('Missing hand-back data.');
  }

  const record = await getAbsence(assignee, from);
  if (!record) {
    throw new Error('This absence is not registered.');
  }

  // Only issues that were really handed over in this absence, and only once.
  const handedOverKeys = new Set((record.handedOver ?? []).map((item) => item.key));
  const alreadyBack = new Set((record.handedBack ?? []).map((item) => item.key));
  const by = req?.context?.accountId ?? '';
  const at = new Date().toISOString();

  const newEntries = keys
    .filter((key) => handedOverKeys.has(key) && !alreadyBack.has(key))
    .map((key) => ({ key, by, at }));

  record.handedBack = [...(record.handedBack ?? []), ...newEntries];
  await saveAbsence(record);

  console.log(`[absences] ${newEntries.length} issue(s) handed back for ${from}`);
  return record;
};
