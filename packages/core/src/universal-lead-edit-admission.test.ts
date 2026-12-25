import { describe, expect, it } from 'vitest';
import {
  decodeUniversalLeadEditAdmission,
  sameUniversalLeadEditAdmissionIdentity,
  type UniversalLeadEditAdmission,
  type UniversalLeadEditAdmissionPurpose,
  type UniversalLeadEditAdmissionRequest,
} from './universal-lead-edit-admission';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const leadId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const marker = '55555555-5555-4555-8555-555555555555';
const branchId = '66666666-6666-4666-8666-666666666666';
const scope = { userId, organizationId };
const observedAt = '2026-12-25T12:00:00.000Z';
function request(
  purpose: UniversalLeadEditAdmissionPurpose = 'command',
): UniversalLeadEditAdmissionRequest {
  return { version: 1, scope, leadId, requestId, purpose };
}
function response(
  purpose: UniversalLeadEditAdmissionPurpose = 'command',
): UniversalLeadEditAdmission {
  return {
    version: 1,
    requestId,
    scope,
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-edit-admission-v1',
      scope,
      fingerprint: 'a'.repeat(64),
      readAuthority: {
        issuer: 'business-os/universal-lead-read-v2',
        scope,
        context: {
          ...scope,
          membershipId: marker,
          membershipStatus: 'active',
          roles: [{ id: marker, name: 'Scoped fixture', branchId: null }],
          grants: [
            { permission: 'lead.view', scope: { kind: 'organization' } },
            ...(purpose === 'command'
              ? [{ permission: 'lead.manage', scope: { kind: 'organization' } }]
              : []),
          ],
          entitlements: ['crm'],
          industryKeys: [],
        },
        fingerprint: 'b'.repeat(64),
        epochs: { authorization: 'c'.repeat(64), staging: marker },
        observedAt,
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
      },
      editEnrollment: {
        generation: marker,
        reviewedUntil: '2026-12-25T13:00:00.000Z',
      },
      observedAt,
      expiresAt: '2026-12-25T12:05:00.000Z',
      target: { leadId, branchId, currentVersion: 7, lifecycle: 'open' },
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_edit',
          scope: { kind: 'record', id: leadId, branchId },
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
              phone: '+91 90000 00000',
              location: '  Chennai  ',
              notes: 'Line one\n保留🙂\n  End  ',
            },
          }
        : null,
  } as UniversalLeadEditAdmission;
}
function set(value: unknown, path: string, replacement: unknown) {
  const cloned = structuredClone(value) as Record<string, unknown>;
  const keys = path.split('.');
  let target = cloned;
  for (const key of keys.slice(0, -1))
    target = target[key] as Record<string, unknown>;
  target[keys.at(-1)!] = replacement;
  return cloned;
}

