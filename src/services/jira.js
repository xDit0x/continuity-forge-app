import api, { route } from '@forge/api';
import { nextDay } from '../utils/dates';

/**
 * Maximum number of issues we are willing to read per simulation.
 *
 * A Forge function has a limited execution budget (and we later add one LLM
 * call per simulation), so we cap the payload instead of paginating forever.
 * 100 open issues for a single person is already an extreme case.
 */
const MAX_ISSUES = 100;

const SEARCH_FIELDS = ['summary', 'status', 'duedate', 'issuelinks'];

/**
 * Hard stop for pagination, in pages of MAX_ISSUES.
 *
 * Needed because finished issues may still reach us (server-side filtering is
 * not something we control). 5 pages means we inspect at most 500 issues before
 * giving up, which keeps the function inside its execution budget.
 */
const MAX_PAGES = 5;

/**
 * Tests the Teamwork Graph API (EAP) to check if it's available and working.
 *
 * @returns {Promise<object>} The raw TWG response.
 */
export const testTeamworkGraph = async () => {
  const query = `
    query {
      atlassian {
        work {
          search(first: 1) {
            edges {
              node {
                id
                ... on JiraWorkItem {
                  key
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const response = await api.asUser().requestTeamworkGraph(query);
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[twg] API test failed with status ${response.status}: ${errorText}`);
      return { status: response.status, error: errorText };
    }
    return await response.json();
  } catch (err) {
    console.error('[twg] API test threw exception:', err?.message);
    return { error: err?.message };
  }
};

/**
 * Maps a Jira status to a stable English label.
 *
 * Jira returns status names in the user's (or site's) language, so "Completado"
 * or "En curso" can reach the UI. The status category key, however, is a
 * stable English value ('new' | 'indeterminate' | 'done') regardless of
 * locale, so we render the category instead of the localized name. That keeps
 * the app in English even on a Spanish site.
 *
 * @param {object} issue Raw issue from the Jira REST API.
 * @returns {string} English status label.
 */
const englishStatus = (issue) => {
  const category = issue?.fields?.status?.statusCategory?.key;
  if (category === 'new') return 'To Do';
  if (category === 'indeterminate') return 'In Progress';
  if (category === 'done') return 'Done';
  return issue?.fields?.status?.name ?? 'Unknown';
};

/** True when the issue is in the Done category (stable English key). */
const isDone = (issue) => issue?.fields?.status?.statusCategory?.key === 'done';

/**
 * Escapes a value that is going to be embedded inside a JQL string literal.
 *
 * Account ids are alphanumeric, but validating here protects us from a caller
 * injecting JQL through the resolver payload.
 *
 * @param {string} value Raw value coming from the frontend.
 * @returns {string} Value safe to place between double quotes.
 */
const toJqlLiteral = (value) => {
  if (!/^[A-Za-z0-9:_-]+$/.test(value)) {
    throw new Error('Invalid assignee accountId format.');
  }
  return value;
};

/**
 * Tells whether an issue link means "our issue blocks the linked issue".
 *
 * Jira stores a link "A blocks B" on A as `outwardIssue: B` with link type
 * "Blocks" (outward label "blocks"). Custom link types can be renamed, so we
 * also accept a link whose inward label is "is blocked by".
 *
 * @param {object} link Raw issuelink object from the Jira REST API.
 * @returns {boolean} True when the linked issue is blocked by our issue.
 */
const isBlocksLink = (link) => {
  const type = link?.type ?? {};
  const name = String(type.name ?? '').toLowerCase();
  const inward = String(type.inward ?? '').toLowerCase();
  return name === 'blocks' || name === 'blocks issue' || inward === 'is blocked by';
};

/**
 * Project key is the best proxy we have for "team": Jira Cloud does not expose
 * a generic team field through this API.
 *
 * @param {string} issueKey For example "CONT-101".
 * @returns {string} For example "CONT".
 */
const projectKeyOf = (issueKey) => String(issueKey).split('-')[0] ?? '';

/**
 * Reads the issues assigned to a user, plus the cross-team issues that would
 * be blocked because of the absence.
 *
 * Uses `api.asUser()` on purpose: the call runs with the permissions of the
 * person using the app, so we never leak issues the user cannot see.
 *
 * @param {{ assignee: string, includeLinks?: boolean }} params
 *   `includeLinks` defaults to true. Pass false when the caller only needs the
 *   issue list (the return summary does): it drops `issuelinks` from the
 *   response, which is the heaviest field for people with many issues.
 * @returns {Promise<{ affectedIssues: import('../types/contracts').AffectedIssue[], blockedIssues: import('../types/contracts').BlockedIssue[] }>}
 */
