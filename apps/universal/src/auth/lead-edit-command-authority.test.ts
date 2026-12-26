import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  UniversalLeadEditAdmission,
  UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import { parseUniversalLeadEditBody } from '@business-os/core/universal-lead-edit';
import {
  cancelUndispatched,
  claim,
  confirm,
  holdUnknown,
  newEntry,
  type Command,
  type Entry,
  type Scope,
} from '../data/outbox';
import type { Cursor, VerifiedSnapshot } from '../data/record-store';
import { openWorkspaceCommandStore } from '../data/workspace-command-registry';
import {
  WorkspaceCommandAccessError,
  type WorkspaceLeadCommandEnvelope as WorkspaceCommandEnvelope,
  type WorkspaceLeadCommandOrigin as WorkspaceCommandOrigin,
} from '../data/workspace-command-types';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import {
  LeadEditAdmissionTransport,
  type ScopedLeadEditAdmission,
} from './lead-edit-admission-transport';
import { LeadEditCommandAuthority } from './lead-edit-command-authority';
import {
  bootstrapFixture,
  configuration,
  ids,
} from './lead-read-v2-fixture.test-support';
import {
  LeadReadV2Transport,
  type LeadReadV2Admission,
} from './lead-read-v2-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const scope: Scope = { userId: ids.user, organizationId: ids.organization };
const secondLead = '77777777-7777-4777-8777-777777777777';
const submission = '88888888-8888-4888-8888-888888888888';
const rawFields = {
  name: '  Raw lead  ',
  phone: '+919999999999',
  location: 'Keep  ',
  notes: 'Raw 🧱\n  ',
};
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

