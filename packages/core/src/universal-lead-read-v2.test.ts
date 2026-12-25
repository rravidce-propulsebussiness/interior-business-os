import { describe, expect, it } from 'vitest';
import {
  decodeUniversalLeadReadV2Bootstrap,
  decodeUniversalLeadReadV2Delta,
  universalLeadReadV2BootstrapRequestSchema,
  universalLeadReadV2DeltaRequestSchema,
  universalLeadReadV2RevisionSchema,
  UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES,
  type UniversalLeadReadV2Authority,
  type UniversalLeadReadV2Bootstrap,
  type UniversalLeadReadV2BootstrapRequest,
  type UniversalLeadReadV2Delta,
  type UniversalLeadReadV2DeltaRequest,
} from './universal-lead-read-v2';
import {
  decodeUniversalLeadSnapshot,
  type UniversalLeadRecord,
} from './universal-lead-snapshot';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const membershipId = '33333333-3333-4333-8333-333333333333';
const referenceId = '44444444-4444-4444-8444-444444444444';
const recordA = '55555555-5555-4555-8555-555555555555';
const recordB = '66666666-6666-4666-8666-666666666666';
const recordC = '77777777-7777-4777-8777-777777777777';
const generation = '88888888-8888-4888-8888-888888888888';
const staging = '99999999-9999-4999-8999-999999999999';
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const scope = { userId, organizationId };
const oldRevision = '9007199254740993';
function grant(): UniversalLeadReadV2Authority {
  return {
    issuer: 'business-os/universal-lead-read-v2',
    scope: { ...scope },
    context: {
      ...scope,
      membershipId,
      membershipStatus: 'active',
      roles: [{ id: membershipId, name: 'Reader', branchId: null }],
      grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
      entitlements: ['crm'],
      industryKeys: ['interior_design'],
    },
    fingerprint: 'a'.repeat(64),
    epochs: { authorization: 'b'.repeat(64), staging },
    observedAt: '2026-12-25T12:00:00.000Z',
    expiresAt: '2026-12-25T12:15:00.000Z',
    nextEntitlementTransitionAt: null,
    capabilities: [
      {
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        read: true,
      },
    ],
  };
}
function row(id = recordA): UniversalLeadRecord {
  return {
    id,
    organization_id: organizationId,
    version: 7,
    updated_at: '2026-12-25T11:59:00.000Z',
    lead_number: 'Fixture ' + id,
    name: 'Local contract fixture',
    phone: '',
    email: '',
    location: '',
    lifecycle: 'open',
    stage_id: referenceId,
    source_id: referenceId,
    assigned_to: null,
    branch_id: null,
    priority: 'normal',
    next_follow_up_at: null,
    notes: '',
  };
}
function bootstrapRequest(): UniversalLeadReadV2BootstrapRequest {
  return { version: 2, requestId, scope: { ...scope } };
}
function request(): UniversalLeadReadV2DeltaRequest {
  return {
    ...bootstrapRequest(),
    expected: {
      cursor: { generation, revision: oldRevision },
      authorityFingerprint: grant().fingerprint,
      epochs: grant().epochs,
    },
    limit: 2,
  };
}
function bootstrap(): UniversalLeadReadV2Bootstrap {
  return {
    ...bootstrapRequest(),
    authority: grant(),
    snapshot: {
      kind: 'snapshot',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation, revision: oldRevision },
      floorRevision: '0',
      recordCount: 2,
      records: [row(), row(recordB)],
    },
  };
}
function delta(): UniversalLeadReadV2Delta {
  return {
    ...request(),
    authority: grant(),
    delta: {
      kind: 'delta',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation, revision: '9007199254740996' },
      headRevision: '9007199254740996',
      floorRevision: '0',
      hasMore: false,
      changeCount: 2,
      changes: [
        { recordId: recordA, revision: '9007199254740994', action: 'upsert' },
        { recordId: recordB, revision: '9007199254740996', action: 'delete' },
      ],
      recordCount: 1,
      records: [row()],
    },
  };
}
function set<T>(object: T, path: string, value: unknown): T {
  const result = structuredClone(object);
  const keys = path.split('.');
  let target = result as Record<string, unknown>;
  for (const key of keys.slice(0, -1))
    target = target[key] as Record<string, unknown>;
  target[keys.at(-1)!] = value;
  return result;
}
function reset(
  reason: Extract<
    UniversalLeadReadV2Delta['delta'],
    { kind: 'reset-required' }
  >['reason'],
): UniversalLeadReadV2Delta {
  return {
    ...request(),
    authority: grant(),
    delta: {
      kind: 'reset-required',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: false,
      deletionsAuthoritative: false,
      reason,
      observedCursor: { generation, revision: '9007199254740996' },
      floorRevision: '0',
    },
  };
}