describe('single-lead edit admission contract', () => {
  it('preserves the exact bounded baseline and keeps the read authority unchanged', () => {
    const original = response();
    expect(decodeUniversalLeadEditAdmission(original, request())).toEqual(
      original,
    );
    expect(original.authority.readAuthority.capabilities).toEqual([
      {
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        read: true,
      },
    ]);
  });
  it('recovery has no command or baseline and allows an archived current target', () => {
    const recovery = response('receipt-recovery');
    recovery.authority.target.lifecycle = 'archived';
    recovery.authority.target.currentVersion = 2147483647;
    const parsed = decodeUniversalLeadEditAdmission(
      recovery,
      request('receipt-recovery'),
    );
    expect(parsed.baseline).toBeNull();
    expect(parsed.authority.capabilities[0]).toEqual({
      domain: 'lead',
      operation: 'lead_edit',
      scope: { kind: 'record', id: leadId, branchId },
      actions: ['receipt:read'],
    });
    expect(parsed.authority.capabilities[0]).not.toHaveProperty('baseVersion');
  });
  it.each([
    ['scope.userId', branchId],
    ['authority.scope.organizationId', branchId],
    ['requestId', branchId],
    ['purpose', 'receipt-recovery'],
    ['authority.issuer', 'business-os/universal-lead-read-v2'],
    ['authority.target.leadId', branchId],
    ['authority.target.branchId', null],
    ['authority.target.currentVersion', 8],
    ['authority.target.lifecycle', 'archived'],
    ['authority.capabilities.0.scope.kind', 'organization'],
    ['authority.capabilities.0.scope.id', branchId],
    ['authority.capabilities.0.actions', ['receipt:read']],
    [
      'authority.capabilities.0.actions',
      ['draft:read', 'draft:write', 'draft:recover', 'command:create'],
    ],
    ['authority.capabilities.0.baseVersion', 8],
    ['authority.capabilities.0.fields', ['name', 'phone', 'notes']],
    ['authority.capabilities.0.extra', true],
    ['baseline.leadId', branchId],
    ['baseline.baseVersion', 8],
    ['baseline.fields.name', ' '.repeat(4)],
    ['baseline.fields.name', 'x'.repeat(121)],
    ['baseline.fields.phone', 'x'.repeat(33)],
    ['baseline.fields.location', 'x'.repeat(201)],
    ['baseline.fields.notes', 'x'.repeat(2001)],
    ['baseline.fields.notes', '\u0000'],
    ['baseline.fields.notes', '\ud800'],
    ['baseline.fields.email', 'additional@example.invalid'],
    ['authority.observedAt', '2026-12-25T11:59:59.000Z'],
    ['authority.expiresAt', observedAt],
    ['authority.expiresAt', '2026-12-25T12:05:00.001Z'],
    ['authority.editEnrollment.reviewedUntil', '2026-12-25T12:04:59.999Z'],
    [
      'authority.editEnrollment.generation',
      'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    ],
    ['authority.readAuthority.expiresAt', '2026-12-25T12:04:59.999Z'],
    [
      'authority.readAuthority.context.grants',
      [{ permission: 'lead.view', scope: { kind: 'organization' } }],
    ],
    ['authority.readAuthority.context.entitlements', []],
    ['authority.readAuthority.context.userId', branchId],
  ])('rejects mismatched or widened %s', (path, replacement) => {
    expect(() =>
      decodeUniversalLeadEditAdmission(
        set(response(), path, replacement),
        request(),
      ),
    ).toThrow();
  });
  it('does not promote a branch-only manage grant to organization write scope', () => {
    const raw = response();
    raw.authority.readAuthority.context.grants[1] = {
      permission: 'lead.manage',
      scope: { kind: 'branch', branchId },
    };
    expect(() => decodeUniversalLeadEditAdmission(raw, request())).toThrow();
  });
  it('rejects added baseline fields and command rights in a recovery response', () => {
    expect(() =>
      decodeUniversalLeadEditAdmission(
        set(response('receipt-recovery'), 'baseline', response().baseline),
        request('receipt-recovery'),
      ),
    ).toThrow();
    expect(() =>
      decodeUniversalLeadEditAdmission(
        set(
          response('receipt-recovery'),
          'authority.capabilities.0.baseVersion',
          1,
        ),
        request('receipt-recovery'),
      ),
    ).toThrow();
  });
  it('accepts Unicode scalar limits without stripping whitespace or reconstructing text', () => {
    const raw = response();
    if (raw.purpose !== 'command') throw new Error('Fixture');
    raw.baseline.fields.notes = '🙂'.repeat(2000);
    expect(decodeUniversalLeadEditAdmission(raw, request())).toEqual(raw);
  });
  it('bounds the entire response before parsing and rejects missing input', () => {
    expect(() =>
      decodeUniversalLeadEditAdmission(
        { large: 'x'.repeat(262145) },
        request(),
      ),
    ).toThrow();
    expect(() =>
      decodeUniversalLeadEditAdmission(undefined, request()),
    ).toThrow();
  });
});

describe('complete issuance identity comparison', () => {
  it('allows a later observation without replacing the original expiry', () => {
    const original = response();
    const latest = response();
    latest.authority.observedAt = latest.authority.readAuthority.observedAt =
      '2026-12-25T12:00:01.000Z';
    latest.authority.expiresAt = '2026-12-25T12:05:01.000Z';
    latest.authority.readAuthority.expiresAt = '2026-12-25T12:15:01.000Z';
    expect(sameUniversalLeadEditAdmissionIdentity(original, latest)).toBe(true);
    expect(original.authority.expiresAt).toBe('2026-12-25T12:05:00.000Z');
  });
  it.each([
    ['authority.fingerprint', 'd'.repeat(64)],
    ['authority.editEnrollment.generation', branchId],
    ['authority.editEnrollment.reviewedUntil', '2026-12-25T14:00:00.000Z'],
    ['authority.target.currentVersion', 8],
    ['authority.target.branchId', null],
    ['authority.target.lifecycle', 'lost'],
    ['baseline.fields.notes', 'Changed at same version'],
    ['authority.readAuthority.epochs.authorization', 'd'.repeat(64)],
    ['authority.readAuthority.context.roles.0.name', 'Changed context'],
  ])(
    'detects changed %s even if the fingerprint is unchanged',
    (path, value) => {
      expect(
        sameUniversalLeadEditAdmissionIdentity(
          response(),
          set(response(), path, value) as UniversalLeadEditAdmission,
        ),
      ).toBe(false);
    },
  );
});