function readResponse() {
  const value = bootstrapFixture();
  value.authority.context.grants.push({
    permission: 'lead.manage',
    scope: { kind: 'organization' },
  });
  return value;
}
type ServerTarget = {
  generation: string;
  branchId: string | null;
  version: number;
  commandFingerprint: string;
  recoveryFingerprint: string;
};
function editResponse(
  requestId: string,
  purpose: UniversalLeadEditAdmissionPurpose,
  leadId: string,
  target: ServerTarget,
): UniversalLeadEditAdmission {
  const read = readResponse().authority;
  return {
    version: 1,
    scope: { ...scope },
    requestId,
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-edit-admission-v1',
      scope: { ...scope },
      fingerprint:
        purpose === 'command'
          ? target.commandFingerprint
          : target.recoveryFingerprint,
      observedAt: read.observedAt,
      expiresAt: '2026-12-25T12:05:00.000Z',
      readAuthority: read,
      editEnrollment: {
        generation: target.generation,
        reviewedUntil: '2026-12-25T13:00:00.000Z',
      },
      target: {
        leadId,
        branchId: target.branchId,
        currentVersion: target.version,
        lifecycle: 'open',
      },
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_edit',
          scope: { kind: 'record', id: leadId, branchId: target.branchId },
          ...(purpose === 'command'
            ? {
                actions: ['draft:read', 'draft:write', 'command:create'],
                baseVersion: target.version,
                fields: ['name', 'phone', 'location', 'notes'],
              }
            : { actions: ['receipt:read'] }),
        },
      ],
    },
    baseline:
      purpose === 'command'
        ? { leadId, baseVersion: target.version, fields: { ...rawFields } }
        : null,
  } as UniversalLeadEditAdmission;
}
function fakeStore(parent: LeadReadV2Admission) {
  let active = true;
  let cursor: Cursor | null = null;
  const listeners = new Set<() => void>();
  const authority = () =>
    parent.options.access.kind === 'verified'
      ? parent.options.access.getAuthority()
      : null;
  const value = {
    mode: 'verified',
    scope: parent.options.scope,
    isActive: () => active && authority() !== null,
    can: (action: string) =>
      authority()?.capabilities.some((capability) =>
        capability.actions.includes(action as never),
      ) ?? false,
    cursor: vi.fn(async () => cursor),
    replaceSnapshot: vi.fn(
      async (batch: VerifiedSnapshot, guard?: () => void) => {
        guard?.();
        cursor = { ...batch.next };
      },
    ),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    revoke: vi.fn(async () => {
      active = false;
      cursor = null;
      for (const listener of [...listeners]) listener();
    }),
  };
  return value as unknown as ScopedWorkspaceStore & typeof value;
}
async function fixture(
  install = true,
  open?: (parent: LeadReadV2Admission) => Promise<ScopedWorkspaceStore>,
) {
  const epoch = new SessionEpoch();
  epoch.set(scope.userId, scope.organizationId);
  let clock = 1000;
  let foreground = true;
  let sequence = 0;
  const listeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const target: ServerTarget = {
    generation: ids.other,
    branchId: null,
    version: 7,
    commandFingerprint: 'd'.repeat(64),
    recoveryFingerprint: 'e'.repeat(64),
  };
  const request = vi.fn<UniversalFetch>(async (url) => {
    const location = new URL(url);
    const query = location.searchParams;
    if (location.pathname.endsWith('/v2/snapshot')) {
      const value = readResponse();
      value.requestId = query.get('requestId')!;
      return Response.json(value);
    }
    if (location.pathname.endsWith('/edit/admission'))
      return Response.json(
        editResponse(
          query.get('requestId')!,
          query.get('purpose') as UniversalLeadEditAdmissionPurpose,
          query.get('leadId')!,
          target,
        ),
      );
    throw new Error('Unexpected policy fixture request');
  });
  const dependencies = {
    request,
    requestId: () =>
      `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`,
    lifecycle,
    monotonic: () => clock,
  };
  const tokens = {
    scope: epoch,
    getAccessToken: vi.fn(async () => 'fixture.access.token'),
  };
  const parent = await new LeadReadV2Transport(
    configuration,
    tokens,
    dependencies,
  ).load();
  cleanups.push(() => parent.close());
  const store = open ? await open(parent) : fakeStore(parent);
  if (install) await parent.install(store);
  const editTransport = new LeadEditAdmissionTransport(
    configuration,
    tokens,
    parent,
    dependencies,
  );
  const createPolicy = () => {
    const policy = new LeadEditCommandAuthority(store, parent);
    cleanups.push(() => policy.close());
    return policy;
  };
  return {
    parent,
    store,
    epoch,
    target,
    request,
    editTransport,
    createPolicy,
    load: (
      purpose: UniversalLeadEditAdmissionPurpose = 'command',
      leadId: string = ids.record,
    ) => editTransport.load(leadId, purpose),
    setClock(value: number) {
      clock = value;
    },
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
  };
}
function command(leadId: string = ids.record, baseVersion = 7): Command {
  return {
    scope: { ...scope },
    id: submission,
    operation: 'lead_edit',
    // Lexically distinct valid JSON is intentional: exact original bytes survive.
    body:
      ' { "fields" : ' +
      JSON.stringify(rawFields) +
      `, "baseVersion": ${baseVersion}, "leadId": "${leadId}" }\n`,
  };
}
function envelope(
  policy: LeadEditCommandAuthority,
  original = command(),
): WorkspaceCommandEnvelope {
  return {
    version: 1,
    entry: newEntry(original),
    origin: { ...policy.admit(original).origin },
  };
}
function receipt(entry: Entry) {
  const body = parseUniversalLeadEditBody(entry.body);
  return JSON.stringify({
    operation: 'lead_edit',
    submissionId: entry.id,
    leadId: body.leadId,
    baseVersion: body.baseVersion,
    committedVersion: body.baseVersion + 1,
  });
}
function confirmed(entry: Entry) {
  return confirm(entry, { ...entry, receipt: receipt(entry) });
}
function withEntry(
  original: WorkspaceCommandEnvelope,
  entry: Entry,
): WorkspaceCommandEnvelope {
  return { ...original, entry };
}
function linked(original: WorkspaceCommandEnvelope): WorkspaceCommandEnvelope {
  return { ...original, version: 2, submittedDraft: { revision: 3 } };
}
async function ready() {
  const f = await fixture();
  const policy = f.createPolicy();
  const input = await f.load();
  const grant = policy.admitGrant(input);
  return { ...f, policy, input, grant, original: envelope(policy) };
}

