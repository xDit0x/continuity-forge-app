import { deleteAbsence, getAbsence, listAbsences, saveAbsence } from '../services/absences';
import { getIssuesByKeys, getUserDisplayName, reassignIssue } from '../services/jira';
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

  // One person cannot be away twice on the same day. The UI checks this
  // before the handover; this guard covers any other caller (Rovo, scripts).
  const existing = await listAbsences();
  const clash = existing.find(
    (absence) => absence.assignee === assignee && absence.from <= to && from <= absence.to
  );
  if (clash) {
    throw new Error(
      `This person is already away from ${clash.from} to ${clash.to}. Cancel that absence first.`
    );
  }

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

/**
 * Cancels a registered absence. Every handed-over issue that is still open
 * goes back to the person who was going away; finished ones stay as they are.
 * The record is only deleted if ALL of them could be given back, so a failure
 * can be retried without losing track of what has to return.
 *
 * @param {{ payload?: { assignee?: string, from?: string }, context?: object }} req
 * @returns {Promise<{ returned: string[], alreadyDone: string[], alreadyBack: string[] }>}
 */
export const cancelAbsence = async (req) => {
  const { assignee, from } = req?.payload ?? {};
  if (typeof assignee !== 'string' || typeof from !== 'string') {
    throw new Error('Missing the absence to cancel.');
  }

  const record = await getAbsence(assignee, from);
  if (!record) {
    throw new Error('This absence is not registered (it may have been cancelled already).');
  }

  // Only the absent person or whoever registered the absence can cancel it.
  // Fail closed: a resolver without an authenticated caller must be rejected.
  const caller = req?.context?.accountId ?? '';
  if (!caller || (caller !== record.assignee && caller !== record.registeredBy)) {
    throw new Error('Only the absent person or whoever planned the absence can cancel it.');
  }

  // Issues that were handed over and not given back through Continuity yet.
  const givenBack = new Set((record.handedBack ?? []).map((item) => item.key));
  const pendingKeys = (record.handedOver ?? [])
    .map((item) => item.key)
    .filter((key) => !givenBack.has(key));

  // Ask Jira how they are NOW: finished ones stay, the rest go back.
  const current = pendingKeys.length > 0 ? await getIssuesByKeys(pendingKeys) : [];
  const alreadyDone = current.filter((issue) => issue.isDone).map((issue) => issue.key);
  const alreadyBack = [
    ...givenBack,
    ...current
      .filter((issue) => !issue.isDone && issue.assigneeId === record.assignee)
      .map((issue) => issue.key),
  ];
  const toReturn = current
    .filter((issue) => !issue.isDone && issue.assigneeId !== record.assignee)
    .map((issue) => issue.key);

  // Give them back one by one; stop at the first failure and keep the record.
  const returned = [];
  for (const key of toReturn) {
    try {
      await reassignIssue(key, record.assignee);
      returned.push(key);
    } catch (err) {
      const done = returned.length > 0 ? ` Already given back: ${returned.join(', ')}.` : '';
      throw new Error(`Could not give ${key} back (${err?.message}). The absence was NOT cancelled.${done}`);
    }
  }

  await deleteAbsence(record.assignee, record.from);
  console.log(`[absences] cancelled ${record.from} → ${record.to}, ${returned.length} issue(s) returned`);
  return { returned, alreadyDone, alreadyBack };
};