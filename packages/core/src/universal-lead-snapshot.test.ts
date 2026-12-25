import { describe, expect, it } from 'vitest';
import {
  leadReadFixture,
  leadReadFixtureIds as ids,
} from '../../../tests/fixtures/universal-lead-snapshot';
import {
  decodeUniversalLeadSnapshot,
  type UniversalLeadSnapshot,
} from './universal-lead-snapshot';

const scope = { userId: ids.user, organizationId: ids.organization };
function decode(value: unknown) {
  return decodeUniversalLeadSnapshot(value, scope, ids.request);
}

describe('portable complete lead snapshot contract', () => {
  it('keeps the original issuer deadline, exact root rows and bigint cursor strings', () => {
    const result = decode(leadReadFixture());
    expect(result.authority.expiresAt).toBe('2026-12-25T12:15:00.000Z');
    expect(result.snapshot.cursor.revision).toBe('9007199254740993');
    expect(result.snapshot.records[0]?.name).toBe('Staging lead');
    expect(result.authority.capabilities).toEqual([
      {
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        read: true,
      },
    ]);
  });
  const invalid: [string, (value: UniversalLeadSnapshot) => unknown][] = [
    ['request correlation', (f) => ({ ...f, requestId: ids.other })],
    [
      'response user',
      (f) => ({ ...f, scope: { ...f.scope, userId: ids.other } }),
    ],
    [
      'authority company',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          scope: { ...f.scope, organizationId: ids.other },
        },
      }),
    ],
    [
      'context actor',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          context: { ...f.authority.context, userId: ids.other },
        },
      }),
    ],
    [
      'inactive membership',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          context: { ...f.authority.context, membershipStatus: 'revoked' },
        },
      }),
    ],
    [
      'missing CRM entitlement',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          context: { ...f.authority.context, entitlements: [] },
        },
      }),
    ],
    [
      'branch-only grant',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          context: {
            ...f.authority.context,
            grants: [
              {
                permission: 'lead.view',
                scope: { kind: 'branch', branchId: ids.other },
              },
            ],
          },
        },
      }),
    ],
    [
      'different permission',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          context: {
            ...f.authority.context,
            grants: [
              { permission: 'project.view', scope: { kind: 'organization' } },
            ],
          },
        },
      }),
    ],
    [
      'unknown capability',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          capabilities: [{ ...f.authority.capabilities[0], write: true }],
        },
      }),
    ],
    [
      'extra capability',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          capabilities: [
            ...f.authority.capabilities,
            f.authority.capabilities[0],
          ],
        },
      }),
    ],
    [
      'different projection',
      (f) => ({
        ...f,
        snapshot: { ...f.snapshot, projection: 'lead-enriched-v1' },
      }),
    ],
    [
      'incomplete page',
      (f) => ({ ...f, snapshot: { ...f.snapshot, complete: false } }),
    ],
    [
      'missing deletion proof',
      (f) => ({
        ...f,
        snapshot: { ...f.snapshot, deletionsAuthoritative: false },
      }),
    ],
    [
      'wrong count',
      (f) => ({ ...f, snapshot: { ...f.snapshot, recordCount: 2 } }),
    ],
    [
      'cross-company row',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          records: [{ ...f.snapshot.records[0], organization_id: ids.other }],
        },
      }),
    ],
    [
      'duplicate row',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          recordCount: 2,
          records: [f.snapshot.records[0], f.snapshot.records[0]],
        },
      }),
    ],
    [
      'unordered rows',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          recordCount: 2,
          records: [
            f.snapshot.records[0],
            { ...f.snapshot.records[0], id: ids.other },
          ],
        },
      }),
    ],
    [
      'numeric revision',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          cursor: { ...f.snapshot.cursor, revision: 9007199254740992 },
        },
      }),
    ],
    [
      'noncanonical revision',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          cursor: { ...f.snapshot.cursor, revision: '01' },
        },
      }),
    ],
    [
      'bigint overflow',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          cursor: { ...f.snapshot.cursor, revision: '9223372036854775808' },
        },
      }),
    ],
    [
      'floor beyond head',
      (f) => ({
        ...f,
        snapshot: { ...f.snapshot, floorRevision: '9007199254740994' },
      }),
    ],
    [
      'deadline before observation',
      (f) => ({
        ...f,
        authority: { ...f.authority, expiresAt: f.authority.observedAt },
      }),
    ],
    [
      'deadline exceeds policy maximum',
      (f) => ({
        ...f,
        authority: { ...f.authority, expiresAt: '2026-12-26T12:00:00.001Z' },
      }),
    ],
    [
      'deadline after entitlement transition',
      (f) => ({
        ...f,
        authority: {
          ...f.authority,
          nextEntitlementTransitionAt: '2026-12-25T12:14:59.000Z',
        },
      }),
    ],
    [
      'oversized UTF-8 row',
      (f) => ({
        ...f,
        snapshot: {
          ...f.snapshot,
          records: [{ ...f.snapshot.records[0], notes: 'న'.repeat(23000) }],
        },
      }),
    ],
    ['oversized response', (f) => ({ ...f, ignored: 'x'.repeat(2097152) })],
    ['unexpected root metadata', (f) => ({ ...f, persistedLease: true })],
  ];
  it.each(invalid)('rejects %s before admission', (_label, mutate) => {
    expect(() => decode(mutate(leadReadFixture()))).toThrow(
      'Invalid universal lead snapshot',
    );
  });
  it('accepts a complete authoritative empty set', () => {
    const fixture = leadReadFixture();
    fixture.snapshot.records = [];
    fixture.snapshot.recordCount = 0;
    expect(decode(fixture).snapshot.records).toEqual([]);
  });
});