describe('exact submitted-draft completion and fresh-baseline authority', () => {
  it('pins optional completion to the exact command handle and immutable draft link', async () => {
    const f = await ready();
    const before = linked(
      withEntry(f.original, claim(f.original.entry, scope, 0)),
    );
    const next = confirmed(before.entry);
    const guard = f.policy.captureDraftCompletion(before, next)!;
    expect(guard).not.toBeNull();
    expect(() => guard()).not.toThrow();
    (before as { submittedDraft: { revision: number } }).submittedDraft
      .revision++;
    expect(() => guard()).toThrow(WorkspaceCommandAccessError);
    (before as { submittedDraft: { revision: number } }).submittedDraft
      .revision--;
    expect(() => guard()).toThrow(WorkspaceCommandAccessError);
  });

  it.each(['legacy', 'unlinked'] as const)(
    'never completes %s envelopes',
    async (kind) => {
      const f = await ready();
      const sent = withEntry(f.original, claim(f.original.entry, scope, 0));
      const before: WorkspaceCommandEnvelope =
        kind === 'legacy'
          ? sent
          : { ...sent, version: 2, submittedDraft: null };
      const next = confirmed(before.entry);
      expect(f.policy.captureDraftCompletion(before, next)).toBeNull();
      expect(() =>
        f.policy.captureDraftHandoff(withEntry(before, next)),
      ).toThrow(WorkspaceCommandAccessError);
    },
  );

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1])(
    'rejects a malformed submitted draft revision %s before completion',
    async (revision) => {
      const f = await ready();
      const before = {
        ...withEntry(f.original, claim(f.original.entry, scope, 0)),
        version: 2,
        submittedDraft: { revision },
      } as WorkspaceCommandEnvelope;
      expect(() =>
        f.policy.captureDraftCompletion(before, confirmed(before.entry)),
      ).toThrow(WorkspaceCommandAccessError);
    },
  );

  it('permits same-incarnation receipt recovery to complete only its exact linked original', async () => {
    const f = await ready();
    const before = linked(
      withEntry(f.original, holdUnknown(claim(f.original.entry, scope, 0))),
    );
    f.target.version = 8;
    f.policy.admitGrant(await f.load('receipt-recovery'));
    const next = confirmed(before.entry);
    const guard = f.policy.captureDraftCompletion(before, next)!;
    expect(guard).not.toBeNull();
    expect(() => guard()).not.toThrow();
    f.target.generation = ids.request;
    f.policy.admitGrant(await f.load('receipt-recovery'));
    expect(() => guard()).toThrow(WorkspaceCommandAccessError);
    // Historical confirmation remains permitted; local draft erasure does not.
    expect(() => f.policy.capture('confirm', before, next)).not.toThrow();
    expect(f.policy.captureDraftCompletion(before, next)).toBeNull();
  });

  it.each(['branch', 'generation', 'later-version'] as const)(
    'keeps historical confirmation separate from optional completion after %s changes',
    async (change) => {
      const f = await ready();
      const before = linked(
        withEntry(f.original, claim(f.original.entry, scope, 0)),
      );
      f.target.version = 8;
      if (change === 'branch') f.target.branchId = ids.other;
      if (change === 'generation') f.target.generation = ids.request;
      if (change === 'later-version') f.target.version = 9;
      f.policy.admitGrant(await f.load('receipt-recovery'));
      const next = confirmed(before.entry);
      expect(() => f.policy.capture('confirm', before, next)).not.toThrow();
      expect(f.policy.captureDraftCompletion(before, next)).toBeNull();
    },
  );

  it('supplies only the fresh command baseline and pins its handoff against renewal', async () => {
    const f = await ready();
    const retained = linked(
      withEntry(f.original, confirmed(claim(f.original.entry, scope, 0))),
    );
    const body = retained.entry.body;
    f.target.version = 8;
    f.target.commandFingerprint = 'f'.repeat(64);
    const fresh = await f.load();
    f.policy.admitGrant(fresh);
    const handoff = f.policy.captureDraftHandoff(retained);
    expect(handoff.origin).toMatchObject({
      baseVersion: 8,
      editFingerprint: 'f'.repeat(64),
    });
    expect(handoff.fields).toEqual(rawFields);
    expect(Object.isFrozen(handoff.fields)).toBe(true);
    expect(retained.entry.body).toBe(body);
    expect(() => handoff.assertCurrent()).not.toThrow();
    f.policy.admitGrant(await f.load());
    expect(() => handoff.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() =>
      f.policy.captureDraftHandoff(retained).assertCurrent(),
    ).not.toThrow();
  });

  it.each([
    'old-command',
    'receipt-only',
    'wrong-base',
    'branch',
    'generation',
    'read-fingerprint',
  ] as const)('denies a fresh-draft handoff under %s', async (change) => {
    const f = await ready();
    const retained = linked(
      withEntry(f.original, confirmed(claim(f.original.entry, scope, 0))),
    );
    if (change !== 'old-command') {
      f.target.version = change === 'wrong-base' ? 9 : 8;
      if (change === 'branch') f.target.branchId = ids.other;
      if (change === 'generation') f.target.generation = ids.request;
      if (change === 'read-fingerprint')
        (retained.origin as { readFingerprint: string }).readFingerprint =
          'a'.repeat(64);
      f.policy.admitGrant(
        await f.load(
          change === 'receipt-only' ? 'receipt-recovery' : 'command',
        ),
      );
    }
    expect(() => f.policy.captureDraftHandoff(retained)).toThrow(
      WorkspaceCommandAccessError,
    );
  });

  it('retires captured fresh handoff at backgrounding without reviving it on foreground', async () => {
    const f = await ready();
    const retained = linked(
      withEntry(f.original, confirmed(claim(f.original.entry, scope, 0))),
    );
    f.target.version = 8;
    f.policy.admitGrant(await f.load());
    const handoff = f.policy.captureDraftHandoff(retained);
    f.transition(false);
    f.transition(true);
    expect(() => handoff.assertCurrent()).toThrow(WorkspaceCommandAccessError);
  });
});

