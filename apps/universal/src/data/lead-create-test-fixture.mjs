// Explicitly synthetic live ports for local SQLite/Chromium tests. These are
// not issued credentials, production authority, HTTP or native cipher proof.
import { syntheticReadParent } from './lead-draft-test-fixture.mjs';
export const createId = (n) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const createScope = Object.freeze({
  userId: createId(1),
  organizationId: createId(2),
});
export const createDraftId = createId(41);
export const createSubmissionId = createId(51);
export const createGeneration = createId(91);
export function createRaw(overrides = {}) {
  return {
    name: '  New customer  ',
    phone: ' +91 90000 00001 ',
    email: ' customer@example.invalid ',
    location: ' Chennai ',
    pincode: '600001',
    notes: '  Raw note\n保留🙂  ',
    service: 'construction',
    sourceId: createId(61),
    stageId: createId(62),
    construction: {
      projectType: 'residential',
      plotArea: '0100.50',
      floors: 'g1',
      builtUpArea: '',
      budget: '20 lakh',
      timeline: 'After review',
    },
    interior: {
      propertyType: 'apartment',
      bhk: '2_bhk',
      scope: 'selected_work',
      selectedWork: ['modular_kitchen', 'wardrobes'],
      style: ' Raw inactive style ',
      budget: '',
      timeline: '',
    },
    customAnswers: {},
    ...overrides,
  };
}
export function createCatalog() {
  return {
    complete: true,
    services: [
      {
        service: 'construction',
        industryId: createId(71),
        industryKey: 'construction',
        name: 'Construction',
      },
      {
        service: 'interior',
        industryId: createId(72),
        industryKey: 'interior_design',
        name: 'Interiors',
      },
    ],
    sources: [{ id: createId(61), version: 1, name: 'Manual', key: 'manual' }],
    stages: [
      {
        id: createId(62),
        version: 1,
        name: 'New',
        key: 'new',
        outcome: 'open',
      },
    ],
    requirementFields: [],
  };
}
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}
export function syntheticCreateParent(options = {}) {
  return syntheticReadParent({ scope: createScope, ...options });
}
export function syntheticCreateAdmission(parent, options = {}) {
  const purpose = options.purpose ?? 'command';
  const draftId = options.draftId ?? createDraftId;
  const directory =
    purpose === 'draft-directory' || purpose === 'receipt-directory';
  const currentCreate = purpose === 'command' || purpose === 'draft-directory';
  const issuedAt = options.issuedAt ?? 0,
    expiresAt = options.expiresAt ?? 9000;
  const instant = (n) => new Date(n).toISOString();
  const scope = { ...parent.options.scope };
  const proof = freeze({
    version: 1,
    requestId: options.requestId ?? createId(81),
    scope,
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-create-admission-v1',
      scope,
      fingerprint:
        options.fingerprint ??
        {
          command: 'c',
          'receipt-recovery': 'd',
          'draft-directory': 'e',
          'receipt-directory': 'f',
        }[purpose].repeat(64),
      readAuthority: {
        issuer: 'business-os/universal-lead-read-v2',
        scope,
        context: {
          ...scope,
          membershipId: createId(21),
          membershipStatus: 'active',
          roles: [],
          grants: [
            { permission: 'lead.view', scope: { kind: 'organization' } },
            ...(currentCreate
              ? [{ permission: 'lead.create', scope: { kind: 'organization' } }]
              : []),
          ],
          entitlements: ['crm'],
          industryKeys: ['construction', 'interior_design'],
        },
        fingerprint: parent.options.access.fingerprint,
        epochs: {
          authorization: options.authorizationEpoch ?? 'b'.repeat(64),
          staging: createId(92),
        },
        observedAt: instant(issuedAt),
        expiresAt: instant(options.readExpiresAt ?? 10000),
        nextEntitlementTransitionAt: null,
        capabilities: [
          {
            domain: 'lead',
            projection: 'lead-root-v1',
            scope: { kind: 'organization' },
            read: true,
          },
        ],
      },
      createEnrollment: {
        generation: options.generation ?? createGeneration,
        reviewedUntil: instant(100000),
      },
      catalogEpoch: options.catalogEpoch ?? '9'.repeat(64),
      ...(directory
        ? {}
        : { target: { draftId, branchId: null, assignedTo: null } }),
      observedAt: instant(issuedAt),
      expiresAt: instant(expiresAt),
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_create',
          scope: directory
            ? { kind: 'organization' }
            : { kind: 'capture', id: draftId, branchId: null },
          actions:
            purpose === 'command'
              ? ['draft:read', 'draft:write', 'command:create']
              : purpose === 'receipt-recovery'
                ? ['receipt:read']
                : purpose === 'draft-directory'
                  ? ['draft:discover']
                  : ['receipt:discover'],
        },
      ],
    },
    catalog:
      purpose === 'command'
        ? structuredClone(options.catalog ?? createCatalog())
        : null,
  });
  let current = true;
  let onAssert;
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
    if (!current) throw new Error('Synthetic create admission retired');
  };
  const child = Object.freeze({
    assertCurrent,
    assertParent(candidate) {
      if (candidate !== parent)
        throw new Error('Different synthetic create parent');
      assertCurrent();
      onAssert?.();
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
    close: retire,
  });
  return {
    child,
    proof,
    retire,
    onAssert: (next) => {
      onAssert = next;
    },
  };
}
export function createReceipt(command, draftId = createDraftId) {
  return {
    scope: command.scope,
    id: command.id,
    operation: command.operation,
    body: command.body,
    receipt: JSON.stringify({
      operation: 'lead_create',
      submissionId: command.id,
      draftId,
      leadId: createId(101),
      leadNumber: 'L-00001',
      committedVersion: 1,
    }),
  };
}
