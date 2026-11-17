import Resolver from '@forge/resolver';
import { simulateAbsence } from './simulate';

const resolver = new Resolver();

// Kept from the scaffold: the global page still calls it while the real UI is
// being built. Safe to delete once the frontend no longer invokes it.
resolver.define('getText', (req) => {
  console.log(req);
  return 'Hello, world!';
});

// Week 1 endpoint. Returns fixed mock data for now, but already honours the
// frozen SimulateRequest -> SimulateResponse contract.
resolver.define('simulate', simulateAbsence);

export const handler = resolver.getDefinitions();
