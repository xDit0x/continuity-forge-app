import api, { route } from '@forge/api';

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
 * @param {{ assignee: string }} params
 * @returns {Promise<{ affectedIssues: import('../types/contracts').AffectedIssue[], blockedIssues: import('../types/contracts').BlockedIssue[] }>}
 */
export const getAbsenceImpact = async ({ assignee }) => {
  const accountId = toJqlLiteral(assignee);

  // Only open work matters for a handover: issues already Done need no owner.
  const jql =
    `assignee = "${accountId}" AND statusCategory != Done ORDER BY duedate ASC`;

  console.log(`[jira] searching open issues for ${accountId}`);

  const issues = [];
  let nextPageToken;

  do {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jql,
        fields: SEARCH_FIELDS,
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
    issues.push(...(page.issues ?? []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < MAX_ISSUES);

  console.log(`[jira] found ${issues.length} open issues`);

  // Safety net. The JQL already asks for `statusCategory != Done`, but some
  // demo workflows name a status "Completado" while keeping it in another
  // category, and a status name must never be trusted as "finished".
  const openIssues = issues.filter(
    (issue) => issue.fields?.status?.statusCategory?.key !== 'done'
  );

  if (openIssues.length !== issues.length) {
    console.log(
      `[jira] ignored ${issues.length - openIssues.length} issue(s) already done`
    );
  }

  /** @type {import('../types/contracts').AffectedIssue[]} */
  const affectedIssues = openIssues.map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '',
    status: issue.fields?.status?.name ?? 'Unknown',
    dueDate: issue.fields?.duedate ?? '',
  }));

  /**
   * Keyed by issue key so the same blocked issue is reported once even when
   * several of our issues block it.
   *
   * @type {Map<string, import('../types/contracts').BlockedIssue>}
   */
  const blockedByKey = new Map();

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

  console.log(`[jira] found ${blockedByKey.size} blocked issues`);

  return {
    affectedIssues,
    blockedIssues: Array.from(blockedByKey.values()),
  };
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
    },
    body: JSON.stringify({
      jql,
      fields: ['summary', 'status', 'duedate'],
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
    status: issue.fields?.status?.name ?? 'Unknown',
    dueDate: issue.fields?.duedate ?? '',
  }));
};

/**
 * Reads the display name of a user.
 *
 * Used for the handover page header ("Nuevo responsable: ..."). Falls back to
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
 * Assigns an issue to a new owner.
 *
 * Uses `asUser()` so Jira itself enforces the assignee permission: if the
 * logged-in user cannot reassign, the API returns 403 and we surface that
 * instead of silently doing nothing.
 *
 * @param {string} issueKey Issue to reassign, for example "CONT-101".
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
      },
      body: JSON.stringify({ accountId }),
    }
  );

  if (!response.ok) {
    console.error(`[jira] reassign ${issueKey} failed with status ${response.status}`);
    throw new Error(`No se pudo reasignar ${issueKey} (HTTP ${response.status}).`);
  }
};
