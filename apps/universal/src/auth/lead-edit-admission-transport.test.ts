import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  UniversalLeadEditAdmission,
  UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import {
  leadReadFixture,
  leadReadFixtureIds as ids,
} from '../../../../tests/fixtures/universal-lead-snapshot';
import type { WorkspaceAuthority } from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import {
  LeadEditAdmissionTransport,
  type ScopedLeadEditAdmission,
} from './lead-edit-admission-transport';
import type { LeadReadAdmission } from './lead-snapshot-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const scope = { userId: ids.user, organizationId: ids.organization };
const observedAt = '2026-12-25T12:00:00.000Z';
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://fixture.supabase.co',
    projectRef: 'fixture',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function response(
  requestId: string,
  purpose: UniversalLeadEditAdmissionPurpose = 'command',
  leadId: string = ids.record,
): UniversalLeadEditAdmission {
  const read = leadReadFixture().authority;
  return {
    version: 1,
    scope,
    requestId,
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-edit-admission-v1',
      scope,
      fingerprint: 'd'.repeat(64),
      observedAt,
      expiresAt: '2026-12-25T12:05:00.000Z',
      readAuthority: {
        ...read,
        issuer: 'business-os/universal-lead-read-v2',
        context: {
          ...read.context,
          grants: [
            ...read.context.grants,
            { permission: 'lead.manage', scope: { kind: 'organization' } },
          ],
        },
        epochs: { authorization: 'b'.repeat(64), staging: ids.membership },
      },
      editEnrollment: {
        generation: ids.other,
        reviewedUntil: '2026-12-25T13:00:00.000Z',
      },
      target: {
        leadId,
        branchId: null,
        currentVersion: 7,
        lifecycle: 'open',
      },
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_edit',
          scope: { kind: 'record', id: leadId, branchId: null },
          ...(purpose === 'command'
            ? {
                actions: ['draft:read', 'draft:write', 'command:create'],
                baseVersion: 7,
                fields: ['name', 'phone', 'location', 'notes'],
              }
            : { actions: ['receipt:read'] }),
        },
      ],
    },
    baseline:
      purpose === 'command'
        ? {
            leadId,
            baseVersion: 7,
            fields: {
              name: '  Raw lead  ',
              phone: '+919999999999',
              location: 'Keep  ',
              notes: 'Raw 🧱\n  ',
            },
          }
        : null,
  } as UniversalLeadEditAdmission;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
  vi.useRealTimers();
});
function fixture(config = configuration) {
  const epoch = new SessionEpoch();
  epoch.set(scope.userId, scope.organizationId);
  let clock = 1000,
    foreground = true,
    active = true,
    sequence = 0;
  const listeners = new Set<() => void>();
  const parentListeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const authority: WorkspaceAuthority = {
    scope,
    fingerprint: 'a'.repeat(64),
    issuedAt: Date.parse(observedAt),
    expiresAt: Date.parse('2026-12-25T12:15:00.000Z'),
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read', 'projection:replace', 'projection:delta'],
      },
    ],
  };
  const parent: LeadReadAdmission = {
    options: {
      scope,
      access: {
        kind: 'verified',
        fingerprint: authority.fingerprint,
        getAuthority: () => (active ? authority : null),
      },
    },
    recordCount: 1,
    observedAt,
    expiresAt: '2026-12-25T12:15:00.000Z',
    assertCurrent() {
      if (!active) throw Error('Parent retired');
    },
    async install() {},
    subscribeRetirement(listener) {
      if (!active) listener();
      else parentListeners.add(listener);
      return () => {
        parentListeners.delete(listener);
      };
    },
    close() {
      active = false;
      for (const listener of [...parentListeners]) listener();
      parentListeners.clear();
    },
  };
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const request = vi.fn<UniversalFetch>(async (url) => {
    const q = new URL(url).searchParams;
    return Response.json(
      response(
        q.get('requestId')!,
        q.get('purpose') as UniversalLeadEditAdmissionPurpose,
        q.get('leadId')!,
      ),
    );
  });
  const requestId = () =>
    `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`;
  const create = (id = requestId) =>
    new LeadEditAdmissionTransport(
      config,
      { scope: epoch, getAccessToken },
      parent,
      {
        lifecycle,
        request,
        requestId: id,
        monotonic: () => clock,
      },
    );
  const transport = create();
  cleanups.push(() => parent.close());
  return {
    parent,
    authority,
    epoch,
    getAccessToken,
    request,
    create,
    transport,
    setClock(value: number) {
      clock = value;
    },
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
  };
}