describe('lead read-v2 cursor and request contract', () => {
  it.each(['0', '1', oldRevision, '9223372036854775807'])(
    'retains decimal revision %s without number conversion',
    (value) => {
      expect(universalLeadReadV2RevisionSchema.parse(value)).toBe(value);
    },
  );
  it.each([
    '',
    '00',
    '01',
    '+1',
    '-1',
    '1.0',
    '1e3',
    ' 1',
    '1 ',
    'not-a-revision',
    '9223372036854775808',
    '100000000000000000000',
    9007199254740992,
    null,
  ])('rejects malformed or unsafe revision %s', (value) => {
    expect(universalLeadReadV2RevisionSchema.safeParse(value).success).toBe(
      false,
    );
  });
  it.each([
    0,
    -1,
    1.1,
    '2',
    UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES + 1,
    NaN,
    Infinity,
  ])('rejects invalid requested page limit %s', (value) => {
    expect(
      universalLeadReadV2DeltaRequestSchema.safeParse(
        set(request(), 'limit', value),
      ).success,
    ).toBe(false);
  });
  it('requires exact request keys, explicit v2 and no v1 epoch interpretation', () => {
    expect(
      universalLeadReadV2BootstrapRequestSchema.safeParse({
        ...bootstrapRequest(),
        limit: 2,
      }).success,
    ).toBe(false);
    expect(
      universalLeadReadV2DeltaRequestSchema.safeParse(
        set(request(), 'version', 1),
      ).success,
    ).toBe(false);
    expect(
      universalLeadReadV2DeltaRequestSchema.safeParse(
        set(request(), 'expected.epochs', {
          tenant: generation,
          global: referenceId,
          staging,
        }),
      ).success,
    ).toBe(false);
    expect(
      universalLeadReadV2DeltaRequestSchema.safeParse(
        set(request(), 'scope.userId', requestId.toUpperCase()),
      ).success,
    ).toBe(false);
  });
});

describe.each(['bootstrap', 'delta'] as const)(
  'lead read-v2 %s common boundary',
  (kind) => {
    const sample = () => (kind === 'bootstrap' ? bootstrap() : delta());
    const decode = (raw: unknown) =>
      kind === 'bootstrap'
        ? decodeUniversalLeadReadV2Bootstrap(raw, bootstrapRequest())
        : decodeUniversalLeadReadV2Delta(raw, request());
    it('accepts the strict scoped fixture without mutating it', () => {
      const original = sample();
      const saved = structuredClone(original);
      const result = decode(original);
      expect(result).toEqual(saved);
      expect(original).toEqual(saved);
      expect(result).not.toBe(original);
    });
    it.each([
      ['version downgrade', 'version', 1],
      ['request substitution', 'requestId', recordB],
      ['user substitution', 'scope.userId', recordB],
      ['organization substitution', 'scope.organizationId', recordB],
      ['authority user substitution', 'authority.scope.userId', recordB],
      [
        'authority organization substitution',
        'authority.scope.organizationId',
        recordB,
      ],
      ['context user substitution', 'authority.context.userId', recordB],
      [
        'context organization substitution',
        'authority.context.organizationId',
        recordB,
      ],
      ['old issuer', 'authority.issuer', 'business-os/universal-lead-read-v1'],
      ['unknown issuer', 'authority.issuer', 'caller-supplied'],
      ['revoked membership', 'authority.context.membershipStatus', 'revoked'],
      ['missing entitlement', 'authority.context.entitlements', []],
      ['missing permission', 'authority.context.grants', []],
      [
        'branch-only permission',
        'authority.context.grants',
        [
          {
            permission: 'lead.view',
            scope: { kind: 'branch', branchId: recordC },
          },
        ],
      ],
      ['non-read capability', 'authority.capabilities.0.read', false],
      [
        'wrong capability domain',
        'authority.capabilities.0.domain',
        'customer',
      ],
      ['extra command capability', 'authority.capabilities.0.write', true],
      [
        'negative observation',
        'authority.observedAt',
        '1969-12-31T23:59:00.000Z',
      ],
      ['invalid date', 'authority.observedAt', 'not-a-date'],
      ['empty lease', 'authority.expiresAt', '2026-12-25T12:00:00.000Z'],
      ['excessive lease', 'authority.expiresAt', '2026-12-26T12:00:00.001Z'],
      [
        'crossed entitlement transition',
        'authority.nextEntitlementTransitionAt',
        '2026-12-25T12:14:59.999Z',
      ],
      ['extra top-level key', 'trusted', true],
      ['extra authority key', 'authority.persisted', true],
      ['numeric epoch', 'authority.epochs.authorization', 1],
    ] as const)('rejects %s', (_label, path, value) => {
      expect(() => decode(set(sample(), path, value))).toThrow();
    });
    it('rejects circular and oversized objects before trusting their shape', () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      expect(() => decode(circular)).toThrow();
      expect(() =>
        decode({ ...sample(), padding: '😀'.repeat(600000) }),
      ).toThrow();
    });
    it('retains branch grants without treating them as organization grants', () => {
      const value = sample();
      value.authority.context.grants.push({
        permission: 'lead.manage',
        scope: { kind: 'branch', branchId: recordC },
      });
      value.authority.context.roles.push({
        id: referenceId,
        name: 'Branch editor',
        branchId: recordC,
      });
      expect(decode(value).authority.context).toEqual(value.authority.context);
    });
  },
);

