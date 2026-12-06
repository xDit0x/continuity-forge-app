import { createHandoverPage } from '../services/confluence';
import {
  getIssuesByKeys,
  getUserDisplayName,
  reassignIssue,
  addIssueComment,
  findIssuesWithContinuityComment,
  CONTINUITY_COMMENT_MARKER,
} from '../services/jira';
import { generateHandoverNotes } from '../services/llm';

/**
 * Handover: move each issue to the owner the user picked and leave a Confluence
 * page behind so nothing is lost in DMs.
 *
 * Contract: `HandoverRequest -> HandoverResponse` (see `src/types/contracts.js`).
 * Two input shapes are accepted on purpose:
 * - `assignments: [{ key, assignee }]` — one owner per issue (week 4);
 * - `issueKeys + assignee` — everyone to the same person (week 3 shape).
 *
 * Supporting both means B can ship the per-issue picker whenever it is ready
 * without the backend breaking the current UI in the meantime.
 */

/**
 * Hard cap on a single handover.
 *
 * A Forge UI resolver cannot ask for a longer timeout than 25s (custom
 * timeouts are only allowed for consumer and scheduled-trigger functions), and
 * every issue means one Jira write. 20 issues in waves of 5 plus the LLM call
 * and the Confluence page comfortably fits that budget.
 */
const MAX_ISSUES_PER_HANDOVER = 20;

/**
 * Jira keys look like "CONT-101". Validating here prevents a caller from
 * sending arbitrary paths into the assignee endpoint.
 */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/;

/**
 * How many Jira writes run at the same time.
 *
 * 5 is a sweet spot: 20 issues go out in 4 waves instead of 20 round trips,
 * and the site never sees a burst big enough to be throttled.
 */
const REASSIGN_CONCURRENCY = 5;

/** Pause before retrying a failed comment write. */
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Posts an issue comment, retrying once after a short pause.
 *
 * Comments are best-effort, but one transient failure should not lose the
 * context for an issue. Two attempts keep the resolver inside its 25s budget.
 *
 * @param {string} issueKey Issue key.
 * @param {string} note Comment body.
 * @param {string} heading Bold first line (the Continuity signature).
 * @returns {Promise<void>}
 */
const addCommentWithRetry = async (issueKey, note, heading) => {
  try {
    await addIssueComment(issueKey, note, heading);
  } catch (firstError) {
    await delay(300);
    try {
      await addIssueComment(issueKey, note, heading);
    } catch (secondError) {
      throw new Error(
        `${secondError?.message ?? 'Comment failed.'} (first attempt: ${
          firstError?.message ?? 'failed'
        })`
      );
    }
  }
};

/**
 * Validates the normalized assignment list.
 *
 * @param {import('../types/contracts').HandoverAssignment[]} assignments
 * @returns {string | null} Error message, or null when valid.
 */
const validateAssignments = (assignments) => {
  if (assignments.length === 0) {
    return 'Select at least one issue to hand over.';
  }
  if (assignments.length > MAX_ISSUES_PER_HANDOVER) {
    return `A handover accepts at most ${MAX_ISSUES_PER_HANDOVER} issues.`;
  }
  if (
    assignments.some(
      (item) => typeof item.key !== 'string' || !ISSUE_KEY_PATTERN.test(item.key)
    )
  ) {
    return 'An issue key has an invalid format.';
  }
  if (
    assignments.some((item) => !item.assignee || typeof item.assignee !== 'string')
  ) {
    return 'Each issue needs a person to receive it.';
  }

  const keys = assignments.map((item) => item.key);
  if (new Set(keys).size !== keys.length) {
    return 'There are duplicate issues in the handover.';
  }

  return null;
};

/**
 * Reads either payload shape and returns one normalized list.
 *
 * @param {import('../types/contracts').HandoverRequest} payload
 * @returns {{ assignments: import('../types/contracts').HandoverAssignment[], error: string | null }}
 */
const normalizeAssignments = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return { assignments: [], error: 'Missing handover payload.' };
  }

  if (Array.isArray(payload.assignments) && payload.assignments.length > 0) {
    const assignments = payload.assignments.map((item) => ({
      key: item?.key,
      assignee: item?.assignee,
    }));
    return { assignments, error: validateAssignments(assignments) };
  }

  // Week 3 shape: the whole batch goes to one person.
  const { issueKeys, assignee } = payload;
  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    return { assignments: [], error: 'Select at least one issue to hand over.' };
  }

  const assignments = issueKeys.map((key) => ({ key, assignee }));
  return { assignments, error: validateAssignments(assignments) };
};