describe('fresh record edit admission bound to the live read owner', () => {
  it('binds later storage composition to the exact live parent object', async () => {
    const f = fixture();
    const edit = await f.transport.load(ids.record, 'command');
    expect(() => edit.assertParent(f.parent)).not.toThrow();
    expect(() => edit.assertParent({ ...f.parent })).toThrow();
    const other = fixture();
    expect(() => edit.assertParent(other.parent)).toThrow();
    f.parent.close();
    expect(() => edit.assertParent(f.parent)).toThrow();
  });

  it('uses a fixed cookie-free GET, preserves exact baseline and grants no parent write capability', async () => {
    const f = fixture();
    const value = await f.transport.load(ids.record, 'command');
    const [url, init] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/leads/edit/admission');
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      organizationId: ids.organization,
      requestId: '99999999-9999-4999-8999-000000000001',
      leadId: ids.record,
      purpose: 'command',
    });
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(init.body).toBeUndefined();
    expect(value.proof().baseline).toEqual(
      response('99999999-9999-4999-8999-000000000001').baseline,
    );
    expect(Object.isFrozen(value.proof().authority.capabilities[0])).toBe(true);
    expect(Object.isFrozen(value.proof().baseline)).toBe(true);
    expect(f.authority.capabilities[0]!.actions).toEqual([
      'record:read',
      'projection:replace',
      'projection:delta',
    ]);
  });
  it('keeps receipt recovery separate and supplies neither a baseline nor draft/command rights', async () => {
    const f = fixture();
    const proof = (
      await f.transport.load(ids.record, 'receipt-recovery')
    ).proof();
    expect(proof.baseline).toBeNull();
    expect(proof.authority.capabilities[0].actions).toEqual(['receipt:read']);
  });
  it.each([
    'read-fingerprint',
    'scope',
    'request',
    'purpose',
    'old-observation',
  ])('rejects a response with mismatched %s', async (kind) => {
    const f = fixture();
    f.request.mockImplementationOnce(async (url) => {
      const data = response(new URL(url).searchParams.get('requestId')!);
      if (kind === 'read-fingerprint')
        data.authority.readAuthority.fingerprint = 'c'.repeat(64);
      if (kind === 'scope')
        data.scope = { ...scope, organizationId: ids.other };
      if (kind === 'request') data.requestId = ids.other;
      if (kind === 'purpose')
        return Response.json(response(data.requestId, 'receipt-recovery'));
      if (kind === 'old-observation') {
        data.authority.observedAt = data.authority.readAuthority.observedAt =
          '2026-12-25T11:59:59.999Z';
        data.authority.expiresAt = '2026-12-25T12:04:59.999Z';
      }
      return Response.json(data);
    });
    await expect(f.transport.load(ids.record, 'command')).rejects.toThrow();
  });
  it('orders renewals across separate transport instances without allowing a late denial to retire newer proof', async () => {
    const f = fixture();
    const delayed = deferred<Response>();
    f.request.mockReturnValueOnce(delayed.promise);
    const old = f.transport.load(ids.record, 'command');
    const oldRejected = expect(old).rejects.toThrow();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
    const current = await f.create().load(ids.record, 'command');
    delayed.resolve(new Response('', { status: 403 }));
    await oldRejected;
    expect(() => current.assertCurrent()).not.toThrow();
  });
  it('a fresh target denial retires both command and receipt-read proof for that lead', async () => {
    const f = fixture();
    const command = await f.transport.load(ids.record, 'command');
    const recovery = await f.create().load(ids.record, 'receipt-recovery');
    f.request.mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(f.create().load(ids.record, 'command')).rejects.toThrow();
    expect(() => command.proof()).toThrow();
    expect(() => recovery.proof()).toThrow();
    expect(() => f.parent.assertCurrent()).not.toThrow();
  });
  it('a successful renewal retires the previous grant including the same enrollment generation', async () => {
    const f = fixture();
    const first = await f.transport.load(ids.record, 'command');
    const second = await f.create().load(ids.record, 'command');
    expect(() => first.assertCurrent()).toThrow();
    expect(() => second.assertCurrent()).not.toThrow();
  });
  it('a changed-admission conflict retires the captured parent and its previous edit authority', async () => {
    const f = fixture();
    const command = await f.transport.load(ids.record, 'command');
    f.request.mockResolvedValueOnce(
      Response.json({ error: 'ADMISSION_CHANGED' }, { status: 409 }),
    );
    await expect(f.create().load(ids.record, 'command')).rejects.toThrow();
    expect(() => command.proof()).toThrow();
    expect(() => f.parent.assertCurrent()).toThrow();
  });
  it('an unsupported command baseline retires the old edit while preserving separate receipt lookup', async () => {
    const f = fixture();
    const command = await f.transport.load(ids.record, 'command');
    const recovery = await f.create().load(ids.record, 'receipt-recovery');
    f.request.mockResolvedValueOnce(
      Response.json({ error: 'ADMISSION_UNSUPPORTED' }, { status: 422 }),
    );
    await expect(f.create().load(ids.record, 'command')).rejects.toThrow();
    expect(() => command.proof()).toThrow();
    expect(recovery.proof().purpose).toBe('receipt-recovery');
    expect(() => f.parent.assertCurrent()).not.toThrow();
  });
  it('a fresh recovery observation of a new enrollment retires commands across all leads', async () => {
    const f = fixture();
    const first = await f.transport.load(ids.record, 'command');
    const other = await f.create().load(ids.other, 'command');
    f.request.mockImplementationOnce(async (url) => {
      const data = response(
        new URL(url).searchParams.get('requestId')!,
        'receipt-recovery',
      );
      data.authority.editEnrollment.generation = ids.request;
      return Response.json(data);
    });
    const recovery = await f.create().load(ids.record, 'receipt-recovery');
    expect(() => first.proof()).toThrow();
    expect(() => other.proof()).toThrow();
    expect(recovery.proof().authority.capabilities[0].actions).toEqual([
      'receipt:read',
    ]);
  });
  it('a recovery observation of a newer target version retires the prior command baseline', async () => {
    const f = fixture();
    const command = await f.transport.load(ids.record, 'command');
    f.request.mockImplementationOnce(async (url) => {
      const data = response(
        new URL(url).searchParams.get('requestId')!,
        'receipt-recovery',
      );
      data.authority.target.currentVersion = 8;
      return Response.json(data);
    });
    const recovery = await f.create().load(ids.record, 'receipt-recovery');
    expect(() => command.proof()).toThrow();
    expect(recovery.proof().baseline).toBeNull();
  });
  it('a valid changed read fingerprint retires the captured parent and every dependent edit grant', async () => {
    const f = fixture();
    const command = await f.transport.load(ids.record, 'command');
    f.request.mockImplementationOnce(async (url) => {
      const data = response(
        new URL(url).searchParams.get('requestId')!,
        'receipt-recovery',
      );
      data.authority.readAuthority.fingerprint = 'c'.repeat(64);
      return Response.json(data);
    });
    await expect(
      f.create().load(ids.record, 'receipt-recovery'),
    ).rejects.toThrow();
    expect(() => f.parent.assertCurrent()).toThrow();
    expect(() => command.proof()).toThrow();
  });
  it('a superseded response for another purpose cannot revert enrollment or retire the newer owner', async () => {
    const f = fixture();
    const delayed = deferred<Response>();
    f.request.mockReturnValueOnce(delayed.promise);
    const old = f.transport.load(ids.record, 'receipt-recovery');
    const rejected = expect(old).rejects.toThrow();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
    f.request.mockImplementationOnce(async (url) => {
      const data = response(new URL(url).searchParams.get('requestId')!);
      data.authority.editEnrollment.generation = ids.request;
      return Response.json(data);
    });
    const current = await f.create().load(ids.record, 'command');
    const stale = response(
      '99999999-9999-4999-8999-000000000001',
      'receipt-recovery',
    );
    stale.authority.readAuthority.fingerprint = 'c'.repeat(64);
    delayed.resolve(Response.json(stale));
    await rejected;
    expect(current.proof().authority.editEnrollment.generation).toBe(
      ids.request,
    );
    expect(() => f.parent.assertCurrent()).not.toThrow();
  });
  it('reentrant retirement cannot restore a superseded candidate', async () => {
    const f = fixture();
    const first = await f.transport.load(ids.record, 'command');
    let newest!: Promise<ScopedLeadEditAdmission>;
    first.subscribeRetirement(() => {
      newest = f.create().load(ids.record, 'command');
    });
    await expect(f.transport.load(ids.record, 'command')).rejects.toThrow();
    const final = await newest;
    expect(() => final.assertCurrent()).not.toThrow();
  });
  it('parent retirement immediately removes accepted edit proof and rejects a pending observation', async () => {
    const f = fixture();
    const accepted = await f.transport.load(ids.record, 'command');
    const delay = deferred<Response>();
    f.request.mockReturnValueOnce(delay.promise);
    const pending = f.create().load(ids.record, 'receipt-recovery');
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    f.parent.close();
    delay.resolve(
      Response.json(
        response('99999999-9999-4999-8999-000000000002', 'receipt-recovery'),
      ),
    );
    await rejected;
    expect(() => accepted.proof()).toThrow();
  });
  it('does not dispatch after account ABA while waiting for a token', async () => {
    const f = fixture();
    f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
    const pending = f.transport.load(ids.record, 'command');
    const rejected = expect(pending).rejects.toThrow();
    f.epoch.set(scope.userId, ids.other);
    f.epoch.set(scope.userId, scope.organizationId);
    await rejected;
    expect(f.request).not.toHaveBeenCalled();
  });
  it('background/resume permanently retires accepted proof and cannot restart it', async () => {
    const f = fixture();
    const grant = await f.transport.load(ids.record, 'command');
    const retired = vi.fn();
    grant.subscribeRetirement(retired);
    f.transition(false);
    f.transition(true);
    expect(() => grant.proof()).toThrow();
    expect(retired).toHaveBeenCalledOnce();
  });
  it.each(['token', 'response', 'body'])(
    'settles an unresponsive %s adapter after the actual deadline',
    async (phase) => {
      vi.useFakeTimers();
      const f = fixture();
      if (phase === 'token')
        f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
      if (phase === 'response')
        f.request.mockReturnValueOnce(new Promise(() => {}));
      if (phase === 'body')
        f.request.mockResolvedValueOnce(
          new Response(new ReadableStream(), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      const pending = f.transport.load(ids.record, 'command');
      const rejected = expect(pending).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(20001);
      await rejected;
    },
  );
  it('counts token/network delay against the original server expiry and never renews a saved observation', async () => {
    const f = fixture();
    f.request.mockImplementationOnce(async (url) => {
      f.setClock(301001);
      return Response.json(
        response(new URL(url).searchParams.get('requestId')!),
      );
    });
    await expect(f.transport.load(ids.record, 'command')).rejects.toThrow();
  });
  it('clock rollback permanently retires a grant even if the clock later catches up', async () => {
    const f = fixture();
    const grant = await f.transport.load(ids.record, 'command');
    f.setClock(999);
    expect(() => grant.assertCurrent()).toThrow();
    f.setClock(1100);
    expect(() => grant.proof()).toThrow();
  });
  it('rejects request-ID reuse across adapters before a new token request', async () => {
    const f = fixture();
    await f.create(() => ids.request).load(ids.record, 'command');
    await expect(
      f.create(() => ids.request).load(ids.record, 'command'),
    ).rejects.toThrow();
    expect(f.getAccessToken).toHaveBeenCalledOnce();
  });
  it('cannot load without configured staging, foreground state or an active parent', async () => {
    const disabled = fixture({ enabled: false, reason: 'missing' });
    await expect(
      disabled.transport.load(ids.record, 'command'),
    ).rejects.toThrow();
    expect(disabled.getAccessToken).not.toHaveBeenCalled();
    const hidden = fixture();
    hidden.transition(false);
    await expect(
      hidden.transport.load(ids.record, 'command'),
    ).rejects.toThrow();
    expect(hidden.request).not.toHaveBeenCalled();
    const closed = fixture();
    closed.parent.close();
    await expect(
      closed.transport.load(ids.record, 'command'),
    ).rejects.toThrow();
    expect(closed.request).not.toHaveBeenCalled();
  });
});
