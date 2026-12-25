import type { FixtureStore } from './fixture';

// Metro chooses .native or .web. Any other environment fails closed.
export async function openFixtureStore(): Promise<FixtureStore> {
  throw new Error('No supported fixture storage adapter');
}