/**
 * Builds a unique page title.
 *
 * Confluence requires unique titles inside a space, so two handovers on the
 * same day would collide with a date-only title. The time keeps them apart.
 *
 * @returns {string} For example "Work handover — 2026-11-17 14:32".
 */
const buildTitle = () => {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16);
  return `Work handover — ${date} ${time}`;
};

/**
 * Reassigns the issues in small parallel batches, stopping at the first failure.
 *
 * Sequential writes were too slow: 20 issues at ~1s each blew past the function
 * timeout and left the handover half done. Waves of 5 keep us well inside the
 * budget without hammering Jira; `allSettled` means one bad key still lets the
 * successful writes in the same wave be reported.
 *
 * @param {import('../types/contracts').HandoverAssignment[]} assignments
 * @returns {Promise<{ key: string, to: string }[]>} Reassigned issues.
 */
const reassignAll = async (assignments) => {
  const reassigned = [];

  for (let index = 0; index < assignments.length; index += REASSIGN_CONCURRENCY) {
    const wave = assignments.slice(index, index + REASSIGN_CONCURRENCY);
    const results = await Promise.allSettled(
      wave.map((item) => reassignIssue(item.key, item.assignee))
    );

    results.forEach((result, position) => {
      if (result.status === 'fulfilled') {
        const { key, assignee } = wave[position];
        reassigned.push({ key, to: assignee });
      }
    });

    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
      const done = reassigned.map((item) => item.key).join(', ') || 'none';
      throw new Error(
        `${failure.reason?.message ?? 'Error reassigning.'} Already reassigned: ${done}. Check permissions and try again.`
      );
    }
  }

  console.log(`[handover] reassigned ${reassigned.length} issue(s)`);
  return reassigned;
};

/**
 * Confirms the handover: reassigns in Jira and writes the Confluence page.
 *
 * Order matters. Notes and owner names are read first (cheap to retry), then
 * the issues are reassigned, and only then the page is created. If the page
 * fails, the error says the reassignment already happened so the user is not
 * left guessing the state of their data.
 *
 * @param {{ payload?: import('../types/contracts').HandoverRequest, context?: { siteUrl?: string } }} req
 * @returns {Promise<import('../types/contracts').HandoverResponse>} Handover result.
 */