describe('installed read parent and independent live command registrations', () => {
  it('requires the exact installed V2 store and grants no operation from parent lifetime alone', async () => {
    const f = await fixture(false);
    expect(() => f.createPolicy()).toThrow(WorkspaceCommandAccessError);
    await f.parent.install(f.store);
    expect(
      () => new LeadEditCommandAuthority(fakeStore(f.parent), f.parent),
    ).toThrow(WorkspaceCommandAccessError);
    const policy = f.createPolicy();
    expect(() => policy.assertCurrent()).not.toThrow();
    expect(() => policy.admit(command())).toThrow(WorkspaceCommandAccessError);
  });
  it('captures immutable exact origin without rewriting the raw body or making a request', async () => {
    const f = await ready();
    const original = command();
    const requests = f.request.mock.calls.length;
    const admitted = f.policy.admit(original);
    expect(admitted.origin).toEqual({
      kind: 'lead-edit-v1',
      readFingerprint: 'b'.repeat(64),
      editFingerprint: 'd'.repeat(64),
      enrollmentGeneration: ids.other,
      leadId: ids.record,
      branchId: null,
      baseVersion: 7,
    });
    expect(Object.isFrozen(admitted)).toBe(true);
    expect(Object.isFrozen(admitted.origin)).toBe(true);
    expect(() => admitted.assertCurrent()).not.toThrow();
    expect(original.body).toBe(command().body);
    expect(f.request).toHaveBeenCalledTimes(requests);
    expect(
      f.parent.options.access.kind === 'verified' &&
        f.parent.options.access.getAuthority()?.capabilities[0]?.actions,
    ).toEqual(['record:read', 'projection:replace', 'projection:delta']);
  });
  it('keeps lead and purpose registrations independent without closing a shared input', async () => {
    const f = await ready();
    const recoveryInput = await f.load('receipt-recovery');
    const recovery = f.policy.admitGrant(recoveryInput);
    const other = f.policy.admitGrant(await f.load('command', secondLead));
    expect(f.policy.admitGrant(f.input)).toBe(f.grant);
    f.grant.close();
    expect(() => f.grant.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() => f.policy.admitGrant(f.input)).toThrow(
      WorkspaceCommandAccessError,
    );
    expect(() => f.input.assertCurrent()).not.toThrow();
    expect(() => recovery.assertCurrent()).not.toThrow();
    expect(() => other.assertCurrent()).not.toThrow();
    expect(() => f.policy.admit(command(secondLead))).not.toThrow();
    expect(() => f.policy.admit(command())).toThrow(
      WorkspaceCommandAccessError,
    );
    f.policy.close();
    expect(() => recovery.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() => recoveryInput.assertCurrent()).not.toThrow();
    expect(() => f.policy.assertCurrent()).toThrow(WorkspaceCommandAccessError);
  });
  it('does not let renewal rescue a guard captured under a retired command handle', async () => {
    const f = await ready();
    const admitted = f.policy.admit(command());
    const captured = f.policy.capture('dispatch', f.original);
    const replacement = f.policy.admitGrant(await f.load());
    expect(() => replacement.assertCurrent()).not.toThrow();
    expect(() => admitted.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() => captured()).toThrow(WorkspaceCommandAccessError);
    expect(() => f.policy.capture('dispatch', f.original)()).not.toThrow();
    expect(() => captured()).toThrow(WorkspaceCommandAccessError);
  });
  it.each(['account', 'background-resume', 'store-close', 'parent-close'])(
    'permanently retires captures and registrations after %s',
    async (reason) => {
      const f = await ready();
      const captured = f.policy.capture('dispatch', f.original);
      if (reason === 'account') {
        f.epoch.set(ids.other, ids.organization);
        f.epoch.set(ids.user, ids.organization);
      } else if (reason === 'background-resume') {
        f.transition(false);
        f.transition(true);
      } else if (reason === 'store-close') await f.store.revoke();
      else f.parent.close();
      expect(() => captured()).toThrow(WorkspaceCommandAccessError);
      expect(() => f.grant.assertCurrent()).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => f.policy.assertCurrent()).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => f.policy.admitGrant(f.input)).toThrow(
        WorkspaceCommandAccessError,
      );
    },
  );
  it('expires an edit registration without pretending the read parent also expired', async () => {
    const f = await ready();
    const captured = f.policy.capture('dispatch', f.original);
    f.setClock(301000);
    expect(() => captured()).toThrow(WorkspaceCommandAccessError);
    expect(() => f.grant.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() => f.policy.assertCurrent()).not.toThrow();
  });
  it('rejects a handle from a different parent and does not accept saved proof as a runtime handle', async () => {
    const f = await ready();
    const other = await fixture();
    const foreign = await other.load();
    expect(() => f.policy.admitGrant(foreign)).toThrow(
      WorkspaceCommandAccessError,
    );
    expect(() =>
      f.policy.admitGrant(
        f.input.proof() as unknown as ScopedLeadEditAdmission,
      ),
    ).toThrow(WorkspaceCommandAccessError);
    expect(() => f.grant.assertCurrent()).not.toThrow();
  });
  it.each(['immediate-retirement', 'throwing-subscription'])(
    'removes a partially attached registration after %s',
    async (reason) => {
      const f = await fixture();
      const policy = f.createPolicy();
      const real = await f.load();
      const stop = vi.fn();
      const incomplete: ScopedLeadEditAdmission = {
        ...real,
        subscribeRetirement(listener) {
          if (reason === 'throwing-subscription')
            throw new Error('Subscription failed');
          listener();
          return stop;
        },
      };
      expect(() => policy.admitGrant(incomplete)).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => policy.admit(command())).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => policy.admitGrant(incomplete)).toThrow(
        WorkspaceCommandAccessError,
      );
      if (reason === 'immediate-retirement')
        expect(stop).toHaveBeenCalledOnce();
      expect(() => policy.admitGrant(real)).not.toThrow();
    },
  );
});