export const getAbsenceImpact = async ({ assignee, includeLinks = true }) => {
  const accountId = toJqlLiteral(assignee);

  // Only open work matters for a handover: issues already Done need no owner.
  //
  // The category value is quoted on purpose. Unquoted `Done` is parsed as a
  // status name in some workflows, which silently returns finished issues
  // (we saw 100 "Completado" issues come back this way).
  const jql =
    `assignee = "${accountId}" AND statusCategory != "Done" ORDER BY duedate ASC`;

  const fields = includeLinks ? SEARCH_FIELDS : ['summary', 'status', 'duedate'];

  console.log(`[jira] searching open issues for ${accountId}`);

  /**
   * Open issues collected so far. Filtered client-side too: whichever way Jira
   * parses the clause, a status category "done" is never open work.
   */
  const openIssues = [];
  let nextPageToken;
  let scanned = 0;
  let pages = 0;

  do {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({
        jql,
        fields,
        maxResults: MAX_ISSUES,
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    });

    if (!response.ok) {
      // Never log the response body verbatim: it can contain user data.
      console.error(`[jira] search failed with status ${response.status}`);
      throw new Error(`Jira search failed (HTTP ${response.status}).`);
    }

    const page = await response.json();
    const batch = page.issues ?? [];
    scanned += batch.length;
    pages += 1;

    for (const issue of batch) {
      if (!isDone(issue)) {
        openIssues.push(issue);
      }
      if (openIssues.length >= MAX_ISSUES) {
        break;
      }
    }

    nextPageToken = page.nextPageToken;
    // Keep paging while the batch is full of finished issues: a user with 200
    // closed issues and 2 open ones must still see those 2. MAX_PAGES keeps
    // the worst case bounded (5 pages = 500 issues inspected).
  } while (nextPageToken && openIssues.length < MAX_ISSUES && pages < MAX_PAGES);

  if (scanned !== openIssues.length) {
    console.log(
      `[jira] scanned ${scanned} issue(s) in ${pages} page(s), kept ${openIssues.length} open`
    );
  }

  /** @type {import('../types/contracts').AffectedIssue[]} */
  const affectedIssues = openIssues.map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '',
    status: englishStatus(issue),
    dueDate: issue.fields?.duedate ?? '',
  }));

  /**
   * Keyed by issue key so the same blocked issue is reported once even when
   * several of our issues block it.
   *
   * @type {Map<string, import('../types/contracts').BlockedIssue>}
   */
  const blockedByKey = new Map();

  // Skipped when the caller does not need links: it saves a heavy field and
  // the loop below has nothing to read.
  if (includeLinks) {
    for (const issue of openIssues) {
      for (const link of issue.fields?.issuelinks ?? []) {
        if (!isBlocksLink(link) || !link.outwardIssue) {
          continue;
        }

        const blockedKey = link.outwardIssue.key;
        const existing = blockedByKey.get(blockedKey);

        if (existing) {
          if (!existing.blockedBy.includes(issue.key)) {
            existing.blockedBy.push(issue.key);
          }
          continue;
        }

        blockedByKey.set(blockedKey, {
          key: blockedKey,
          summary: link.outwardIssue.fields?.summary ?? '',
          blockedBy: [issue.key],
          team: projectKeyOf(blockedKey),
        });
      }
    }
  }

  console.log(`[jira] found ${blockedByKey.size} blocked issues`);

  return {
    affectedIssues,
    blockedIssues: Array.from(blockedByKey.values()),
  };
};

/**
 * Issues that were completed while the person was away.
 *
 * Reads Jira with the absence window as an `updated` range. We ask for Done
 * issues only, then filter again in code: the same "JQL said Done but returned
 * finished issues anyway" problem bit us before, and here the direction of the
 * filter matters (we want exactly the finished ones).
 *
 * @param {{ assignee: string, from: string, to: string }} params
 * @returns {Promise<import('../types/contracts').AffectedIssue[]>} Completed issues.
 */
export const getCompletedDuringAbsence = async ({ assignee, from, to }) => {
  const accountId = toJqlLiteral(assignee);

  const jql =
    `assignee = "${accountId}" AND statusCategory = "Done" ` +
    `AND updated >= "${from}" AND updated < "${nextDay(to)}" ORDER BY updated DESC`;

  console.log(`[jira] searching issues completed between ${from} and ${to}`);

  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Accept-Language': 'en',
    },
    body: JSON.stringify({
      jql,
      fields: ['summary', 'status', 'duedate'],
      maxResults: MAX_ISSUES,
    }),
  });

  if (!response.ok) {
    console.error(`[jira] completed search failed with status ${response.status}`);
    throw new Error(`Jira search failed (HTTP ${response.status}).`);
  }

  const page = await response.json();

  return (page.issues ?? [])
    .filter(isDone)
    .map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary ?? '',
      status: englishStatus(issue),
      dueDate: issue.fields?.duedate ?? '',
    }));
};

/**
 * Reads a specific list of issues, used by the handover to build the page.
 *
 * The handover payload only carries issue keys (the UI already showed the
 * summaries), so this fetches the current state right before writing the page:
 * anything can have changed since the simulation ran.
 *
 * @param {string[]} keys Issue keys, for example ["CONT-101", "CONT-102"].
 * @returns {Promise<{ key: string, summary: string, status: string, dueDate: string }[]>}
 */
