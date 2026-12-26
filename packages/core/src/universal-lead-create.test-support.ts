import {
  prepareUniversalLeadCreate,
  type UniversalLeadCreateCatalog,
} from './universal-lead-create';
import {
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreateAdmissionRequest,
  type UniversalLeadCreatePurpose,
} from './universal-lead-create-admission';

export const leadCreateIds = {
  user: '11111111-1111-4111-8111-111111111111',
  org: '22222222-2222-4222-8222-222222222222',
  draft: '33333333-3333-4333-8333-333333333333',
  request: '44444444-4444-4444-8444-444444444444',
  enrollment: '55555555-5555-4555-8555-555555555555',
  source: '66666666-6666-4666-8666-666666666666',
  stage: '77777777-7777-4777-8777-777777777777',
  construction: '88888888-8888-4888-8888-888888888888',
  interior: '99999999-9999-4999-8999-999999999999',
  submission: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  lead: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  field: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
} as const;
export const leadCreateScope = {
  userId: leadCreateIds.user,
  organizationId: leadCreateIds.org,
};
export function leadCreateCatalog(): UniversalLeadCreateCatalog {
  return {
    complete: true,
    services: [
      {
        service: 'construction',
        industryId: leadCreateIds.construction,
        industryKey: 'construction',
        name: 'Construction',
      },
      {
        service: 'interior',
        industryId: leadCreateIds.interior,
        industryKey: 'interior_design',
        name: 'Interiors',
      },
    ],
    sources: [
      { id: leadCreateIds.source, version: 1, name: 'Manual', key: 'manual' },
    ],
    stages: [
      {
        id: leadCreateIds.stage,
        version: 1,
        name: 'New',
        key: 'new',
        outcome: 'open',
      },
    ],
    requirementFields: [],
  };
}
export function leadCreateRaw(
  service: 'construction' | 'interior' = 'construction',
) {
  return {
    name: '  New customer  ',
    phone: ' +91 90000 00001 ',
    email: ' customer@example.invalid ',
    location: ' Chennai ',
    pincode: '600001',
    notes: '  Exact raw note\n保留🙂  ',
    service,
    sourceId: leadCreateIds.source,
    stageId: leadCreateIds.stage,
    ...(service === 'construction'
      ? {
          construction: {
            projectType: 'residential',
            plotArea: '0100.50',
            floors: 'g1',
            builtUpArea: '',
            budget: '20 lakh',
            timeline: 'After review',
          },
        }
      : {
          interior: {
            propertyType: 'apartment',
            bhk: '2_bhk',
            scope: 'selected_work',
            selectedWork: ['modular_kitchen', 'wardrobes'],
            style: '',
            budget: '',
            timeline: '',
          },
        }),
    extraRequirements: {},
  };
}
export function leadCreateBody(
  service: 'construction' | 'interior' = 'construction',
) {
  return prepareUniversalLeadCreate(
    leadCreateRaw(service),
    leadCreateCatalog(),
  );
}
export function leadCreateAdmissionRequest(
  purpose: UniversalLeadCreatePurpose = 'command',
): UniversalLeadCreateAdmissionRequest {
  return {
    version: 1,
    requestId: leadCreateIds.request,
    scope: { ...leadCreateScope },
    ...(purpose.endsWith('directory') ? {} : { draftId: leadCreateIds.draft }),
    purpose,
  } as UniversalLeadCreateAdmissionRequest;
}
export function leadCreateAdmissionFixture(
  purpose: UniversalLeadCreatePurpose = 'command',
): UniversalLeadCreateAdmission {
  const observedAt = '2026-12-25T12:00:00.000Z';
  return {
    version: 1,
    requestId: leadCreateIds.request,
    scope: { ...leadCreateScope },
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-create-admission-v1',
      scope: { ...leadCreateScope },
      fingerprint: 'a'.repeat(64),
      readAuthority: {
        issuer: 'business-os/universal-lead-read-v2',
        scope: { ...leadCreateScope },
        context: {
          ...leadCreateScope,
          membershipId: leadCreateIds.enrollment,
          membershipStatus: 'active',
          roles: [
            { id: leadCreateIds.enrollment, name: 'Fixture', branchId: null },
          ],
          grants: [
            { permission: 'lead.view', scope: { kind: 'organization' } },
            ...(purpose === 'command' || purpose === 'draft-directory'
              ? [{ permission: 'lead.create', scope: { kind: 'organization' } }]
              : []),
          ],
          entitlements: ['crm'],
          industryKeys: ['construction', 'interior_design'],
        },
        fingerprint: 'b'.repeat(64),
        epochs: {
          authorization: 'c'.repeat(64),
          staging: leadCreateIds.enrollment,
        },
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
      createEnrollment: {
        generation: leadCreateIds.enrollment,
        reviewedUntil: '2026-12-25T13:00:00.000Z',
      },
      catalogEpoch: 'd'.repeat(64),
      ...(purpose.endsWith('directory')
        ? {}
        : {
            target: {
              draftId: leadCreateIds.draft,
              branchId: null,
              assignedTo: null,
            },
          }),
      observedAt,
      expiresAt: '2026-12-25T12:05:00.000Z',
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_create',
          scope: purpose.endsWith('directory')
            ? { kind: 'organization' }
            : { kind: 'capture', id: leadCreateIds.draft, branchId: null },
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
    catalog: purpose === 'command' ? leadCreateCatalog() : null,
  } as UniversalLeadCreateAdmission;
}