describe('original capture, exact authority and receipt correlation', () => {
  it.each(['scope', 'operation', 'lead', 'base', 'oversize', 'extra-field'])(
    'rejects a command with invalid or unauthorized %s',
    async (reason) => {
      const f = await ready();
      const value = { ...command(), scope: { ...scope } };
      if (reason === 'scope') value.scope.organizationId = ids.other;
      if (reason === 'operation') value.operation = 'gate_add';
      if (reason === 'lead') value.body = command(secondLead).body;
      if (reason === 'base') value.body = command(ids.record, 8).body;
      if (reason === 'oversize') value.body += ' '.repeat(32769);
      if (reason === 'extra-field')
        value.body = JSON.stringify({
          ...parseUniversalLeadEditBody(value.body),
          status: 'won',
        });
      expect(() => f.policy.admit(value)).toThrow(WorkspaceCommandAccessError);
    },
  );
  it.each([
    'readFingerprint',
    'editFingerprint',
    'enrollmentGeneration',
    'branchId',
    'baseVersion',
    'leadId',
  ] as const)(
    'does not dispatch an original admitted with different %s',
    async (field) => {
      const f = await ready();
      const origin: WorkspaceCommandOrigin = {
        ...f.original.origin,
        ...(field === 'readFingerprint'
          ? { readFingerprint: 'f'.repeat(64) }
          : {}),
        ...(field === 'editFingerprint'
          ? { editFingerprint: 'f'.repeat(64) }
          : {}),
        ...(field === 'enrollmentGeneration'
          ? { enrollmentGeneration: ids.request }
          : {}),
        ...(field === 'branchId' ? { branchId: ids.other } : {}),
        ...(field === 'baseVersion' ? { baseVersion: 8 } : {}),
        ...(field === 'leadId' ? { leadId: secondLead } : {}),
      };
      const entry = newEntry(command(origin.leadId, origin.baseVersion));
      expect(() =>
        f.policy.capture('dispatch', { version: 1, entry, origin }),
      ).toThrow(WorkspaceCommandAccessError);
    },
  );
  it('never revives an admitted original after the caller changes and restores its text', async () => {
    const f = await ready();
    const value = { ...command() };
    const captured = f.policy.admit(value);
    const raw = value.body;
    value.body += ' ';
    expect(() => captured.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    value.body = raw;
    expect(() => captured.assertCurrent()).toThrow(WorkspaceCommandAccessError);
    expect(() => f.policy.admit(value)).not.toThrow();
  });
  it.each(['origin', 'next-original', 'next-state'])(
    'pins the exact transition across a queued storage wait despite %s mutation',
    async (reason) => {
      const f = await ready();
      const value = structuredClone(f.original);
      const next = { ...claim(value.entry, scope, 0) };
      const captured = f.policy.capture('dispatch', value, next);
      const origin = value.origin as { editFingerprint: string };
      if (reason === 'origin') origin.editFingerprint = 'f'.repeat(64);
      else if (reason === 'next-original') next.body += ' ';
      else next.state = 'unknown';
      expect(() => captured()).toThrow(WorkspaceCommandAccessError);
      origin.editFingerprint = f.original.origin.editFingerprint;
      next.body = value.entry.body;
      next.state = 'sending';
      expect(() => captured()).toThrow(WorkspaceCommandAccessError);
    },
  );
  it('allows only the exact legal dispatch, unknown, cancel and confirmed transitions', async () => {
    const f = await ready();
    const queued = f.original;
    const sending = claim(queued.entry, scope, 0);
    const unknown = holdUnknown(sending);
    const accepted = confirmed(sending);
    for (const [action, before, next] of [
      ['read', queued, undefined],
      ['dispatch', queued, undefined],
      ['dispatch', queued, sending],
      ['hold', withEntry(queued, sending), unknown],
      ['cancel', queued, cancelUndispatched(queued.entry)],
      ['confirm', withEntry(queued, sending), accepted],
      ['confirm', withEntry(queued, unknown), accepted],
      ['confirm', withEntry(queued, accepted), accepted],
    ] as const)
      expect(() => f.policy.capture(action, before, next)()).not.toThrow();
    expect(sending.body).toBe(command().body);
  });
  it.each(['hold', 'cancel', 'confirm'] as const)(
    'requires an explicit next entry for %s',
    async (action) => {
      const f = await ready();
      const before =
        action === 'cancel'
          ? f.original
          : withEntry(f.original, claim(f.original.entry, scope, 0));
      expect(() => f.policy.capture(action, before)).toThrow(
        WorkspaceCommandAccessError,
      );
    },
  );
  it.each([
    'attempt',
    'schedule',
    'original',
    'state',
    'submission',
    'lead',
    'base',
    'version',
    'extra-receipt',
    'oversize-receipt',
  ])('rejects a confirmation that changes %s', async (reason) => {
    const f = await ready();
    const sending = claim(f.original.entry, scope, 0);
    const next = { ...confirmed(sending) };
    if (reason === 'attempt') next.attempts++;
    if (reason === 'schedule') next.nextAttemptAt++;
    if (reason === 'original') next.body += ' ';
    if (reason === 'state') next.state = 'queued';
    const payload = JSON.parse(next.receipt!) as Record<string, unknown>;
    if (reason === 'submission') payload.submissionId = ids.request;
    if (reason === 'lead') payload.leadId = secondLead;
    if (reason === 'base') payload.baseVersion = 6;
    if (reason === 'version') payload.committedVersion = 9;
    if (reason === 'extra-receipt') payload.authority = true;
    next.receipt = JSON.stringify(payload);
    if (reason === 'oversize-receipt') next.receipt += ' '.repeat(131073);
    expect(() =>
      f.policy.capture('confirm', withEntry(f.original, sending), next),
    ).toThrow(WorkspaceCommandAccessError);
  });
  it('rejects transitions that infer noncommit or mutate a confirmed receipt', async () => {
    const f = await ready();
    const sending = claim(f.original.entry, scope, 0);
    const unknown = holdUnknown(sending);
    const accepted = confirmed(sending);
    for (const entry of [f.original.entry, sending, unknown, accepted])
      expect(() =>
        f.policy.capture(
          'retry',
          withEntry(f.original, entry),
          f.original.entry,
        ),
      ).toThrow(WorkspaceCommandAccessError);
    expect(() => f.policy.capture('confirm', f.original, accepted)).toThrow(
      WorkspaceCommandAccessError,
    );
    expect(() =>
      f.policy.capture('dispatch', withEntry(f.original, unknown), sending),
    ).toThrow(WorkspaceCommandAccessError);
    expect(() =>
      f.policy.capture('confirm', withEntry(f.original, accepted), {
        ...accepted,
        receipt: accepted.receipt + ' ',
      }),
    ).toThrow(WorkspaceCommandAccessError);
  });
});

describe('explicit receipt-only access to historical sent originals', () => {
  async function historical() {
    const f = await ready();
    const sending = claim(f.original.entry, scope, 0);
    const oldGuard = f.policy.capture(
      'hold',
      withEntry(f.original, sending),
      holdUnknown(sending),
    );
    f.target.generation = ids.request;
    f.target.commandFingerprint = 'a'.repeat(64);
    f.target.recoveryFingerprint = 'f'.repeat(64);
    f.target.version = 9;
    f.target.branchId = ids.other;
    const recovery = f.policy.admitGrant(await f.load('receipt-recovery'));
    return { ...f, sending, oldGuard, recovery };
  }
  it('permits same-lead receipt inspection and confirmation without changing historical origin or replaying', async () => {
    const f = await historical();
    const saved = structuredClone(f.original);
    const unknown = holdUnknown(f.sending);
    const accepted = confirmed(f.sending);
    for (const entry of [f.sending, unknown, accepted])
      expect(() =>
        f.policy.capture('read', withEntry(f.original, entry))(),
      ).not.toThrow();
    expect(() =>
      f.policy.capture('hold', withEntry(f.original, f.sending), unknown)(),
    ).not.toThrow();
    expect(() =>
      f.policy.capture('confirm', withEntry(f.original, unknown), accepted)(),
    ).not.toThrow();
    expect(() =>
      f.policy.capture('confirm', withEntry(f.original, accepted), accepted)(),
    ).not.toThrow();
    expect(() => f.oldGuard()).toThrow(WorkspaceCommandAccessError);
    expect(f.original).toEqual(saved);
    expect(() => f.policy.admit(command(ids.record, 9))).toThrow(
      WorkspaceCommandAccessError,
    );
    expect(() =>
      f.policy.capture(
        'retry',
        withEntry(f.original, unknown),
        f.original.entry,
      ),
    ).toThrow(WorkspaceCommandAccessError);
  });
  it.each(['queued', 'cancelled'] as const)(
    'does not expose or mutate a historical %s original through recovery',
    async (state) => {
      const f = await historical();
      const before =
        state === 'queued'
          ? f.original
          : withEntry(f.original, cancelUndispatched(f.original.entry));
      expect(() => f.policy.capture('read', before)).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => f.policy.capture('dispatch', before)).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() =>
        f.policy.capture(
          'cancel',
          before,
          cancelUndispatched(f.original.entry),
        ),
      ).toThrow(WorkspaceCommandAccessError);
    },
  );
  it.each(['lead', 'user', 'organization'])(
    'does not widen receipt access to another %s',
    async (kind) => {
      const f = await historical();
      const original = command(kind === 'lead' ? secondLead : ids.record);
      const candidate = {
        ...original,
        scope: {
          userId: kind === 'user' ? ids.other : scope.userId,
          organizationId:
            kind === 'organization' ? ids.other : scope.organizationId,
        },
      };
      const sent = claim(newEntry(candidate), candidate.scope, 0);
      const value: WorkspaceCommandEnvelope = {
        version: 1,
        entry: sent,
        origin: {
          ...f.original.origin,
          leadId: kind === 'lead' ? secondLead : ids.record,
        },
      };
      expect(() => f.policy.capture('read', value)).toThrow(
        WorkspaceCommandAccessError,
      );
      expect(() => f.policy.capture('confirm', value, confirmed(sent))).toThrow(
        WorkspaceCommandAccessError,
      );
    },
  );
  it('pins a receipt guard to one recovery handle rather than rescuing it by renewal', async () => {
    const f = await historical();
    const value = withEntry(f.original, holdUnknown(f.sending));
    const captured = f.policy.capture('confirm', value, confirmed(value.entry));
    f.policy.admitGrant(await f.load('receipt-recovery'));
    expect(() => captured()).toThrow(WorkspaceCommandAccessError);
    expect(() =>
      f.policy.capture('confirm', value, confirmed(value.entry))(),
    ).not.toThrow();
    expect(() => captured()).toThrow(WorkspaceCommandAccessError);
  });
  it('requires a new command matching the new incarnation even while recovery remains available', async () => {
    const f = await historical();
    f.policy.admitGrant(await f.load('command'));
    expect(() => f.policy.capture('dispatch', f.original)).toThrow(
      WorkspaceCommandAccessError,
    );
    const fresh = envelope(f.policy, command(ids.record, 9));
    expect(fresh.origin.enrollmentGeneration).toBe(ids.request);
    expect(fresh.origin.branchId).toBe(ids.other);
    expect(() => f.policy.capture('dispatch', fresh)()).not.toThrow();
    expect(() =>
      f.policy.capture('read', withEntry(f.original, f.sending))(),
    ).not.toThrow();
  });
});

