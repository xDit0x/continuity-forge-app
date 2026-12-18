# Continuity

Forge app (Jira UI Kit + Confluence) to manage absences: simulates the impact
of someone being away, distributes their issues among teammates and leaves a
handover page in Confluence. Includes a "welcome back" summary view and a
teamwork graph that explains how people collaborate on the at-risk issues.

## Try it out

- **Live app:** [Open Continuity in Jira](https://one-atlas-nghv.atlassian.net/jira/apps/556934ef-e4ce-4b9c-8b5a-76cc34e6a7fe/4e3b1ad2-2c1b-4066-80ca-e20cb33f8083) on the `one-atlas-nghv.atlassian.net` site. This link requires a user account on that site — ask the team for access.
<!-- Demo video: add the link here once recorded. -->

### Run it on your own Atlassian Cloud site

Requirements: Node.js 22 LTS or later, an Atlassian Cloud site with Jira and Confluence, and a Forge developer account. The app asks for read/write Jira work, Jira user read, Confluence page write and space read, app storage, and read-only Teamwork Graph scopes.

```bash
npm install -g @forge/cli
forge login
git clone https://github.com/xDit0x/continuity-forge-app.git
cd continuity-forge-app
npm install
forge register          # creates your own copy and writes its app id into manifest.yml
forge deploy -e development --non-interactive
forge install -e development
```

`forge install` asks for your site and product; install it on both **Jira** and **Confluence**. Then open **Apps → Continuity** in Jira. You can also pass the site explicitly:

```bash
forge install -s <your-site>.atlassian.net -p Jira -e development
forge install -s <your-site>.atlassian.net -p Confluence -e development
```

Optional: pin the Confluence space for handover pages, then deploy again:

```bash
forge variables set CONFLUENCE_SPACE_KEY <SPACE_KEY> -e development
forge deploy -e development --non-interactive
```

To populate a site with demo issues, see [Demo data](#demo-data).

## Structure

```
manifest.yml               Modules, function, scopes and environment variables
src/resolvers/             Backend endpoints (simulate, handover, returnSummary)
  index.js                 Resolver registration
  simulate.js              Impact of an absence + risk level
  handover.js              Reassignment (one or several owners) + page
  returnSummary.js         "What happened while you were away"
  teamworkGraph.js         Collaboration graph: people, edges, bottlenecks, absences
  absence.js               Shared validation of the absence payload
src/services/              Product clients
  jira.js                  JQL searches, issue reads, reassignment
  confluence.js            Space discovery and page creation (API v2)
  llm.js                   Explanations and notes with Forge LLM + fallback templates
src/types/contracts.js     Frozen contract between backend and frontend (JSDoc)
src/utils/dates.js         ISO-8601 date utilities
src/frontend/              UI Kit (owned by B; A does not touch it)
  views/TeamworkGraph.jsx Teamwork graph screen (issue keys -> people/edges/bottlenecks)
scripts/seed-demo.mjs      Reproducible demo data (runs locally)
```

## Contracts

| Resolver | Payload | Response |
|---|---|---|
| `simulate` | `{ assignee, from, to }` | `{ riskLevel, affectedIssues, blockedIssues, explanation }` |
| `handover` | `{ assignments: [{ key, assignee }] }` or `{ issueKeys, assignee }` | `{ reassigned, confluencePageUrl, notes }` |
| `returnSummary` | `{ assignee, from, to }` | `{ absentDays, openIssues, completedWhileAway, explanation }` |
| `getTeamworkGraph` | `{ issueKeys: string[] }` or `{ issueKeys, proposedAssignments }` | `{ issues, people, edges, bottlenecks, absences, after }` |

Relevant rules:

- Maximum **20 issues** per handover (25 s resolver budget).
- `assignments` is the preferred format; `issueKeys + assignee` is still accepted.
- `explanation` is always a string: a template is used if the LLM fails.
- Handover comments accept an optional `skipCommentKeys` list and
  `customComments: [{ key, comment }]`: the user can opt out per issue or
  replace the AI note with their own text (signed with their name).
- Errors are actionable and shown as-is by the UI.

Full types are documented in `src/types/contracts.js`.

## Environment variables

| Variable | Default | Usage |
|---|---|---|
| `CONFLUENCE_SPACE_KEY` | empty | Key of the space where handover pages are created. Empty = first visible global space. |

```bash
forge variables set CONFLUENCE_SPACE_KEY EO -e development
forge deploy -e development --non-interactive   # variables apply on deploy
```

If the configured key does not exist or the user has no access, the handover fails
with a clear message instead of writing to another space.

## Rovo / MCP

The app exposes five tools for Rovo agents (and external MCP clients):

| Tool | Action | Reuses |
|---|---|---|
| `simulate-absence` | Risk and impact of an absence | `simulate` |
| `create-handover` | Reassigns issues and creates the page | `handover` |
| `return-summary` | What awaits on return | `returnSummary` |
| `suggest-assignees` | Owner proposals for the affected issues | `suggestAssignees` |
| `get-teamwork-graph` | Collaboration graph (people, edges, bottlenecks, absences) | `getTeamworkGraph` |

Handlers live in `src/actions.js` and only adapt the payload: validation,
the 20-issue limit, waves of 5 and error messages are the same as in the UI.
The agent writes an email or name, and `resolveUserAccountId()` turns it into an
`accountId` (it fails listing candidates when ambiguous).

Requirements:

- Rovo enabled on the site (otherwise the tools do not appear in Rovo Studio).
- `forge deploy` + `forge install --upgrade` after changing modules.
- For external clients: enable the tools in **Atlassian Administration → Apps
  → Sites → Connected apps** and use `https://mcp.atlassian.com/forge/<appId>`.

Test: **Ask Rovo → Create agent → Tools → Connected apps → Continuity**, add
the three tools and publish. Handler logs start with `[mcp]`.

## Development

```bash
npm install
npm run lint                  # ESLint (what CI runs)
forge lint                    # validates manifest and modules
forge deploy -e development --non-interactive
```

Scope or module changes also require reinstalling:

```bash
forge install --upgrade -s one-atlas-nghv.atlassian.net -p Jira -e development
forge install --upgrade -s one-atlas-nghv.atlassian.net -p Confluence -e development
```

## Demo data

`scripts/seed-demo.mjs` creates 3 open issues with due dates, a real "Blocks"
link and one already-closed issue. It runs locally with your own token; the token
is not stored or shared.

```bash
ATLASSIAN_EMAIL=you@email ATLASSIAN_TOKEN=xxxx npm run seed -- --list
ATLASSIAN_EMAIL=you@email ATLASSIAN_TOKEN=xxxx npm run seed -- CONT
ATLASSIAN_EMAIL=you@email ATLASSIAN_TOKEN=xxxx npm run seed -- CONT --assignee=ada@company.com
```
