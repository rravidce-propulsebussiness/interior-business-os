// Synthetic live admission ports for local storage tests only. These are not
// server proof, production issuers, transport decoders or native cipher tests.
export const fixtureId = (n) =>
  '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
export const fixtureScope = Object.freeze({
  userId: fixtureId(1),
  organizationId: fixtureId(2),
});

function frozen(value) {
  for (const item of Object.values(value))
    if (item && typeof item === 'object') frozen(item);
  return Object.freeze(value);
}

export function syntheticReadParent({
  fingerprint = 'a'.repeat(64),
  scope = fixtureScope,
  issuedAt = 0,
  expiresAt = 10000,
  capabilities,
} = {}) {
  let current = true;
  let time = 3000;
  const listeners = new Set();
  const installed = new WeakSet();
  const authority = frozen({
    scope: { ...scope },
    fingerprint,
    issuedAt,
    expiresAt,
    capabilities: capabilities ?? [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read', 'projection:replace', 'projection:delta'],
      },
    ],
  });
  const options = Object.freeze({
    scope,
    access: Object.freeze({
      kind: 'verified',
      fingerprint,
      getAuthority: () => (current ? authority : null),
    }),
    now: () => time,
  });
  const retire = () => {
    if (!current) return;
    current = false;
    for (const listener of [...listeners]) listener();
    listeners.clear();
  };
  const parent = Object.freeze({
    options,
    assertCurrent() {
      if (!current || time < issuedAt || time >= expiresAt) {
        retire();
        throw new Error('Synthetic read parent retired');
      }
    },
    assertInstalled(store) {
      parent.assertCurrent();
      if (!installed.has(store) || !store.isActive())
        throw new Error('Synthetic read parent has not installed this store');
      parent.assertCurrent();
    },
    subscribeRetirement(listener) {
      if (!current) listener();
      else listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    parent,
    options,
    authority,
    install: (store) => installed.add(store),
    setTime: (next) => {
      time = next;
    },
    now: () => time,
    retire,
  };
}

export function syntheticEdit(
  parent,
  {
    leadId = fixtureId(11),
    branchId = fixtureId(21),
    baseVersion = 7,
    fingerprint = 'e'.repeat(64),
    generation = fixtureId(91),
    purpose = 'command',
    expiresAt = 9000,
  } = {},
) {
  let current = true;
  let onAssert;
  const listeners = new Set();
  const scope = { ...parent.options.scope };
  const proof = frozen({
    purpose,
    scope,
    authority: {
      fingerprint,
      readAuthority: { fingerprint: parent.options.access.fingerprint },
      editEnrollment: { generation },
      target: {
        leadId,
        branchId,
        currentVersion: baseVersion,
        lifecycle: 'active',
      },
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_edit',
          scope: { kind: 'record', id: leadId, branchId },
          actions:
            purpose === 'command'
              ? ['draft:read', 'draft:write', 'command:create']
              : ['receipt:read'],
          ...(purpose === 'command'
            ? { baseVersion, fields: ['name', 'phone', 'location', 'notes'] }
            : {}),
        },
      ],
    },
    baseline:
      purpose === 'command'
        ? {
            leadId,
            baseVersion,
            fields: {
              name: 'Original name',
              phone: '+91 123',
              location: '',
              notes: '',
            },
          }
        : null,
  });
  const retire = () => {
    if (!current) return;
    current = false;
    for (const listener of [...listeners]) listener();
    listeners.clear();
  };
  const assertCurrent = () => {
    parent.assertCurrent();
    if (parent.options.now() >= expiresAt) retire();
    if (!current) throw new Error('Synthetic edit admission retired');
  };
  const edit = Object.freeze({
    assertParent(candidate) {
      if (candidate !== parent)
        throw new Error('Different synthetic read parent');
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
  });
  return {
    edit,
    proof,
    retire,
    onAssert: (callback) => {
      onAssert = callback;
    },
  };
}