describe('actual admission policy into the existing SQLite command registry', () => {
  // Actual local SQLite/persistence/registry, with synthetic authenticated HTTP.
  // This does not establish hosted-provider, production-write or native SQLCipher acceptance.
  async function durable() {
    let connection!: Awaited<ReturnType<typeof openTestWorkspace>>;
    let afterRun: ((sql: string) => Promise<void>) | undefined;
    const f = await fixture(true, async (parent) => {
      connection = await openTestWorkspace(':memory:', parent.options, {
        afterRun: (sql: string) => afterRun?.(sql),
      });
      cleanups.push(() => connection.close().catch(() => undefined));
      return connection.workspace;
    });
    const policy = f.createPolicy();
    policy.admitGrant(await f.load());
    const commands = openWorkspaceCommandStore(
      f.store,
      f.parent.options,
      policy,
    );
    return {
      ...f,
      policy,
      commands,
      pauseWrite(callback: (sql: string) => Promise<void>) {
        afterRun = callback;
      },
      saved(id: string) {
        const row = connection.raw
          .prepare(
            "SELECT json FROM v3_workspace_rows WHERE kind='draft' AND module='workspace-commands' AND id=?",
          )
          .get(id) as { json: string };
        return JSON.parse(row.json) as WorkspaceCommandEnvelope;
      },
    };
  }
  it('rolls back a queued claim when its exact handle renews before the durable commit', async () => {
    const f = await durable();
    const original = command();
    await f.commands.enqueue(original);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    cleanups.push(() => release.resolve());
    let held = false;
    f.pauseWrite(async (sql) => {
      if (held || !sql.includes('INSERT INTO v3_workspace_rows')) return;
      held = true;
      reached.resolve();
      await release.promise;
    });
    const pending = f.commands
      .claim(original.id, 0)
      .catch((error: unknown) => error);
    await reached.promise;
    f.policy.admitGrant(await f.load());
    release.resolve();
    expect(await pending).toBeInstanceOf(WorkspaceCommandAccessError);
    expect(f.saved(original.id).entry).toMatchObject({
      state: 'queued',
      attempts: 0,
      body: original.body,
    });
    await expect(f.store.flush()).rejects.toThrow();
    // The old local claim rolled back before any delivery. A new explicit local
    // claim uses the new guard; this test makes no network delivery or retry.
    expect((await f.commands.claim(original.id, 0)).state).toBe('sending');
    await expect(f.store.flush()).resolves.toBeUndefined();
  });
  it('confirms a historical sent original through recovery without exposing the queued original or changing its origin', async () => {
    const f = await durable();
    const sent = command();
    const queued = { ...command(), id: ids.request };
    await f.commands.enqueue(sent);
    await f.commands.enqueue(queued);
    await f.commands.claim(sent.id, 0);
    await f.commands.hold(sent.id, 1);
    const retained = f.saved(sent.id);
    f.target.generation = ids.request;
    f.target.version = 9;
    f.target.branchId = ids.other;
    f.target.recoveryFingerprint = 'f'.repeat(64);
    f.policy.admitGrant(await f.load('receipt-recovery'));
    expect((await f.commands.get(sent.id))?.state).toBe('unknown');
    await expect(f.commands.get(queued.id)).rejects.toThrow(
      WorkspaceCommandAccessError,
    );
    expect(await f.commands.next(0)).toBeNull();
    const current = await f.commands.confirm({
      ...sent,
      receipt: receipt(retained.entry),
    });
    expect(current.state).toBe('confirmed');
    expect(f.saved(sent.id).origin).toEqual(retained.origin);
    expect(f.saved(sent.id).entry.body).toBe(sent.body);
    expect(f.saved(queued.id).entry.state).toBe('queued');
    expect(f.store.hasEverAdmittedEdit).toBe(true);
    expect(f.store.can('draft:write', 'leads')).toBe(false);
    await expect(f.store.listDrafts('workspace-commands')).rejects.toThrow();
    await expect(f.store.flush()).resolves.toBeUndefined();
  });
});