export const getIssuesByKeys = async (keys) => {
  if (keys.length === 0) {
    return [];
  }

  // JQL `key in (...)` keeps this to a single request instead of N requests.
  const keyList = keys.map((key) => `"${toJqlLiteral(key)}"`).join(', ');
  const jql = `key in (${keyList})`;

  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Accept-Language': 'en',
    },
    body: JSON.stringify({
      jql,
      fields: ['summary', 'status', 'duedate', 'assignee'],
      maxResults: keys.length,
    }),
  });

  if (!response.ok) {
    console.error(`[jira] key lookup failed with status ${response.status}`);
    throw new Error(`Jira key lookup failed (HTTP ${response.status}).`);
  }

  const page = await response.json();

  return (page.issues ?? []).map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '',
    status: englishStatus(issue),
    dueDate: issue.fields?.duedate ?? '',
    // Status *category* is stable across projects ("Done", "Hecho", "Closed"
    // all map to the category key "done"), unlike the status name.
    isDone: isDone(issue),
    // Who owns the issue right now (may differ from who got it in the handover).
    assigneeId: issue.fields?.assignee?.accountId ?? '',
  }));
};

/**
 * Reads the display name of a user.
 *
 * Used for the handover page header ("New owner: ..."). Falls back to
 * the accountId so a missing display name never blocks the handover.
 *
 * @param {string} accountId Atlassian accountId.
 * @returns {Promise<string>} Display name, or the accountId when unavailable.
 */
export const getUserDisplayName = async (accountId) => {
  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/user?accountId=${accountId}`
    );

    if (!response.ok) {
      console.error(`[jira] user lookup failed with status ${response.status}`);
      return accountId;
    }

    const user = await response.json();
    return user?.displayName || accountId;
  } catch (err) {
    console.error('[jira] user lookup failed:', err?.message);
    return accountId;
  }
};

/**
 * Turns a human reference (email or display name) into an Atlassian accountId.
 *
 * The MCP actions receive text written by a language model, not an accountId:
 * "Ada", "ada@empresa.com". Jira's user search is the only reliable way to map
 * that to an accountId, and it is called with `asUser()` so we only see users
 * the caller can see.
 *
 * Resolution order, deterministic on purpose:
 * 1. Looks like an accountId already → use it as-is.
 * 2. Exact email match.
 * 3. Exact display name, only when it is unique.
 * 4. Single search result.
 * 5. Otherwise fail listing candidates: a wrong assignee is worse than an error.
 *
 * @param {string} query Email, display name or accountId.
 * @returns {Promise<string>} Atlassian accountId.
 */
export const resolveUserAccountId = async (query) => {
  const value = String(query ?? '').trim();

  if (!value) {
    throw new Error('I need the email or name of the person.');
  }

  // AccountIds are opaque strings (24 hex chars, or "712020:..." for some
  // tenants). Passing one through avoids a search that cannot match it.
  if (!value.includes('@') && !value.includes(' ') && /^[0-9a-zA-Z:-]{16,}$/.test(value)) {
    return value;
  }

  const response = await api.asUser().requestJira(
    route`/rest/api/3/user/search?query=${value}&maxResults=20`
  );

  if (!response.ok) {
    console.error(`[jira] user search failed with status ${response.status}`);
    throw new Error(`Could not search for "${value}" in Jira (HTTP ${response.status}).`);
  }

  const users = (await response.json()) ?? [];

  if (users.length === 0) {
    throw new Error(
      `I cannot find "${value}" in Jira. Try their exact email or full name.`
    );
  }

  const lower = value.toLowerCase();

  const byEmail = users.find((user) => user.emailAddress?.toLowerCase() === lower);
  if (byEmail?.accountId) {
    return byEmail.accountId;
  }

  const byName = users.filter((user) => user.displayName?.toLowerCase() === lower);
  if (byName.length === 1 && byName[0].accountId) {
    return byName[0].accountId;
  }

  if (users.length === 1 && users[0].accountId) {
    return users[0].accountId;
  }

  // Several people match: list a few so the caller can pick an email.
  const candidates = users
    .slice(0, 5)
    .map((user) => user.emailAddress ?? user.displayName)
    .filter(Boolean)
    .join(', ');

  throw new Error(
    `"${value}" matches several people: ${candidates}. Repeat the request using the exact email.`
  );
};

/**
 * True when a Jira user is a service account (bot / app / agent) rather than a
 * person who can meaningfully own work.
 *
 * Jira marks app and service accounts with `accountType: 'app'`; that is the
 * reliable signal. Older or partial payloads may omit `accountType`, so as a
 * safety net we also reject names that clearly look like automation
 * ("...bot", "Jira Coding Agent", "OneAtlassian Bitbucket", ...).
 *
 * @param {object} user Raw user from the assignable search endpoint.
 * @returns {boolean} True when the account should not receive human work.
 */
const isServiceAccount = (user) => {
  if (user?.accountType === 'app' || user?.accountType === 'customer') {
    return true;
  }

  // Even when Jira reports a regular account type, automation accounts often
  // keep a descriptive name ("Jira Coding Agent", "OneAtlassian Bitbucket",
  // "config-fy26-bot"). Reject those too: work must go to a person.
  return /bot|agent|guardrail|bitbucket|automation|integration|webhook/i.test(
    user?.displayName ?? ''
  );
};

/**
 * Lists users who can be assigned issues in a project.
 *
 * Used by the AI suggestion feature to give the model a real list of
 * candidates instead of guessing names. Called with `asUser()` so only users
 * the caller can see are returned.
 *
 * Service accounts (bots, agents, integrations) are filtered out: a handover
 * must go to a person, not to "Jira Coding Agent" or a Bitbucket account.
 *
 * @param {string} projectKey For example "ITO".
 * @returns {Promise<{ accountId: string, displayName: string, emailAddress: string }[]>}
 */
export const getAssignableUsers = async (projectKey) => {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=100`,
    {
      headers: { 'Accept-Language': 'en' },
    }
  );

  if (!response.ok) {
    console.error(`[jira] assignable search failed with status ${response.status}`);
    return [];
  }

  const users = (await response.json()) ?? [];
  return users
    .filter(
      (user) =>
        user?.accountId &&
        user.active !== false &&
        !isServiceAccount(user)
    )
    .map((user) => ({
      accountId: user.accountId,
      displayName: user.displayName ?? user.accountId,
      emailAddress: user.emailAddress ?? '',
    }));
};

