import { openFixtureStore } from './fixture-store';
import { createLocalResource } from './local-resource';

// Development-only singleton. A real workspace resource must be owned by the
// verified session and disposed on permission expiry or account switch.
export const leadListResource = createLocalResource(async () => {
  const store = await openFixtureStore();
  return store.listLeads();
});