describe('lead read-v2 complete bootstrap', () => {
  it('accepts a complete empty snapshot and the boundary entitlement expiry', () => {
    const value = bootstrap();
    value.snapshot.records = [];
    value.snapshot.recordCount = 0;
    value.authority.nextEntitlementTransitionAt = value.authority.expiresAt;
    expect(
      decodeUniversalLeadReadV2Bootstrap(value, bootstrapRequest()).snapshot
        .records,
    ).toEqual([]);
  });
  it.each([
    ['false completeness', 'snapshot.complete', false],
    ['false deletion authority', 'snapshot.deletionsAuthoritative', false],
    ['count mismatch', 'snapshot.recordCount', 1],
    ['floor ahead of cursor', 'snapshot.floorRevision', '9007199254740994'],
    ['duplicate rows', 'snapshot.records', [row(), row()]],
    ['unordered rows', 'snapshot.records', [row(recordB), row()]],
    ['cross-tenant row', 'snapshot.records.0.organization_id', recordC],
    ['unsafe row version', 'snapshot.records.0.version', 9007199254740992],
    ['zero row version', 'snapshot.records.0.version', 0],
    ['extra row data', 'snapshot.records.0.provider_secret', 'must-not-pass'],
  ] as const)('rejects %s', (_label, path, value) => {
    expect(() =>
      decodeUniversalLeadReadV2Bootstrap(
        set(bootstrap(), path, value),
        bootstrapRequest(),
      ),
    ).toThrow();
  });
  it('checks actual UTF-8 row bytes, total bytes and the complete row count cap', () => {
    expect(() =>
      decodeUniversalLeadReadV2Bootstrap(
        set(bootstrap(), 'snapshot.records.0.notes', '😀'.repeat(17000)),
        bootstrapRequest(),
      ),
    ).toThrow();
    const many = bootstrap();
    many.snapshot.records = Array.from({ length: 5001 }, () => row());
    many.snapshot.recordCount = many.snapshot.records.length;
    expect(() =>
      decodeUniversalLeadReadV2Bootstrap(many, bootstrapRequest()),
    ).toThrow();
    many.snapshot.records = Array.from({ length: 45 }, (_, index) => ({
      ...row(`55555555-5555-4555-8555-${String(index).padStart(12, '0')}`),
      notes: '😀'.repeat(12000),
    }));
    many.snapshot.recordCount = many.snapshot.records.length;
    expect(() =>
      decodeUniversalLeadReadV2Bootstrap(many, bootstrapRequest()),
    ).toThrow();
  });
  it('does not make the old v1 decoder accept a v2 bootstrap', () => {
    expect(() =>
      decodeUniversalLeadSnapshot(bootstrap(), scope, requestId),
    ).toThrow();
  });
});