/**
 * Reassigns an issue to a new owner.
 *
 * @param {string} issueKey Issue key.
 * @param {string} accountId Atlassian accountId of the new owner.
 * @returns {Promise<void>} Resolves when Jira accepted the change.
 */
export const reassignIssue = async (issueKey, accountId) => {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/assignee`,
    {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({ accountId }),
    }
  );

  if (!response.ok) {
    console.error(`[jira] reassign ${issueKey} failed with status ${response.status}`);
    throw new Error(`Could not reassign ${issueKey} (HTTP ${response.status}).`);
  }
};

/**
 * Marker included in every comment Continuity posts.
 *
 * The handover uses it to detect issues that already received their note, so
 * running the same handover twice does not spam the issue with duplicates.
 * JQL `comment ~ "..."` matches this text.
 */
export const CONTINUITY_COMMENT_MARKER = 'Continuity AI';

/**
 * Adds a comment to a Jira issue.
 *
 * Used to publish the AI handover note directly on the issue so the new owner
 * sees the context where they work. Runs with `asUser()` so the caller must
 * have "Add Comments" permission on the issue.
 *
 * @param {string} issueKey Issue key, e.g. "CONT-101".
 * @param {string} body Comment text (plain text, will be wrapped in ADF).
 * @param {string} [heading] Optional bold first line, e.g. the Continuity
 *   signature. Kept as a separate ADF paragraph so it reads as a title.
 * @returns {Promise<void>} Resolves when Jira accepted the comment.
 */
export const addIssueComment = async (issueKey, body, heading = '') => {
  const content = [];

  if (heading) {
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: heading, marks: [{ type: 'strong' }] }],
    });
  }

  content.push({
    type: 'paragraph',
    content: [{ type: 'text', text: body }],
  });

  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({
        body: {
          type: 'doc',
          version: 1,
          content,
        },
      }),
    }
  );

  if (!response.ok) {
    console.error(`[jira] add comment ${issueKey} failed with status ${response.status}`);
    throw new Error(`Could not add comment to ${issueKey} (HTTP ${response.status}).`);
  }
};

/**
 * Finds which of the given issues already have a Continuity comment.
 *
 * Uses a single JQL text search (`comment ~ "Continuity AI"`) instead of one
 * comment request per issue: a handover can touch 20 issues and the resolver
 * budget is 25 seconds. Best-effort: on failure it returns an empty set, so the
 * handover still posts the comments (a possible duplicate is better than a
 * missing note).
 *
 * @param {string[]} issueKeys Issue keys to check.
 * @returns {Promise<Set<string>>} Keys that already have a Continuity comment.
 */
export const findIssuesWithContinuityComment = async (issueKeys) => {
  if (!Array.isArray(issueKeys) || issueKeys.length === 0) {
    return new Set();
  }

  const keyList = issueKeys.map((key) => `"${toJqlLiteral(key)}"`).join(', ');
  // Search the app name rather than the full signature: AI notes start with
  // "Continuity AI" and custom comments with "Comment by … — handover to …",
  // but both are Continuity comments and must be detected.
  const jql = `key in (${keyList}) AND comment ~ "Continuity"`;

  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({
        jql,
        fields: ['key'],
        maxResults: issueKeys.length,
      }),
    });

    if (!response.ok) {
      console.error(`[jira] duplicate comment search failed with status ${response.status}`);
      return new Set();
    }

    const page = await response.json();
    return new Set((page.issues ?? []).map((issue) => issue.key));
  } catch (err) {
    console.error('[jira] duplicate comment search failed:', err?.message);
    return new Set();
  }
};

/**
 * Builds the teamwork graph for a set of issues.
 *
 * Per issue it collects:
 * - `summary`: issue summary, so the graph is readable without extra lookups.
 * - `labels`: issue labels.
 * - `assignee`: accountId of the current owner ('' when unassigned).
 * - `blockedBy`: keys of issues that block this one (inward "is blocked by").
 * - `blocks`: keys of issues this one blocks (outward "blocks").
 * - `related`: other links (`relates to`, `duplicates`, deployments, ...) with
 *   their type.
 * - `relatedPeople`: accountIds mentioned in the 10 most recent comments.
 *
 * On top of the per-issue map it derives:
 * - `people`: every owner/mentioned person, the issues linked to them, their
 *   display name and their registered absence (when there is one).
 * - `edges`: collaboration weights. Two people are linked when one owns an
 *   issue that blocks another person's issue, or when they are mentioned in
 *   the same issue.
 * - `bottlenecks`: people whose issues block (or are blocked by) the most.
 *
 * Blocking links are followed one hop: the owners of the linked issues are
 * fetched too, otherwise the graph could not say who is on the other side of a
 * dependency. Other link types (deployments, incidents, ...) stay in
 * `issues[key].related` but are not turned into edges, because they describe
 * operations rather than collaboration.
 *
 * When `options.proposedAssignments` is given, `after` repeats people, edges
 * and bottlenecks after applying that distribution, so a caller can compare
 * the current graph with the proposed handover.
 *
 * Comment scanning is best-effort: a failed fetch leaves `relatedPeople` empty
 * but never fails the whole graph.
 *
 * @param {string[]} issueKeys Issue keys to analyse.
 * @param {{
 *   proposedAssignments?: { key: string, assignee: string }[],
 *   absences?: { assignee: string, from: string, to: string }[]
 * }} [options]
 * @returns {Promise<object>} Teamwork graph.
 */
export const getTeamworkGraph = async (issueKeys, options = {}) => {
  const { proposedAssignments = [], absences = [] } = options;

  /** @type {Record<string, object>} */
  const issues = {};
  for (const key of issueKeys) {
    issues[key] = {
      summary: '',
      labels: [],
      assignee: '',
      blockedBy: [],
      blocks: [],
      related: [],
      relatedPeople: [],
    };
  }

  // Fetch summary, labels, links and assignee in batches of 20.
  const BATCH = 20;
  for (let i = 0; i < issueKeys.length; i += BATCH) {
    const batch = issueKeys.slice(i, i + BATCH);
    const keyList = batch.map((k) => `"${toJqlLiteral(k)}"`).join(', ');
    const jql = `key in (${keyList})`;

    try {
      const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Accept-Language': 'en',
        },
        body: JSON.stringify({
          jql,
          fields: ['summary', 'labels', 'issuelinks', 'assignee'],
          maxResults: batch.length,
        }),
      });

      if (response.ok) {
        const page = await response.json();
        for (const issue of page.issues ?? []) {
          const target = issues[issue.key];
          if (!target) continue;

          target.summary = issue.fields?.summary ?? '';
          target.labels = issue.fields?.labels ?? [];
          target.assignee = issue.fields?.assignee?.accountId ?? '';

          for (const link of issue.fields?.issuelinks ?? []) {
            const typeName = String(link?.type?.name ?? '').toLowerCase();

            if (isBlocksLink(link)) {
              if (link.outwardIssue?.key) target.blocks.push(link.outwardIssue.key);
              if (link.inwardIssue?.key) target.blockedBy.push(link.inwardIssue.key);
            } else {
              const other = link.outwardIssue ?? link.inwardIssue;
              if (other?.key) {
                target.related.push({
                  key: other.key,
                  type: typeName || 'relates',
                  direction: link.outwardIssue ? 'outward' : 'inward',
                });
              }
            }
          }
        }
      }
    } catch (err) {
      console.error('[teamwork] issue batch failed:', err?.message);
    }
  }

  // Blocking links often point to issues outside the requested set. Fetch the
  // owner and summary of those one-hop neighbours so `edges` can say who is on
  // the other side of a dependency (for example "MC-39 is blocked by MC-34,
  // which Ada owns"). Failures are ignored: the graph still works with the
  // requested issues.
  const linkedKeys = new Set();
  for (const key of issueKeys) {
    for (const other of [...issues[key].blockedBy, ...issues[key].blocks]) {
      if (!issues[other]) linkedKeys.add(other);
    }
  }

  /** @type {Record<string, { summary: string, assignee: string }>} */
  const linkedMeta = {};
  const linkedList = [...linkedKeys];
  for (let i = 0; i < linkedList.length; i += BATCH) {
    const batch = linkedList.slice(i, i + BATCH);
    const keyList = batch.map((k) => `"${toJqlLiteral(k)}"`).join(', ');

    try {
      const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Accept-Language': 'en',
        },
        body: JSON.stringify({
          jql: `key in (${keyList})`,
          fields: ['summary', 'assignee'],
          maxResults: batch.length,
        }),
      });

      if (response.ok) {
        const page = await response.json();
        for (const issue of page.issues ?? []) {
          linkedMeta[issue.key] = {
            summary: issue.fields?.summary ?? '',
            assignee: issue.fields?.assignee?.accountId ?? '',
          };
        }
      }
    } catch (err) {
      console.error('[teamwork] linked issue batch failed:', err?.message);
    }
  }

  // Best-effort: scan recent comments for @mentions (related people).
  // We do this in parallel but with a short timeout via Promise.allSettled.
  const commentPromises = issueKeys.map(async (key) => {
    try {
      const response = await api.asUser().requestJira(
        route`/rest/api/3/issue/${key}/comment?maxResults=10&orderBy=-created`
      );
      if (!response.ok) return { key, mentions: [] };
      const data = await response.json();
      const mentions = new Set();
      for (const comment of data.comments ?? []) {
        // Mentions are ADF nodes with `attrs.id` = accountId; collect those.
        collectMentionIds(comment.body, mentions);
      }
      return { key, mentions: Array.from(mentions) };
    } catch (err) {
      console.error(`[teamwork] comments for ${key} failed:`, err?.message);
      return { key, mentions: [] };
    }
  });

  const commentResults = await Promise.allSettled(commentPromises);
  for (const r of commentResults) {
    if (r.status === 'fulfilled' && r.value) {
      issues[r.value.key].relatedPeople = r.value.mentions;
    }
  }

  // Absences indexed by accountId (only the people in this graph matter).
  const absenceByAccount = {};
  for (const record of absences) {
    if (record?.assignee) {
      absenceByAccount[record.assignee] = { from: record.from, to: record.to };
    }
  }

  // Owner per key, for both the requested issues and the one-hop neighbours.
  const assigneeByKey = {};
  for (const key of issueKeys) {
    assigneeByKey[key] = issues[key].assignee;
  }
  for (const [key, meta] of Object.entries(linkedMeta)) {
    if (!(key in assigneeByKey)) {
      assigneeByKey[key] = meta.assignee;
    }
  }

  const before = buildGraphSnapshot(issueKeys, issues, assigneeByKey, absenceByAccount);

  // Display names for everyone who can appear in the graph (current owners,
  // neighbours, mentioned people and the proposed new owners). A failed lookup
  // falls back to the accountId, so names are a nicety, never a requirement.
  const peopleIds = new Set([
    ...Object.keys(before.people),
    ...proposedAssignments.map((item) => item?.assignee).filter(Boolean),
  ]);
  const nameEntries = await Promise.all(
    [...peopleIds].map(async (accountId) => [accountId, await getUserDisplayName(accountId)])
  );
  const nameByAccount = new Map(nameEntries);

  /**
   * Adds display names to a snapshot so the JSON is readable in Rovo.
   *
   * @param {{ people: object, edges: object[], bottlenecks: object[] }} snapshot
   * @returns {{ people: object, edges: object[], bottlenecks: object[] }}
   */
  const withNames = (snapshot) => ({
    people: Object.fromEntries(
      Object.entries(snapshot.people).map(([accountId, person]) => [
        accountId,
        { ...person, name: nameByAccount.get(accountId) ?? accountId },
      ])
    ),
    edges: snapshot.edges.map((edge) => ({
      ...edge,
      fromName: nameByAccount.get(edge.from) ?? edge.from,
      toName: nameByAccount.get(edge.to) ?? edge.to,
    })),
    bottlenecks: snapshot.bottlenecks.map((entry) => ({
      ...entry,
      name: nameByAccount.get(entry.accountId) ?? entry.accountId,
    })),
  });

  const beforeNamed = withNames(before);

  let after = null;
  if (Array.isArray(proposedAssignments) && proposedAssignments.length > 0) {
    const afterAssignees = { ...assigneeByKey };
    for (const item of proposedAssignments) {
      if (item?.key && item?.assignee && issues[item.key]) {
        afterAssignees[item.key] = item.assignee;
      }
    }
    after = withNames(buildGraphSnapshot(issueKeys, issues, afterAssignees, absenceByAccount));
  }

  // Only report absences for people who actually appear in the graph, so the
  // response is not padded with unrelated KVS records.
  const graphPeople = new Set([
    ...Object.keys(beforeNamed.people),
    ...(after ? Object.keys(after.people) : []),
  ]);
  const graphAbsences = {};
  for (const accountId of graphPeople) {
    if (absenceByAccount[accountId]) {
      graphAbsences[accountId] = absenceByAccount[accountId];
    }
  }

  return {
    issues,
    people: beforeNamed.people,
    edges: beforeNamed.edges,
    bottlenecks: beforeNamed.bottlenecks,
    absences: graphAbsences,
    after,
  };
};

/**
 * Derives people, collaboration edges and bottlenecks from the issue map.
 *
 * Kept separate so `getTeamworkGraph` can build the same snapshot twice: once
 * with the current owners and once with a proposed distribution.
 *
 * @param {string[]} issueKeys Issue keys in the graph.
 * @param {Record<string, object>} issues Per-issue data.
 * @param {Record<string, string>} assigneeByKey Current owner per issue.
 * @param {Record<string, { from: string, to: string }>} absenceByAccount
 * @returns {{ people: object, edges: object[], bottlenecks: object[] }}
 */
const buildGraphSnapshot = (issueKeys, issues, assigneeByKey, absenceByAccount) => {
  /** @type {Record<string, { issues: string[], absent: boolean, absence: object|null }>} */
  const people = {};

  const linkPerson = (accountId, key) => {
    if (!accountId) return;
    if (!people[accountId]) {
      people[accountId] = {
        issues: [],
        absent: Boolean(absenceByAccount[accountId]),
        absence: absenceByAccount[accountId] ?? null,
      };
    }
    if (!people[accountId].issues.includes(key)) {
      people[accountId].issues.push(key);
    }
  };

  // Owners of the requested issues, mentioned people, and owners on the other
  // side of a blocking link all belong to the graph.
  for (const key of issueKeys) {
    linkPerson(assigneeByKey[key], key);
    for (const person of issues[key].relatedPeople ?? []) {
      linkPerson(person, key);
    }
    for (const other of [...issues[key].blockedBy, ...issues[key].blocks]) {
      linkPerson(assigneeByKey[other], other);
    }
  }

  // Collaboration edges:
  // - one person's issue blocks another person's issue (a real dependency);
  // - two people are mentioned in the same issue.
  // Each issue pair counts once, even when both issues are in the requested set
  // and Jira reports the link from both sides.
  const weights = new Map();
  const seenIssuePairs = new Set();
  const addEdge = (a, b) => {
    if (!a || !b || a === b) return;
    const [from, to] = [a, b].sort();
    const id = `${from}|${to}`;
    weights.set(id, (weights.get(id) ?? 0) + 1);
  };

  for (const key of issueKeys) {
    const owner = assigneeByKey[key];

    for (const other of [...issues[key].blockedBy, ...issues[key].blocks]) {
      const pairId = [key, other].sort().join('|');
      if (seenIssuePairs.has(pairId)) continue;
      seenIssuePairs.add(pairId);
      addEdge(owner, assigneeByKey[other]);
    }

    const holders = [owner, ...(issues[key].relatedPeople ?? [])].filter(Boolean);
    for (let i = 0; i < holders.length; i += 1) {
      for (let j = i + 1; j < holders.length; j += 1) {
        addEdge(holders[i], holders[j]);
      }
    }
  }

  const edges = Array.from(weights.entries())
    .map(([id, weight]) => {
      const [from, to] = id.split('|');
      return { from, to, weight };
    })
    .sort((a, b) => b.weight - a.weight);

  // Bottlenecks: issues that block / are blocked by others, per owner.
  const stats = {};
  for (const key of issueKeys) {
    const accountId = assigneeByKey[key];
    if (!accountId) continue;
    if (!stats[accountId]) {
      stats[accountId] = { accountId, blocking: 0, blocked: 0, total: 0 };
    }
    const blocking = (issues[key].blocks ?? []).length;
    const blocked = (issues[key].blockedBy ?? []).length;
    stats[accountId].blocking += blocking;
    stats[accountId].blocked += blocked;
    stats[accountId].total += blocking + blocked;
  }

  const bottlenecks = Object.values(stats)
    .filter((entry) => entry.total > 0)
    .sort((a, b) => b.total - a.total);

  return { people, edges, bottlenecks };
};

/**
 * Collects the accountIds of @mentions inside an ADF (Atlassian Document
 * Format) node.
 *
 * A mention is stored as `{ type: 'mention', attrs: { id: '<accountId>',
 * text: '@Name' } }`, so `attrs.id` is the stable identifier we want — not the
 * display name, which can change.
 *
 * @param {object} node ADF node (comment body, paragraph, etc.).
 * @param {Set<string>} ids Set that receives every accountId found.
 * @returns {void}
 */
const collectMentionIds = (node, ids) => {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (node.type === 'mention' && node.attrs?.id) {
    ids.add(node.attrs.id);
  }

  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectMentionIds(child, ids);
    }
  }
};

/**
 * Finds projects whose key matches a prefix typed by the user.
 *
 * Typing "MS" in the issue field means "the MS project" far more often than it
 * means free text, so we resolve it before asking Jira for suggestions.
 *
 * @param {string} prefix Project key prefix, already uppercase.
 * @returns {Promise<string[]>} Up to three project keys, exact match first.
 */
const findProjectKeys = async (prefix) => {
  const upper = prefix.toUpperCase();

  // 1) Exact project key. This is the only reliable way to know whether
  //    "MS" is a real project: the search endpoint ranks by name and can bury
  //    a short key below longer ones such as "MSD".
  try {
    const exact = await api.asUser().requestJira(route`/rest/api/3/project/${upper}`);
    if (exact.ok) {
      const project = await exact.json();
      if (project?.key) {
        return [project.key];
      }
    }
  } catch (err) {
    console.error('[search] exact project lookup failed:', err?.message);
  }

  // 2) Prefix search, used only when the exact key does not exist.
  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/project/search?query=${encodeURIComponent(prefix)}&maxResults=20`
    );

    if (!response.ok) {
      return [];
    }

    const data = await response.json();
    const matches = (data.values ?? [])
      .filter((project) => String(project?.key ?? '').toUpperCase().startsWith(upper))
      .map((project) => project.key)
      .filter(Boolean);

    matches.sort((a, b) => {
      const aExact = a.toUpperCase() === upper ? 0 : 1;
      const bExact = b.toUpperCase() === upper ? 0 : 1;
      return aExact - bExact;
    });

    return matches.slice(0, 3);
  } catch (err) {
    console.error('[search] project lookup failed:', err?.message);
    return [];
  }
};

