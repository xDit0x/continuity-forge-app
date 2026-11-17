import Resolver from '@forge/resolver';
import { handover } from './handover';
import { simulateAbsence } from './simulate';

const resolver = new Resolver();

// Week 1 endpoint: reads the assignee's open issues in Jira and returns the
// frozen SimulateRequest -> SimulateResponse contract.
resolver.define('simulate', simulateAbsence);

// Week 3 endpoint: reassigns the selected issues and creates the Confluence
// handover page. Same frozen-contract discipline as `simulate`.
resolver.define('handover', handover);

export const handler = resolver.getDefinitions();