describe('lead read-v2 authoritative bounded delta', () => {
  it('correlates revisions above 2^53, a retained tombstone and exact upsert body', () => {
    const value = decodeUniversalLeadReadV2Delta(delta(), request());
    expect(value.expected.cursor.revision).toBe(oldRevision);
    if (value.delta.kind !== 'delta') throw new Error('Expected delta');
    expect(value.delta.changes[1]).toEqual({
      recordId: recordB,
      revision: '9007199254740996',
      action: 'delete',
    });
    expect(value.delta.records.map((record) => record.id)).toEqual([recordA]);
  });
  it('advances only to the last page revision while more data remains', () => {
    const value = delta();
    if (value.delta.kind !== 'delta') throw new Error('Expected delta');
    value.delta.hasMore = true;
    value.delta.headRevision = '9007199254740998';
    expect(decodeUniversalLeadReadV2Delta(value, request()).delta).toEqual(
      value.delta,
    );
    value.delta.cursor.revision = value.delta.headRevision;
    expect(() => decodeUniversalLeadReadV2Delta(value, request())).toThrow();
  });
  it('orders upsert bodies by their change revisions rather than by UUID', () => {
    const value = delta();
    if (value.delta.kind !== 'delta') throw new Error('Expected delta');
    value.delta.changes = [
      { recordId: recordC, revision: '9007199254740994', action: 'upsert' },
      { recordId: recordA, revision: '9007199254740996', action: 'upsert' },
    ];
    value.delta.recordCount = 2;
    value.delta.records = [row(recordC), row()];
    expect(decodeUniversalLeadReadV2Delta(value, request()).delta).toEqual(
      value.delta,
    );
    value.delta.records.reverse();
    expect(() => decodeUniversalLeadReadV2Delta(value, request())).toThrow();
  });
  it('accepts a no-op final page only at the expected cursor', () => {
    const value = delta();
    if (value.delta.kind !== 'delta') throw new Error('Expected delta');
    value.delta.changes = [];
    value.delta.records = [];
    value.delta.changeCount = 0;
    value.delta.recordCount = 0;
    value.delta.cursor.revision = oldRevision;
    value.delta.headRevision = oldRevision;
    expect(decodeUniversalLeadReadV2Delta(value, request()).delta).toEqual(
      value.delta,
    );
    value.delta.cursor.revision = '9007199254740996';
    value.delta.headRevision = '9007199254740996';
    expect(() => decodeUniversalLeadReadV2Delta(value, request())).toThrow();
  });
  it.each([
    [
      'expected revision substitution',
      'expected.cursor.revision',
      '9007199254740992',
    ],
    ['expected generation substitution', 'expected.cursor.generation', recordC],
    [
      'expected fingerprint substitution',
      'expected.authorityFingerprint',
      'c'.repeat(64),
    ],
    [
      'expected guard substitution',
      'expected.epochs.authorization',
      'c'.repeat(64),
    ],
    ['expected staging substitution', 'expected.epochs.staging', recordC],
    ['requested limit substitution', 'limit', 3],
    ['new authority fingerprint', 'authority.fingerprint', 'c'.repeat(64)],
    [
      'new authorization epoch',
      'authority.epochs.authorization',
      'c'.repeat(64),
    ],
    ['new staging epoch', 'authority.epochs.staging', recordC],
    ['new data generation', 'delta.cursor.generation', recordC],
    [
      'floor above expected revision',
      'delta.floorRevision',
      '9007199254740994',
    ],
    ['cursor regression', 'delta.cursor.revision', '9007199254740992'],
    ['cursor ahead of head', 'delta.cursor.revision', '9007199254740997'],
    ['early final cursor', 'delta.cursor.revision', '9007199254740995'],
    [
      'missing final head change',
      'delta.changes.1.revision',
      '9007199254740995',
    ],
    ['change count mismatch', 'delta.changeCount', 1],
    ['record count mismatch', 'delta.recordCount', 0],
    ['change at expected revision', 'delta.changes.0.revision', oldRevision],
    ['change ahead of head', 'delta.changes.1.revision', '9007199254740997'],
    ['zero change revision', 'delta.changes.0.revision', '0'],
    [
      'duplicate change revision',
      'delta.changes.1.revision',
      '9007199254740994',
    ],
    ['duplicate root head', 'delta.changes.1.recordId', recordA],
    ['unknown change action', 'delta.changes.1.action', 'archive'],
    ['missing upsert body', 'delta.records', []],
    ['delete substituted as body', 'delta.records.0.id', recordB],
    ['cross-tenant row', 'delta.records.0.organization_id', recordC],
    ['opaque extra payload', 'delta.records.0.secret', 'forbidden'],
    ['false completeness', 'delta.complete', false],
    ['false deletion authority', 'delta.deletionsAuthoritative', false],
    ['numeric revision', 'delta.changes.0.revision', 9007199254740994],
    [
      'invalid bigint revision',
      'delta.changes.0.revision',
      '9223372036854775808',
    ],
    ['extra expected key', 'expected.resume', true],
  ] as const)('rejects %s', (_label, path, value) => {
    expect(() =>
      decodeUniversalLeadReadV2Delta(set(delta(), path, value), request()),
    ).toThrow();
  });
  it('rejects short has-more pages, unbounded pages and UTF-8 overflow', () => {
    const value = delta();
    if (value.delta.kind !== 'delta') throw new Error('Expected delta');
    value.delta.hasMore = true;
    value.delta.headRevision = '9007199254740998';
    value.limit = 3;
    const largerRequest = { ...request(), limit: 3 };
    expect(() =>
      decodeUniversalLeadReadV2Delta(value, largerRequest),
    ).toThrow();
    expect(() =>
      decodeUniversalLeadReadV2Delta(
        set(delta(), 'delta.records.0.notes', '😀'.repeat(17000)),
        request(),
      ),
    ).toThrow();
    const oversized = delta();
    if (oversized.delta.kind !== 'delta') throw new Error('Expected delta');
    oversized.delta.changes = Array.from({ length: 201 }, () => ({
      recordId: recordA,
      revision: '9007199254740994',
      action: 'upsert',
    }));
    oversized.delta.changeCount = 201;
    expect(() =>
      decodeUniversalLeadReadV2Delta(oversized, request()),
    ).toThrow();
  });
});

