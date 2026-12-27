// Synthetic live ports for local persistence tests only. They are not server
// credentials, issued leases, production adapters or native SQLCipher proof.
import { syntheticReadParent } from './lead-draft-test-fixture.mjs';
export const id = (number) =>
  '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
export const scope = Object.freeze({ userId: id(1), organizationId: id(2) });
export const projectId = id(31);
export const draftId = id(41);
export const submissionId = id(51);
export const branchId = id(21);
export const incarnation = id(81);
export const generation = id(91);
export const gateFields = Object.freeze({
  kind: 'security_round',
  description: '  Door check  ',
  notes: 'Raw\n  保留 🪵',
});
const instant = (time) => new Date(time).toISOString();
function frozen(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}
export function syntheticGateParent(options = {}) {
  const target = options.projectId ?? projectId;
  return syntheticReadParent({
    scope,
    ...options,
    capabilities: options.capabilities ?? [
      {
        module: 'projects',
        domain: 'project',
        projection: 'project-gate-header-v1',
        scope: { kind: 'project', projectId: target },
        actions: ['record:read', 'projection:replace'],
      },
    ],
  });
}
export function syntheticGateAdmission(parent, options = {}) {
  const purpose = options.purpose ?? 'command';
  const target = {
    projectId: options.projectId ?? projectId,
    branchId: options.branchId === undefined ? branchId : options.branchId,
    projectIncarnation: options.incarnation ?? incarnation,
    status: 'active',
    siteStage: options.siteStage ?? 'execution',
  };
  const generationId = options.generation ?? generation;
  const owner = { ...parent.options.scope };
  const projectScope = {
    kind: 'project',
    projectId: target.projectId,
    branchId: target.branchId,
  };
  const issuedAt = options.issuedAt ?? 0;
  const expiresAt = options.expiresAt ?? 9000;
  const read = {
    issuer: 'business-os/universal-project-gate-header-read-v1',
    scope: owner,
    context: {
      ...owner,
      membershipId: id(71),
      membershipStatus: 'active',
      roles: [],
      grants: [],
      entitlements: ['projects'],
      industryKeys: [],
    },
    fingerprint: parent.options.access.fingerprint,
    target,
    epochs: {
      authorization: options.authorizationEpoch ?? 'b'.repeat(64),
      staging: generationId,
    },
    enrollment: {
      generation: generationId,
      reviewedUntil: instant(100000),
      leaseSeconds: 300,
    },
    observedAt: instant(issuedAt),
    expiresAt: instant(expiresAt),
    nextEntitlementTransitionAt: null,
    capabilities: [
      {
        domain: 'project',
        projection: 'project-gate-header-v1',
        scope: projectScope,
        actions: ['record:read', 'projection:replace'],
      },
    ],
  };
  const proof = frozen({
    version: 1,
    requestId: options.requestId ?? id(61),
    scope: owner,
    purpose,
    authority: {
      issuer: 'business-os/universal-project-gate-admission-v1',
      scope: owner,
      fingerprint:
        options.fingerprint ?? (purpose === 'command' ? 'c' : 'd').repeat(64),
      readAuthority: read,
      target,
      access: { read: true, submit: target.siteStage === 'execution' },
      observedAt: read.observedAt,
      expiresAt: read.expiresAt,
      capabilities: [
        {
          domain: 'project',
          operation: 'gate_add',
          scope: projectScope,
          actions:
            purpose === 'command'
              ? ['draft:read', 'draft:write', 'command:create']
              : ['receipt:read'],
          ...(purpose === 'command'
            ? { fields: ['kind', 'description', 'notes'] }
            : {}),
        },
      ],
    },
    snapshot: {
      kind: 'snapshot',
      domain: 'project',
      projection: 'project-gate-header-v1',
      scope: projectScope,
      complete: true,
      deletionsAuthoritative: true,
      cursor: {
        generation: target.projectIncarnation,
        revision: '9007199254740995',
      },
      floorRevision: '0',
      recordCount: 1,
      records: [
        {
          id: target.projectId,
          organization_id: owner.organizationId,
          branch_id: target.branchId,
          name: 'Synthetic assigned site',
          code: 'P-001',
          status: 'active',
          site_stage: target.siteStage,
        },
      ],
    },
  });
  let current = true;
  let callback;
  const listeners = new Set();
  const retire = () => {
    if (!current) return;
    current = false;
    for (const listener of [...listeners]) listener();
    listeners.clear();
  };
  const assertCurrent = () => {
    parent.assertCurrent();
    if (parent.options.now() < issuedAt || parent.options.now() >= expiresAt)
      retire();
    if (!current) throw new Error('Synthetic gate admission retired');
  };
  const admission = Object.freeze({
    assertCurrent,
    assertParent(candidate) {
      if (candidate !== parent)
        throw new Error('Different synthetic gate parent');
      assertCurrent();
      callback?.();
      assertCurrent();
    },
    proof() {
      assertCurrent();
      return proof;
    },
    subscribeRetirement(listener) {
      if (!current) listener();
      else listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    admission,
    proof,
    retire,
    onAssert: (next) => {
      callback = next;
    },
  };
}
export function gateCommand(options = {}) {
  return {
    scope: options.scope ?? scope,
    id: options.id ?? submissionId,
    operation: 'gate_add',
    body:
      options.body ??
      JSON.stringify({
        operation: 'gate_add',
        projectId: options.projectId ?? projectId,
        target: {},
        values: options.fields ?? gateFields,
      }),
  };
}
export function gateReceipt(command) {
  return {
    ...command,
    receipt: JSON.stringify({
      ok: true,
      operation: 'gate_add',
      projectId: JSON.parse(command.body).projectId,
      entryId: id(101),
      submissionId: command.id,
    }),
  };
}
export function gateSnapshot(proof, expected = null) {
  return {
    scope: proof.scope,
    domain: 'project',
    projection: proof.snapshot.projection,
    authorityFingerprint: proof.authority.readAuthority.fingerprint,
    expected,
    next: proof.snapshot.cursor,
    records: proof.snapshot.records.map((record) => ({
      id: record.id,
      body: JSON.stringify(record),
      target: {
        projectId: record.id,
        ...(record.branch_id ? { branchId: record.branch_id } : {}),
      },
    })),
  };
}
