import Resolver from '@forge/resolver';
import { simulateAbsence } from './simulate';

const resolver = new Resolver();

// Week 1 endpoint: reads the assignee's open issues in Jira and returns the
// frozen SimulateRequest -> SimulateResponse contract.
resolver.define('simulate', simulateAbsence);

export const handler = resolver.getDefinitions();