describe('lead read-v2 reset is never a delta', () => {
  it.each(['fingerprint', 'authorization', 'staging'] as const)(
    'requires a reset for changed %s without exposing records',
    (dependency) => {
      const value = reset('authority-changed');
      if (dependency === 'fingerprint')
        value.authority.fingerprint = 'c'.repeat(64);
      if (dependency === 'authorization')
        value.authority.epochs.authorization = 'c'.repeat(64);
      if (dependency === 'staging') value.authority.epochs.staging = recordC;
      expect(decodeUniversalLeadReadV2Delta(value, request()).delta.kind).toBe(
        'reset-required',
      );
      expect(() =>
        decodeUniversalLeadReadV2Delta(
          set(value, 'delta.records', [row()]),
          request(),
        ),
      ).toThrow();
      expect(() =>
        decodeUniversalLeadReadV2Delta(
          set(value, 'delta.changes', []),
          request(),
        ),
      ).toThrow();
      expect(() =>
        decodeUniversalLeadReadV2Delta(
          set(value, 'delta.cursor', value.expected.cursor),
          request(),
        ),
      ).toThrow();
    },
  );
  it('accepts explicit generation, floor, ahead and missing-feed reset conditions', () => {
    const changed = set(
      reset('generation-changed'),
      'delta.observedCursor.generation',
      recordC,
    );
    expect(decodeUniversalLeadReadV2Delta(changed, request()).delta.kind).toBe(
      'reset-required',
    );
    const floor = set(
      reset('retention-floor'),
      'delta.floorRevision',
      '9007199254740994',
    );
    expect(decodeUniversalLeadReadV2Delta(floor, request()).delta.kind).toBe(
      'reset-required',
    );
    const ahead = set(
      reset('cursor-ahead'),
      'delta.observedCursor.revision',
      '9007199254740992',
    );
    expect(decodeUniversalLeadReadV2Delta(ahead, request()).delta.kind).toBe(
      'reset-required',
    );
    const unavailable = set(
      set(reset('feed-unavailable'), 'delta.observedCursor', null),
      'delta.floorRevision',
      null,
    );
    expect(
      decodeUniversalLeadReadV2Delta(unavailable, request()).delta.kind,
    ).toBe('reset-required');
    expect(
      decodeUniversalLeadReadV2Delta(
        reset('projection-inconsistent'),
        request(),
      ).delta.kind,
    ).toBe('reset-required');
  });
  it.each([
    'authority-changed',
    'generation-changed',
    'retention-floor',
    'cursor-ahead',
    'feed-unavailable',
  ] as const)(
    'rejects unsupported reset reason %s for matching metadata',
    (reason) => {
      expect(() =>
        decodeUniversalLeadReadV2Delta(reset(reason), request()),
      ).toThrow();
    },
  );
  it.each([
    ['partial cursor metadata', 'delta.observedCursor', null],
    ['floor ahead of observed head', 'delta.floorRevision', '9007199254740997'],
    [
      'mismatched epoch with another reason',
      'authority.epochs.authorization',
      'c'.repeat(64),
    ],
    [
      'mismatched data generation with another reason',
      'delta.observedCursor.generation',
      recordC,
    ],
    ['unexpected completeness', 'delta.complete', true],
    ['unexpected deletion authority', 'delta.deletionsAuthoritative', true],
    ['rows in reset', 'delta.records', []],
    ['changes in reset', 'delta.changes', []],
  ] as const)('rejects %s', (_label, path, value) => {
    expect(() =>
      decodeUniversalLeadReadV2Delta(
        set(reset('projection-inconsistent'), path, value),
        request(),
      ),
    ).toThrow();
  });
});