/**
 * Returns issues in the given projects whose key starts with `prefix`.
 *
 * JQL cannot wildcard issue keys, so we fetch keys in ascending order and
 * filter locally. That is what makes "MS-1" suggest MS-1, MS-10, MS-11…
 *
 * @param {string[]} projectKeys Projects to search.
 * @param {string} prefix Full token typed by the user (for example "MS-1").
 * @param {number} limit Maximum number of suggestions.
 * @returns {Promise<{ key: string, summary: string }[]>}
 */
const searchIssuesInProjects = async (projectKeys, prefix, limit) => {
  const keyList = projectKeys.map((key) => `"${key}"`).join(', ');

  const run = async (orderBy) =>
    api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({
        jql: `project in (${keyList}) ORDER BY ${orderBy}`,
        fields: ['summary'],
        maxResults: 50,
      }),
    });

  try {
    let response = await run('key ASC');

    // Some instances reject sorting by key; recent issues still help.
    if (!response.ok) {
      response = await run('updated DESC');
    }

    if (!response.ok) {
      return [];
    }

    const data = await response.json();
    const upper = prefix.toUpperCase();
    return (data.issues ?? [])
      .filter((issue) => String(issue?.key ?? '').toUpperCase().startsWith(upper))
      .slice(0, limit)
      .map((issue) => ({
        key: issue.key,
        summary: issue.fields?.summary ?? '',
      }));
  } catch (err) {
    console.error('[search] project issue search failed:', err?.message);
    return [];
  }
};

