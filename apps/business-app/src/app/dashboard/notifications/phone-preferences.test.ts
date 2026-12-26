import { expect, vi, beforeEach, afterEach, it } from 'vitest';
import { preferenceSchema } from '@business-os/core/automation';
import type { PhoneRow } from '../phone-editor';
import { openPreferences } from './phone-preferences';

const mock = vi.hoisted(() => ({
  rows: [] as PhoneRow[],
  generation: 'original',
  syncConnected: false,
  owner: 'u:o',
  fetch: vi.fn(),
}));
vi.mock('../phone-editor', () => ({
  phoneState: async () =>
    structuredClone({
      rows: mock.rows,
      generation: mock.generation,
      syncConnected: mock.syncConnected,
    }),
  phoneDraftWriter:
    () => async (update: (rows: PhoneRow[], state: typeof mock) => void) => {
      const rows = structuredClone(mock.rows);
      update(rows, mock);
      mock.rows = rows;
    },
}));
const source = {
  owner: 'u:o',
  configuration: preferenceSchema.parse({}),
  version: 0,
};
const change = { ...source.configuration, email: true };
beforeEach(() => {
  mock.rows = [];
  mock.generation = 'original';
  mock.syncConnected = false;
  mock.owner = 'u:o';
  mock.fetch.mockReset();
  vi.stubGlobal('document', {
    querySelector: () => ({ dataset: { editorOwner: mock.owner } }),
  });
  vi.stubGlobal('fetch', mock.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it('restores an offline draft and never sends it on reconnect', async () => {
  const session = await openPreferences(source);
  await session.retain(change);
  expect((await session.submit(change, 0)).message).toContain('Sync');
  mock.syncConnected = true;
  expect((await openPreferences(source)).initial).toEqual(change);
  expect(mock.fetch).not.toHaveBeenCalled();
});
it('prevents concurrent edits, generation changes and cross-account saves', async () => {
  const session = await openPreferences(source),
    other = await openPreferences(source);
  await session.retain(change);
  await expect(other.retain(source.configuration)).rejects.toThrow();
  mock.generation = 'other';
  await expect(session.retain(change)).rejects.toThrow();
  mock.owner = 'other';
  await expect(openPreferences(source)).rejects.toThrow();
  expect(mock.rows[0]?.input.configuration).toEqual(change);
});
it('requires a matching confirmation and retains the new version before refresh', async () => {
  mock.syncConnected = true;
  const session = await openPreferences(source);
  mock.fetch.mockImplementation(
    async (_url: string, { body }: { body: string }) => {
      const command = JSON.parse(body);
      expect(command.kind).toBe('notification-preferences');
      expect(command.input.version).toBe(0);
      return Response.json({
        ...command,
        ok: true,
        configuration: change,
        version: 1,
      });
    },
  );
  expect(await session.submit(change, 0)).toMatchObject({ version: 1 });
  expect(await openPreferences(source)).toMatchObject({
    initial: change,
    version: 1,
  });
  expect(mock.fetch).toHaveBeenCalledTimes(1);
});
it('does not clear or replay a draft after a missing reply', async () => {
  mock.syncConnected = true;
  mock.fetch.mockRejectedValue(Error('offline'));
  const session = await openPreferences(source);
  await session.submit(change, 0);
  expect(mock.fetch).toHaveBeenCalledTimes(1);
  const conflict = await openPreferences({ ...source, version: 2 });
  expect(conflict.conflict).toBe(true);
  await expect(conflict.retain(source.configuration)).rejects.toThrow();
  expect(mock.rows).toHaveLength(1);
  await conflict.discard();
  expect(mock.rows).toHaveLength(0);
});
it('retains the draft if confirmation belongs to another submission', async () => {
  mock.syncConnected = true;
  mock.fetch.mockResolvedValue(
    Response.json({
      ok: true,
      owner: source.owner,
      submissionId: 'other',
      version: 1,
      configuration: change,
    }),
  );
  const session = await openPreferences(source);
  expect(await session.submit(change, 0)).not.toHaveProperty('version');
  expect(mock.rows[0]?.input.confirmed).toBe(false);
});
it('reopens incomplete timezone edits without submitting them', async () => {
  const session = await openPreferences(source);
  const partial = { ...change, timezone: 'Asia/' };
  await session.retain(partial);
  const reopened = await openPreferences(source);
  expect(reopened.initial).toEqual(partial);
  mock.syncConnected = true;
  expect((await reopened.submit(partial, 0)).message).toContain('timezone');
  expect(mock.fetch).not.toHaveBeenCalled();
});
