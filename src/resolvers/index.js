import Resolver from '@forge/resolver';
import { cancelAbsence, getAbsences, registerAbsence, recordHandBack } from './absences';
import { handover } from './handover';
import { returnSummary } from './returnSummary';
import { simulateAbsence } from './simulate';
import { suggestAssignees } from './suggest';
import { handedOverStatus } from './handedOverStatus';
import { getTeamworkGraph, testTeamworkGraph } from './teamworkGraph';
import { searchIssues } from './searchIssues';
import { getProjects, teamRisk } from './teamRisk';

const resolver = new Resolver();

// Week 1 endpoint: reads the assignee's open issues in Jira and returns the
// frozen SimulateRequest -> SimulateResponse contract.
resolver.define('simulate', simulateAbsence);

// Week 3 endpoint: reassigns the selected issues and creates the Confluence
// handover page. Same frozen-contract discipline as `simulate`.
resolver.define('handover', handover);

// Week 4 endpoint for B's "welcome back" screen: what is waiting for you and
// what got finished while you were away.
resolver.define('returnSummary', returnSummary);

// Registered absences (Forge Storage): saved after a confirmed handover and
// listed by the "Welcome back" screen so nobody types their dates twice.
resolver.define('registerAbsence', registerAbsence);
resolver.define('listAbsences', getAbsences);
resolver.define('suggestAssignees', suggestAssignees);

// "Welcome back": current state of the handed-over issues (read-only).
resolver.define('handedOverStatus', handedOverStatus);
// "Welcome back": note who gave which issue back, and when.
resolver.define('recordHandBack', recordHandBack);

// Task 5: Teamwork Graph – hidden context (labels, mentions, blockers) per issue.
resolver.define('getTeamworkGraph', getTeamworkGraph);
resolver.define('testTeamworkGraph', testTeamworkGraph);

// Team calendar: cancel an absence and give the open handed-over work back.
resolver.define('cancelAbsence', cancelAbsence);
// Task 5: read-only autocomplete for the issue key field (Jira issue picker).
resolver.define('searchIssues', searchIssues);

// Who's critical: rank a project's members by the work their absence would orphan.
resolver.define('listProjects', getProjects);
resolver.define('teamRisk', teamRisk);

export const handler = resolver.getDefinitions();