/**
 * Autocomplete for the "Issue keys" field in the Teamwork Graph screen.
 *
 * Strategy, best first:
 * 1. Treat the token as a project key prefix ("MS", "MS-1") and list matching
 *    issues. This is the only way to guarantee that "MS" surfaces "MS-1".
 * 2. Jira's internal issue picker, which understands free text and summaries.
 * 3. Plain JQL over exact key and text as a last resort.
 *
 * Read-only and best-effort: any failure returns an empty list instead of
 * breaking the page.
 *
 * @param {string} query Text typed by the user (last comma-separated token).
 * @param {number} [limit] Maximum number of suggestions to return.
 * @returns {Promise<{ key: string, summary: string }[]>}
 */
export const searchIssues = async (query, limit = 8) => {
  const term = String(query ?? '').trim();
  if (term.length < 2) {
    return [];
  }

  // 1) Project key prefix: "MS" or "MS-1".
  const projectHint = term.split('-')[0].toUpperCase();
  if (/^[A-Z][A-Z0-9_]*$/.test(projectHint)) {
    const projectKeys = await findProjectKeys(projectHint);
    if (projectKeys.length > 0) {
      const byProject = await searchIssuesInProjects(projectKeys, term, limit);
      if (byProject.length > 0) {
        return byProject;
      }

      // If the token is an exact project key ("MS"), do not fall through to
      // unrelated text matches ("SECOPS-11", "MSD-1"): an empty project should
      // look empty, not noisy.
      if (projectKeys.length === 1 && projectKeys[0].toUpperCase() === projectHint) {
        return [];
      }
    }
  }

  // 2) Native Jira issue picker (same suggestions as Jira's own search box).
  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/picker?query=${encodeURIComponent(term)}&showSubTasks=true`
    );
    if (response.ok) {
      const data = await response.json();
      const seen = new Set();
      const suggestions = [];

      for (const section of data.sections ?? []) {
        for (const issue of section.issues ?? []) {
          const key = issue?.key;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          suggestions.push({
            key,
            summary: issue.summaryText ?? issue.summary ?? '',
          });
          if (suggestions.length >= limit) break;
        }
        if (suggestions.length >= limit) break;
      }

      if (suggestions.length > 0) {
        return suggestions;
      }
    }
  } catch (err) {
    console.error('[search] issue picker failed:', err?.message);
  }

  // 3) Fallback: JQL over exact key and free text.
  // Quotes/backslashes are stripped so the user cannot inject JQL.
  const safe = term.replace(/["\\]/g, ' ').trim();
  if (!safe) {
    return [];
  }

  const clauses = [`text ~ "${safe}*"`];
  if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(safe)) {
    clauses.unshift(`key = "${safe}"`);
  }

  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
      },
      body: JSON.stringify({
        jql: `(${clauses.join(' OR ')}) ORDER BY updated DESC`,
        fields: ['summary'],
        maxResults: limit,
      }),
    });

    if (!response.ok) {
      console.error(`[search] JQL fallback failed with status ${response.status}`);
      return [];
    }

    const data = await response.json();
    return (data.issues ?? []).map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary ?? '',
    }));
  } catch (err) {
    console.error('[search] JQL fallback threw:', err?.message);
    return [];
  }
};
