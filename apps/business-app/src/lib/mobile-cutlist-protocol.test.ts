import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  localCutlistWriter,
  localCutlistPromoter,
  promoteLocalCutlist,
  readLocalCutlists,
  phoneRows,
  removeReviewed,
  storeCutlist,
  syncEditors,
  type PhoneRow,
} from '../app/dashboard/phone-editor';

const parent = '11111111-1111-4111-8111-111111111111';
const key = '22222222-2222-4222-8222-222222222222';
const remote = '33333333-3333-4333-8333-333333333333';
const editToken = '44444444-4444-4444-8444-444444444444';
const nextToken = '55555555-5555-4555-8555-555555555555';
const command = { parent, key, remote, editToken, version: 1 };
const creation: PhoneRow = {
  key: parent,
  kind: 'cutlist',
  state: 'review',
  label: 'Creation',
  input: { document: { projectName: 'Original' } },
};
const child: PhoneRow = {
  key,
  kind: 'cutlist',
  state: 'draft',
  label: 'Later draft',
  input: {
    localCutlistParent: parent,
    creation: creation.input,
    editToken,
    document: { projectName: 'Changed' },
  },
};

afterEach(() => vi.unstubAllGlobals());

// This fixture verifies JavaScript wire admission only. Kotlin tests prove
// actual source, permission, storage and promotion validation.
function device() {
  let rows = structuredClone([creation, child]);
  let version = 3;
  let capability: number | undefined = 1;
  let generation: string | undefined = 'local-cutlist-one';
  let account = 'account-one';
  let disconnected = true;
  let changeOnWrite = false;
  let disconnectOnClaim = false;
  const requests: Record<string, unknown>[] = [];
  const promote = vi.fn<
    (input: Record<string, unknown>) => Record<string, unknown>
  >(() => ({ promoted: true, ...command, editToken: nextToken }));
  const bridge = {
    onmessage: (_event: { data: string }) => {
      void _event;
    },
    postMessage(raw: string) {
      const request = JSON.parse(raw);
      requests.push(request);
      const write = request.rows || request.localCutlistDraft;
      const reply = (value: Record<string, unknown> = {}) =>
        bridge.onmessage({
          data: JSON.stringify({
            id: request.id,
            ok: true,
            rows,
            version,
            generation,
            localCutlistDrafts: capability,
            ...value,
          }),
        });
      if (write && changeOnWrite) {
        generation = 'local-cutlist-two';
        changeOnWrite = false;
      }
      if (
        request.owner !== account ||
        (write &&
          (request.version !== version || request.generation !== generation))
      )
        return reply({ ok: false, message: 'Saved workspace changed' });
      if (request.localCutlistDraft) {
        try {
          reply({ localCutlistDraft: promote(request.localCutlistDraft) });
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (request.rows) {
        rows = structuredClone(request.rows);
        version++;
        if (disconnectOnClaim && rows.some((row) => row.state === 'sending'))
          disconnected = true;
      }
      reply();
    },
  };
  vi.stubGlobal('window', {
    BusinessEditorStore: bridge,
    businessPhoneOffline: () => disconnected,
    setTimeout,
    clearTimeout,
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal('document', {
    querySelector: () => ({ dataset: { editorOwner: account } }),
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ ok: true }),
  );
  vi.stubGlobal('fetch', fetch);
  return {
    requests,
    promote,
    fetch,
    rows: () => structuredClone(rows),
    seed: (value: PhoneRow[]) => {
      rows = structuredClone(value);
    },
    unsupported: () => {
      capability = undefined;
    },
    legacy: () => {
      generation = undefined;
    },
    changeOnWrite: () => {
      changeOnWrite = true;
    },
    switchAccount: () => {
      account = 'account-two';
    },
    online: () => {
      disconnected = false;
    },
    disconnectWhenClaimed: () => {
      disconnectOnClaim = true;
    },
  };
}

describe('native new cutlist draft transport', () => {
  it.each(['unsupported', 'legacy'] as const)(
    'refuses %s native storage before editing or promotion',
    async (mode) => {
      const d = device();
      d[mode]();
      await expect(readLocalCutlists()).rejects.toThrow(/Update the Android/);
      const update = vi.fn();
      await expect(localCutlistWriter()(update)).rejects.toThrow(
        /Update the Android/,
      );
      await expect(promoteLocalCutlist(command)).rejects.toThrow(
        /Update the Android/,
      );
      expect(update).not.toHaveBeenCalled();
      expect(
        d.requests.some((request) => request.rows || request.localCutlistDraft),
      ).toBe(false);
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it('pins the account and checks storage generation before each draft write', async () => {
    const d = device();
    const writer = localCutlistWriter();
    const promoter = localCutlistPromoter();
    const before = d.rows();
    d.changeOnWrite();
    await expect(
      writer((rows) => {
        rows[1]!.label = 'Unconfirmed';
      }),
    ).rejects.toThrow(/changed/);
    expect(d.rows()).toEqual(before);
    d.switchAccount();
    const calls = d.requests.length;
    await expect(async () => writer(() => {})).rejects.toThrow(
      /storage unavailable/,
    );
    await expect(async () => promoter(command)).rejects.toThrow(
      /storage unavailable/,
    );
    expect(d.requests).toHaveLength(calls);
  });

  it('sends promotion as one typed request with the fresh queue version and generation', async () => {
    const d = device();
    expect(await promoteLocalCutlist(command)).toEqual({ remote });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[1]).toMatchObject({
      owner: 'account-one',
      generation: 'local-cutlist-one',
      version: 3,
      localCutlistDraft: { action: 'promote', ...command },
    });
    expect(d.requests[1]).not.toHaveProperty('rows');
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { promoted: false },
    { promoted: true, ...command, remote: parent, editToken: nextToken },
    { promoted: true, ...command, version: 2, editToken: nextToken },
    { promoted: true, ...command, key: parent, editToken: nextToken },
    { promoted: true, ...command, editToken },
  ])(
    'holds an incomplete or mismatched promotion receipt %#',
    async (reply) => {
      const d = device();
      d.promote.mockReturnValue(reply);
      await expect(promoteLocalCutlist(command)).rejects.toThrow(/unconfirmed/);
      expect(d.requests).toHaveLength(2);
      expect(d.requests.some((request) => request.rows)).toBe(false);
      expect(d.rows()).toEqual([creation, child]);
    },
  );

  it('retains both source and child on generation failure without generic fallback', async () => {
    const d = device();
    d.changeOnWrite();
    await expect(promoteLocalCutlist(command)).rejects.toThrow(/changed/);
    expect(d.promote).not.toHaveBeenCalled();
    expect(d.rows()).toEqual([creation, child]);
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('blocks old save and discard helpers from replacing either bound row', async () => {
    const d = device();
    for (const selected of [parent, key]) {
      await expect(
        storeCutlist(selected, { projectName: 'Replacement' }),
      ).rejects.toThrow(/local editor/);
      await expect(removeReviewed(selected)).rejects.toThrow(/remains saved/);
    }
    expect(d.rows()).toEqual([creation, child]);
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('leaves capable new creations to native dispatch without starving unrelated work', async () => {
    const d = device();
    const pending: PhoneRow = { ...creation, state: 'pending' };
    d.seed([
      pending,
      child,
      {
        key: 'settings',
        kind: 'defaults',
        state: 'pending',
        label: 'Settings',
        input: {},
      },
    ]);
    d.online();
    await syncEditors();
    expect(d.rows().find((row) => row.key === parent)).toEqual(pending);
    expect(d.rows().find((row) => row.key === key)).toEqual(child);
    expect(d.rows().find((row) => row.key === 'settings')?.state).toBe('done');
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.fetch.mock.calls[0]![1]?.body)).kind).toBe(
      'defaults',
    );
  });

  it('holds a legacy creation if Sync turns off after claim and never rearms it', async () => {
    const d = device();
    d.unsupported();
    d.seed([{ ...creation, state: 'pending' }]);
    d.disconnectWhenClaimed();
    d.online();
    await syncEditors();
    expect(d.rows()[0]).toMatchObject({
      state: 'review',
      input: creation.input,
    });
    expect(d.rows()[0]?.error).toMatch(/remains held/);
    expect(d.fetch).not.toHaveBeenCalled();
    d.online();
    await syncEditors();
    expect(d.rows()[0]?.state).toBe('review');
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('keeps the creation receipt when unrelated done rows are cleaned up', async () => {
    const d = device();
    const source: PhoneRow = {
      ...creation,
      state: 'done',
      remote,
      input: { id: remote, version: 1 },
    };
    const completed: PhoneRow[] = Array.from({ length: 15 }, (_, index) => ({
      key: 'done-' + index,
      kind: 'defaults',
      state: 'done',
      label: 'Earlier settings',
      input: {},
    }));
    d.seed([
      source,
      child,
      ...completed,
      {
        key: 'next',
        kind: 'defaults',
        state: 'pending',
        label: 'Explicit settings',
        input: {},
      },
    ]);
    d.online();
    await syncEditors();
    const retained = await phoneRows();
    expect(retained.find((row) => row.key === parent)).toEqual(source);
    expect(retained.find((row) => row.key === key)).toEqual(child);
    expect(retained.filter((row) => row.state === 'done')).toHaveLength(11);
    expect(d.fetch).toHaveBeenCalledTimes(1);
  });
});
