import { describe, expect, it } from 'vitest';
import {
  decodeUniversalProjectGateAdmission,
  decodeUniversalProjectGateV2Request,
  decodeUniversalProjectGateV2Response,
  parseUniversalProjectGateBody,
  projectGateAdmissionCorrelation,
  sameUniversalProjectGateAdmissionIdentity,
} from './universal-project-gate-admission';
import {
  projectGateAdmissionFixture as fixture,
  projectGateIds as ids,
  projectGateV2Fixture,
} from './universal-project-gate-admission.test-support';

function expected(purpose: 'command' | 'receipt-recovery' = 'command') {
  return {
    version: 1 as const,
    requestId: ids.request,
    scope: { userId: ids.user, organizationId: ids.organization },
    projectId: ids.project,
    purpose,
  };
}
function set(raw: unknown, path: string, value: unknown) {
  const object = structuredClone(raw) as Record<string, unknown>;
  const keys = path.split('.');
  let current = object;
  for (const key of keys.slice(0, -1))
    current = current[key] as Record<string, unknown>;
  current[keys.at(-1)!] = value;
  return object;
}

describe('exact-project gate admission contract', () => {
  it.each(['command', 'receipt-recovery'] as const)(
    'accepts %s for assigned staff without CRM/project.view or invented branch rights',
    (purpose) => {
      const value = fixture(purpose);
      expect(
        decodeUniversalProjectGateAdmission(value, expected(purpose)),
      ).toEqual(value);
      expect(value.authority.readAuthority.context.grants).toEqual([]);
    },
  );
  it('keeps a separate read-only parent identity across purpose changes', () => {
    const command = fixture();
    const recovery = fixture('receipt-recovery');
    expect(command.authority.readAuthority).toEqual(
      recovery.authority.readAuthority,
    );
    expect(command.authority.fingerprint).not.toBe(
      recovery.authority.fingerprint,
    );
    expect(recovery.authority.capabilities[0].actions).toEqual([
      'receipt:read',
    ]);
    expect(projectGateAdmissionCorrelation(command).purpose).toBe('command');
  });
  it('preserves a decimal checkpoint above JavaScript safe-integer range', () => {
    expect(
      decodeUniversalProjectGateAdmission(fixture(), expected()).snapshot.cursor
        .revision,
    ).toBe('9007199254740995');
  });
  it.each([
    ['requestId', ids.other],
    ['scope.userId', ids.other],
    ['scope.organizationId', ids.other],
    ['purpose', 'receipt-recovery'],
    ['authority.scope.userId', ids.other],
    ['authority.readAuthority.scope.organizationId', ids.other],
    ['authority.readAuthority.context.userId', ids.other],
    ['authority.readAuthority.context.entitlements', ['crm']],
    ['authority.target.projectId', ids.other],
    ['authority.target.branchId', ids.other],
    ['authority.readAuthority.target.projectIncarnation', ids.other],
    ['authority.capabilities.0.scope.projectId', ids.other],
    ['authority.readAuthority.capabilities.0.scope.branchId', ids.other],
    [
      'authority.readAuthority.capabilities.0.actions',
      ['record:read', 'projection:replace', 'draft:write'],
    ],
    [
      'authority.capabilities.0.actions',
      ['draft:read', 'draft:write', 'command:create', 'command:retry'],
    ],
    [
      'authority.capabilities.0.fields',
      ['kind', 'description', 'notes', 'projectId'],
    ],
    ['authority.access.submit', false],
    ['authority.readAuthority.epochs.staging', ids.other],
    ['authority.expiresAt', '2026-12-25T10:05:00.001Z'],
    ['authority.observedAt', '2026-12-25T10:00:01.000Z'],
    [
      'authority.readAuthority.enrollment.reviewedUntil',
      '2026-12-25T10:04:59.999Z',
    ],
    ['authority.readAuthority.enrollment.leaseSeconds', 299],
    [
      'authority.readAuthority.nextEntitlementTransitionAt',
      '2026-12-25T10:04:00.000Z',
    ],
    ['snapshot.complete', false],
    ['snapshot.deletionsAuthoritative', false],
    ['snapshot.scope', { kind: 'organization' }],
    ['snapshot.scope.projectId', ids.other],
    ['snapshot.cursor.revision', '01'],
    ['snapshot.cursor.revision', '9223372036854775808'],
    ['snapshot.cursor.revision', 2],
    ['snapshot.cursor.generation', ids.other],
    ['snapshot.floorRevision', '9223372036854775807'],
    ['snapshot.recordCount', 0],
    ['snapshot.records', []],
    ['snapshot.records.0.id', ids.other],
    ['snapshot.records.0.organization_id', ids.other],
    ['snapshot.records.0.branch_id', ids.other],
    ['snapshot.records.0.site_stage', 'handover'],
    ['snapshot.records.0.customer_phone', 'must not appear'],
    ['snapshot.records.0.name', '🙂'.repeat(5000)],
    ['extra', true],
  ])('rejects malformed, widened or mismatched %s', (path, value) => {
    expect(() =>
      decodeUniversalProjectGateAdmission(
        set(fixture(), path as string, value),
        expected(),
      ),
    ).toThrow();
  });
  it('requires an increasing finite original deadline and does not infer it from cached time', () => {
    let raw: unknown = fixture();
    raw = set(raw, 'authority.expiresAt', '2026-12-25T10:00:00.000Z');
    raw = set(
      raw,
      'authority.readAuthority.expiresAt',
      '2026-12-25T10:00:00.000Z',
    );
    expect(() =>
      decodeUniversalProjectGateAdmission(raw, expected()),
    ).toThrow();
  });
  it('accepts recovery while submission and execution are unavailable', () => {
    let raw: unknown = fixture('receipt-recovery');
    for (const path of [
      'authority.target.siteStage',
      'authority.readAuthority.target.siteStage',
      'snapshot.records.0.site_stage',
    ])
      raw = set(raw, path, 'handover');
    raw = set(raw, 'authority.access.submit', false);
    expect(
      decodeUniversalProjectGateAdmission(raw, expected('receipt-recovery'))
        .authority.access.submit,
    ).toBe(false);
  });
  it('ignores observation timestamps only for issuance-identity comparison; header/cursor/target still bind', () => {
    const first = fixture();
    let next: unknown = set(
      first,
      'authority.observedAt',
      '2026-12-25T10:00:01.000Z',
    );
    next = set(
      next,
      'authority.readAuthority.observedAt',
      '2026-12-25T10:00:01.000Z',
    );
    const decoded = decodeUniversalProjectGateAdmission(next, expected());
    expect(sameUniversalProjectGateAdmissionIdentity(first, decoded)).toBe(
      true,
    );
    expect(
      sameUniversalProjectGateAdmissionIdentity(
        first,
        decodeUniversalProjectGateAdmission(
          set(first, 'snapshot.cursor.revision', '9007199254740996'),
          expected(),
        ),
      ),
    ).toBe(false);
  });
});

