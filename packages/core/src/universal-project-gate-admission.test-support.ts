import {
  universalProjectGateAdmissionHttpSchema,
  projectGateAdmissionCorrelation,
  type UniversalProjectGatePurpose,
  type UniversalProjectGateV2Request,
} from './universal-project-gate-admission';

export const projectGateIds = {
  user: '11111111-1111-4111-8111-111111111111',
  organization: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  project: '55555555-5555-4555-8555-555555555555',
  other: '66666666-6666-4666-8666-666666666666',
  membership: '77777777-7777-4777-8777-777777777777',
  request: '88888888-8888-4888-8888-888888888888',
  incarnation: '99999999-9999-4999-8999-999999999999',
  enrollment: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  submission: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  entry: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
} as const;

export function projectGateAdmissionFixture(
  purpose: UniversalProjectGatePurpose = 'command',
) {
  const scope = {
    userId: projectGateIds.user,
    organizationId: projectGateIds.organization,
  };
  const target = {
    projectId: projectGateIds.project,
    branchId: null,
    projectIncarnation: projectGateIds.incarnation,
    status: 'active',
    siteStage: 'execution',
  };
  const projectScope = {
    kind: 'project',
    projectId: projectGateIds.project,
    branchId: null,
  };
  const observedAt = '2026-12-25T10:00:00.000Z';
  const expiresAt = '2026-12-25T10:05:00.000Z';
  const readAuthority = {
    issuer: 'business-os/universal-project-gate-header-read-v1',
    scope,
    context: {
      ...scope,
      membershipId: projectGateIds.membership,
      membershipStatus: 'active',
      roles: [],
      grants: [],
      entitlements: ['projects'],
      industryKeys: [],
    },
    fingerprint: 'a'.repeat(64),
    target,
    epochs: {
      authorization: 'b'.repeat(64),
      staging: projectGateIds.enrollment,
    },
    enrollment: {
      generation: projectGateIds.enrollment,
      reviewedUntil: '2026-12-25T11:00:00.000Z',
      leaseSeconds: 300,
    },
    observedAt,
    expiresAt,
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
  const capability = {
    domain: 'project',
    operation: 'gate_add',
    scope: projectScope,
  };
  return universalProjectGateAdmissionHttpSchema.parse({
    version: 1,
    requestId: projectGateIds.request,
    scope,
    purpose,
    authority: {
      issuer: 'business-os/universal-project-gate-admission-v1',
      scope,
      fingerprint: (purpose === 'command' ? 'c' : 'd').repeat(64),
      readAuthority,
      target,
      access: { read: true, submit: true },
      observedAt,
      expiresAt,
      capabilities: [
        purpose === 'command'
          ? {
              ...capability,
              actions: ['draft:read', 'draft:write', 'command:create'],
              fields: ['kind', 'description', 'notes'],
            }
          : { ...capability, actions: ['receipt:read'] },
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
        generation: projectGateIds.incarnation,
        revision: '9007199254740995',
      },
      floorRevision: '9007199254740900',
      recordCount: 1,
      records: [
        {
          id: projectGateIds.project,
          organization_id: projectGateIds.organization,
          branch_id: null,
          name: 'Assigned site',
          code: 'P-001',
          status: 'active',
          site_stage: 'execution',
        },
      ],
    },
  });
}
export function projectGateV2Fixture(
  purpose: UniversalProjectGatePurpose = 'command',
): UniversalProjectGateV2Request {
  const admission = projectGateAdmissionFixture(purpose);
  return {
    version: 2,
    original: {
      scope: admission.scope,
      id: projectGateIds.submission,
      operation: 'gate_add',
      body:
        '{ "values": { "notes": "Raw \\u4fdd\\u7559\\n  end  ", "description": "  Door check  ", "kind": "security_round" }, "target": {}, "projectId": "' +
        projectGateIds.project +
        '", "operation": "gate_add" }',
    },
    origin: {
      projectId: projectGateIds.project,
      projectIncarnation: projectGateIds.incarnation,
    },
    expected: projectGateAdmissionCorrelation(admission),
  };
}
