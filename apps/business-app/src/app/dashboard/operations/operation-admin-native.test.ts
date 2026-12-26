import { describe, it, expect, vi } from 'vitest';
vi.mock('../phone-editor', () => ({ openOperationAdminChannel: vi.fn() }));
import {
  decodeOperationAdminView,
  operationAdminSession,
  type OperationAdminView,
} from './operation-admin-native';
import {
  operationAdminSeed,
  type OperationAdminContext,
} from './operation-admin-model';
const org = '10000000-0000-4000-8000-000000000001',
  actor = '10000000-0000-4000-8000-000000000002',
  id = '10000000-0000-4000-8000-000000000003',
  owner = actor + ':' + org;
const context: OperationAdminContext = {
  organizationId: org,
  actorId: actor,
  operation: 'save_handover_templates',
  projectId: null,
  target: { recordId: null, version: 0, source: 'a'.repeat(64) },
  record: null,
  choices: { members: [], projects: [], vendors: [] },
  access: { schemaVersion: 1, view: true, complete: true, submit: true },
};
const scope = { operation: context.operation, recordId: null, projectId: null };
const empty = (): OperationAdminView => ({
  draftId: id,
  token: 'b'.repeat(64),
  original: null,
  current: structuredClone(context),
  canSave: true,
  canSubmit: false,
  canReview: false,
  canCancel: false,
  canCheckReceipt: false,
});
const draft = (): OperationAdminView => ({
  ...empty(),
  canSubmit: true,
  canCancel: true,
  original: {
    draftId: id,
    scope,
    source: structuredClone(context),
    values: operationAdminSeed(context),
    status: 'draft',
    created: 1700000000000,
  },
});
describe('administration native boundary', () => {
  it('accepts raw unfinished Unicode and incomplete checks while rejecting owner, target and capability substitutions', () => {
    const v = draft();
    v.original!.values.name = '\ud800\0';
    expect(
      decodeOperationAdminView(v, scope, id, owner).original!.values.name,
    ).toBe('\ud800\0');
    for (const bad of [
      { ...v, draftId: actor },
      { ...v, current: { ...v.current, actorId: org } },
      { ...v, canCheckReceipt: true },
      { ...v, canSave: false },
      { ...v, original: { ...v.original, submissionId: id } },
      { ...v, original: { ...v.original, scope: { ...scope, recordId: id } } },
    ])
      expect(() => decodeOperationAdminView(bad, scope, id, owner)).toThrow();
  });
  it('serializes rapid raw edits using each acknowledged token and freezes the caller input before awaiting native work', async () => {
    let current = empty(),
      release: () => void = () => {},
      saveCount = 0;
    const sent: Record<string, unknown>[] = [];
    const channel = {
      assertCurrent: vi.fn(),
      confirmCurrent: async () => {},
      exchange: async (q: Record<string, unknown>) => {
        sent.push(structuredClone(q));
        if (q.action === 'read') return structuredClone(current);
        expect(q.token).toBe(current.token);
        if (saveCount++ === 0)
          await new Promise<void>((r) => {
            release = r;
          });
        current = { ...draft(), token: String(saveCount).repeat(64) };
        current.original!.values = q.values as never;
        return structuredClone(current);
      },
    };
    const session = operationAdminSession(scope, id, owner, channel);
    await session.read();
    const first = operationAdminSeed(context);
    first.name = 'First';
    const second = { ...first, name: 'Second' };
    const a = session.save(first),
      b = session.save(second);
    first.name = 'Mutated after calling save';
    await vi.waitFor(() =>
      expect(sent.filter((q) => q.action === 'save')).toHaveLength(1),
    );
    release();
    await Promise.all([a, b]);
    expect(
      sent
        .filter((q) => q.action === 'save')
        .map((q) => (q.values as { name: string }).name),
    ).toEqual(['First', 'Second']);
    expect(session.view!.original!.values.name).toBe('Second');
  });
  it('holds all further mutations after an uncertain save response until the saved native original is explicitly reopened', async () => {
    let current = draft(),
      fail = true;
    const exchange = vi.fn(async (q: Record<string, unknown>) => {
      if (q.action === 'read') return structuredClone(current);
      if (fail) {
        current = { ...draft(), token: 'c'.repeat(64) };
        current.original!.values = q.values as never;
        throw Error('Reply lost');
      }
      return structuredClone(current);
    });
    const session = operationAdminSession(scope, id, owner, {
      exchange,
      assertCurrent: () => {},
      confirmCurrent: async () => {},
    });
    await session.read();
    const raw = {
      ...operationAdminSeed(context),
      name: 'Durable before reply',
    };
    await expect(session.save(raw)).rejects.toThrow('Reply lost');
    const count = exchange.mock.calls.length;
    await expect(
      session.save({ ...raw, name: 'Do not replace' }),
    ).rejects.toThrow('Reopen');
    expect(exchange).toHaveBeenCalledTimes(count);
    fail = false;
    expect((await session.read()).original!.values).toEqual(raw);
  });
  it('does not queue invalid raw text and never uses a changed bridge owner after a reply', async () => {
    const channel = {
      exchange: vi.fn(async () => draft()),
      assertCurrent: vi.fn(),
      confirmCurrent: async () => {},
    };
    const session = operationAdminSession(scope, id, owner, channel);
    await session.read();
    await expect(session.submit()).rejects.toThrow();
    expect(channel.exchange).toHaveBeenCalledTimes(1);
    channel.assertCurrent.mockImplementation(() => {
      throw Error('Account changed');
    });
    await expect(session.read()).rejects.toThrow('Account changed');
  });
});