export const handover = async (req) => {
  const payload = req?.payload ?? {};
  const { assignments, error } = normalizeAssignments(payload);

  if (error) {
    throw new Error(error);
  }

  // Issues the user explicitly excluded from the AI comment (opt-out).
  const skipCommentKeys = new Set(
    Array.isArray(payload.skipCommentKeys) ? payload.skipCommentKeys.map(String) : []
  );

  // Per-issue comments written by the user. When present they replace the AI
  // note for that issue (and win over the opt-out: writing a comment is an
  // explicit request to post one).
  const customCommentByKey = new Map(
    (Array.isArray(payload.customComments) ? payload.customComments : [])
      .filter(
        (item) => item && typeof item.key === 'string' && typeof item.comment === 'string'
      )
      .map((item) => [item.key, item.comment.trim()])
      .filter(([, comment]) => comment.length > 0)
  );

  const siteUrl = req?.context?.siteUrl ?? '';
  const authorAccountId = req?.context?.accountId ?? '';
  const uniqueKeys = assignments.map((item) => item.key);
  const assignees = [...new Set(assignments.map((item) => item.assignee))];

  // Read first: the UI may be showing data from an older simulation.
  let issues;
  try {
    issues = await getIssuesByKeys(uniqueKeys);
  } catch (err) {
    console.error('[handover] issue lookup failed:', err?.message);
    throw new Error(
      'Could not read the selected issues. Check that they still exist and that you have access.'
    );
  }

  if (issues.length !== uniqueKeys.length) {
    const found = new Set(issues.map((issue) => issue.key));
    const missing = uniqueKeys.filter((key) => !found.has(key));
    throw new Error(`These issues are no longer available: ${missing.join(', ')}.`);
  }

  // Notes (one LLM call) and owner names are independent of the writes, so they
  // run while the first wave is on its way.
  const notesPromise = generateHandoverNotes(issues);
  const namesPromise = Promise.all(
    assignees.map(async (accountId) => [accountId, await getUserDisplayName(accountId)])
  );
  // Name of the person confirming the handover, used to sign custom comments.
  const authorPromise = authorAccountId
    ? getUserDisplayName(authorAccountId)
    : Promise.resolve('');

  // Start the duplicate-comment lookup now: it only needs the issue keys, so it
  // overlaps with the reassignments and the note generation instead of adding
  // another round trip at the end of the resolver.
  const commentKeys = assignments
    .map((item) => item.key)
    .filter((key) => customCommentByKey.has(key) || !skipCommentKeys.has(key));
  const alreadyCommentedPromise =
    commentKeys.length > 0
      ? findIssuesWithContinuityComment(commentKeys)
      : Promise.resolve(new Set());

  const reassigned = await reassignAll(assignments);
  const [notes, nameEntries, authorName] = await Promise.all([
    notesPromise,
    namesPromise,
    authorPromise,
  ]);
  const nameByAccount = new Map(nameEntries);

  // Custom comments replace the AI note everywhere: the Confluence page and the
  // Jira comment. The LLM note is still generated (one call for the batch) but
  // discarded for the issues the user wrote about.
  const finalNotes = notes.map(({ key, note }) => ({
    key,
    note: customCommentByKey.get(key) ?? note,
  }));

  // One section per owner in the page: who gets what.
  const groups = assignees.map((accountId) => ({
    name: nameByAccount.get(accountId) ?? accountId,
    keys: assignments
      .filter((item) => item.assignee === accountId)
      .map((item) => item.key),
  }));

  let page;
  try {
    page = await createHandoverPage({
      title: buildTitle(),
      groups,
      notes: finalNotes,
      siteUrl,
    });
  } catch (err) {
    console.error('[handover] Confluence page failed:', err?.message);
    throw new Error(
      `${err.message} The issues were already reassigned to ${groups
        .map((group) => group.name)
        .join(', ')}.`
    );
  }

  // Publish each issue's AI note as a Jira comment so the new owner sees the
  // context where they work, not only in Confluence. This is best-effort:
  // a failed comment is logged but never fails the handover, because the
  // reassignment already happened by this point.
  //
  // - `skipCommentKeys` lets the user opt out per issue in the panel.
  // - Issues that already carry a Continuity comment are skipped, so repeating
  //   a handover does not duplicate the note.
  // - Every comment starts with the same bold signature and names the new
  //   owner, which also covers manually picked assignees.
  //
  // Comments go out in waves of 5, like the reassignments, so 20 issues add
  // ~4 waves instead of 20 sequential round trips (which could blow past the
  // resolver time budget). `allSettled` keeps one bad issue from skipping the
  // rest of its wave.
  const assignmentByKey = new Map(assignments.map((item) => [item.key, item.assignee]));
  const noteByKey = new Map(finalNotes.map(({ key, note }) => [key, String(note ?? '').trim()]));

  // One candidate per assigned issue: `finalNotes` already carries the user's
  // comment where there is one. Opted-out issues are dropped only when the
  // user did not write a comment.
  const candidates = assignments
    .map((item) => item.key)
    .map((key) => ({
      key,
      note: noteByKey.get(key) || '',
      custom: customCommentByKey.has(key),
    }))
    .filter((item) => item.note && (item.custom || !skipCommentKeys.has(item.key)));

  const alreadyCommented = await alreadyCommentedPromise;
  const comments = candidates.filter((item) => !alreadyCommented.has(item.key));

  if (skipCommentKeys.size > 0) {
    console.log(`[handover] ${skipCommentKeys.size} issue(s) opted out of the AI comment`);
  }
  if (comments.some((item) => item.custom)) {
    console.log(
      `[handover] ${comments.filter((item) => item.custom).length} comment(s) written by the user`
    );
  }
  if (alreadyCommented.size > 0) {
    console.log(
      `[handover] skipped ${alreadyCommented.size} issue(s) that already had a ${CONTINUITY_COMMENT_MARKER} comment`
    );
  }

  for (let index = 0; index < comments.length; index += REASSIGN_CONCURRENCY) {
    const wave = comments.slice(index, index + REASSIGN_CONCURRENCY);
    const results = await Promise.allSettled(
      wave.map(({ key, note, custom }) => {
        const accountId = assignmentByKey.get(key) ?? '';
        const ownerName = nameByAccount.get(accountId) || accountId || 'the new owner';
        const heading = custom
          ? `✍️ Comment by ${authorName || 'the handover author'} — handover to ${ownerName}`
          : `🤖 ${CONTINUITY_COMMENT_MARKER} — handover to ${ownerName}`;
        return addCommentWithRetry(key, note, heading);
      })
    );

    results.forEach((result, position) => {
      if (result.status === 'rejected') {
        console.error(
          `[handover] could not add the note to ${wave[position].key}:`,
          result.reason?.message
        );
      }
    });
  }

  console.log(`[handover] page created in ${page.spaceKey}`);

  return {
    reassigned,
    confluencePageUrl: page.url,
    notes: finalNotes,
  };
};
