import type { UniversalLeadSnapshot } from '../../packages/core/src/universal-lead-snapshot';

export const leadReadFixtureIds = Object.freeze({
  user: '11111111-1111-4111-8111-111111111111',
  organization: '22222222-2222-4222-8222-222222222222',
  other: '33333333-3333-4333-8333-333333333333',
  record: '44444444-4444-4444-8444-444444444444',
  request: '55555555-5555-4555-8555-555555555555',
  membership: '66666666-6666-4666-8666-666666666666',
});

export function leadReadFixture(): UniversalLeadSnapshot {
  const id = leadReadFixtureIds;
  const scope = { userId: id.user, organizationId: id.organization };
  return {
    version: 1,
    requestId: id.request,
    scope: { ...scope },
    authority: {
      issuer: 'business-os/universal-lead-read-v1',
      scope: { ...scope },
      context: {
        ...scope,
        membershipId: id.membership,
        membershipStatus: 'active',
        roles: [{ id: id.membership, name: 'Reader', branchId: null }],
        grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
        entitlements: ['crm'],
        industryKeys: ['interior_design'],
      },
      fingerprint: 'a'.repeat(64),
      epochs: { tenant: id.record, global: id.other, staging: id.membership },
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
    },
    snapshot: {
      kind: 'snapshot',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation: id.other, revision: '9007199254740993' },
      floorRevision: '0',
      recordCount: 1,
      records: [
        {
          id: id.record,
          organization_id: id.organization,
          version: 1,
          updated_at: '2026-12-25T11:00:00.000Z',
          lead_number: 'L-1',
          name: 'Staging lead',
          phone: '',
          email: '',
          location: '',
          lifecycle: 'open',
          stage_id: id.other,
          source_id: id.other,
          assigned_to: null,
          branch_id: null,
          priority: 'normal',
          next_follow_up_at: null,
          notes: '',
        },
      ],
    },
  };
}
