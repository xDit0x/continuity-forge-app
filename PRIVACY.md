# Continuity — Privacy Policy

Effective date: December 18, 2026

Continuity is a Forge app for Jira and Confluence developed for Codegeist 2026.

## Data the app accesses

- Jira projects, issues, assignees, comments, issue links and statuses, to simulate absences, suggest handovers and build the teamwork graph.
- Confluence spaces and pages, to create handover pages.
- Team member names and Atlassian account IDs, to show who is involved in a handover.
- Absence records (person, dates, status) that you register in the app.

All product access uses the Atlassian Forge `asUser` API and runs with the permissions of the logged-in user.

## How data is stored

Registered absences and handover state are stored in Forge Key-Value Storage on Atlassian's hosted platform. Uninstalling the app removes its stored data.

## AI features

Issue summaries and handover notes may be sent to Forge LLM (Claude) to generate explanations and handover text. No third-party AI service is called directly by this app.

## What the app does not do

- It does not sell or share data with third parties.
- It does not use analytics, tracking or advertising.
- It does not transfer data outside the Atlassian Forge platform.

## Contact

Questions or requests: open an issue at https://github.com/xDit0x/continuity-forge-app/issues