describe('fixed project-gate v2 correlation', () => {
  it.each(['commit', 'receipt'] as const)(
    'preserves exact serialized original for %s',
    (mode) => {
      const raw = projectGateV2Fixture(
        mode === 'commit' ? 'command' : 'receipt-recovery',
      );
      const value = decodeUniversalProjectGateV2Request(raw, mode);
      expect(value.original.body).toBe(raw.original.body);
      expect(parseUniversalProjectGateBody(value.original.body).values).toEqual(
        {
          kind: 'security_round',
          description: '  Door check  ',
          notes: 'Raw 保留\n  end  ',
        },
      );
      expect(value.expected).not.toHaveProperty('expiresAt');
    },
  );
  it.each([
    ['origin.projectId', ids.other],
    ['origin.projectIncarnation', ids.other],
    ['expected.projectIncarnation', ids.other],
    ['expected.purpose', 'receipt-recovery'],
    ['expected.expiresAt', '2099-01-01T00:00:00.000Z'],
    ['expected.authorityFingerprint', 'x'.repeat(64)],
    ['original.operation', 'lead_edit'],
    ['original.body', '{}'],
    ['version', 1],
    ['retry', true],
  ])('rejects malformed request %s', (path, value) => {
    expect(() =>
      decodeUniversalProjectGateV2Request(
        set(projectGateV2Fixture(), path as string, value),
        'commit',
      ),
    ).toThrow();
  });
  it.each([
    { kind: 'security_round', description: '   ', notes: '' },
    { kind: 'other', description: 'Door checked', notes: '' },
    { kind: 'security_round', description: 'Door checked', notes: '\u0000' },
    { kind: 'security_round', description: 'Door checked', notes: '\ud800' },
    { kind: 'security_round', description: 'x'.repeat(1501), notes: '' },
    {
      kind: 'security_round',
      description: 'Door checked',
      notes: 'x'.repeat(3001),
    },
  ])('retains canonical raw-value validation', (values) => {
    const request = projectGateV2Fixture();
    request.original.body = JSON.stringify({
      operation: 'gate_add',
      projectId: ids.project,
      target: {},
      values,
    });
    expect(() =>
      decodeUniversalProjectGateV2Request(request, 'commit'),
    ).toThrow();
  });
  it('matches exact originals/correlation and never turns absence into noncommit proof', () => {
    const request = projectGateV2Fixture('receipt-recovery');
    const unknown = { ...request, outcome: 'unknown', receipt: null };
    expect(decodeUniversalProjectGateV2Response(unknown, request).outcome).toBe(
      'unknown',
    );
    const receipt = {
      ok: true,
      operation: 'gate_add',
      projectId: ids.project,
      entryId: ids.entry,
      submissionId: ids.submission,
    };
    const confirmed = { ...request, outcome: 'confirmed', receipt };
    expect(
      decodeUniversalProjectGateV2Response(confirmed, request).outcome,
    ).toBe('confirmed');
    for (const [path, value] of [
      ['original.body', JSON.stringify(JSON.parse(request.original.body))],
      ['origin.projectIncarnation', ids.other],
      ['expected.enrollmentGeneration', ids.other],
      ['receipt.projectId', ids.other],
      ['receipt.submissionId', ids.other],
      ['outcome', 'proven-uncommitted'],
    ] as const)
      expect(() =>
        decodeUniversalProjectGateV2Response(
          set(confirmed, path, value),
          request,
        ),
      ).toThrow();
  });
});
