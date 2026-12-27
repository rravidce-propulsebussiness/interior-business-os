import { describe, expect, it } from 'vitest';
import {
  decodeUniversalProjectSiteReportAdmission,
  decodeUniversalProjectSiteReportV2Request,
  decodeUniversalProjectSiteReportV2Response,
  projectSiteReportAdmissionCorrelation,
  sameUniversalProjectSiteReportAdmissionIdentity,
  type UniversalProjectSiteReportAdmission,
  type UniversalProjectSiteReportPurpose,
  type UniversalProjectSiteReportV2Response,
} from './universal-project-site-report-admission';
import {
  projectSiteReportAdmissionFixture,
  projectSiteReportCommandFixture,
  projectSiteReportIds as ids,
  projectSiteReportV2Fixture,
} from './universal-project-site-report-admission.test-support';
import { PROJECT_DAILY_REPORT_FIELDS } from './project-daily-report';

const expected = (purpose: UniversalProjectSiteReportPurpose = 'command') => ({
  version: 1 as const,
  requestId: ids.request,
  scope: { userId: ids.user, organizationId: ids.organization },
  projectId: ids.project,
  purpose,
});
function change(
  path: string,
  replacement: unknown,
  purpose: UniversalProjectSiteReportPurpose = 'command',
) {
  const value: unknown = projectSiteReportAdmissionFixture(purpose);
  const keys = path.split('.');
  let object = value as Record<string, unknown>;
  for (const key of keys.slice(0, -1))
    object = object[key] as Record<string, unknown>;
  object[keys.at(-1)!] = replacement;
  return value;
}

describe('finite report child of the exact project read parent', () => {
  it('grants only the eight raw report fields with independent report enrollment', () => {
    const value = decodeUniversalProjectSiteReportAdmission(
      projectSiteReportAdmissionFixture(),
      expected(),
    );
    expect(value.purpose).toBe('command');
    if (value.purpose === 'command') {
      expect(value.authority.capabilities[0].fields).toEqual(
        PROJECT_DAILY_REPORT_FIELDS,
      );
      expect(value.authority.reportTarget.context).toBe(ids.reportContext);
    }
    const correlation = projectSiteReportAdmissionCorrelation(value);
    expect(correlation.enrollmentGeneration).toBe(ids.reportEnrollment);
    expect(correlation.enrollmentGeneration).not.toBe(
      value.authority.readAuthority.enrollment.generation,
    );
    expect(correlation.readFingerprint).toBe(
      value.authority.readAuthority.fingerprint,
    );
  });
  it('makes recovery explicitly read-only and independent of a current report window', () => {
    const value = decodeUniversalProjectSiteReportAdmission(
      projectSiteReportAdmissionFixture('receipt-recovery'),
      expected('receipt-recovery'),
    );
    expect(value.authority.access).toEqual({ read: true, submit: false });
    expect(value.authority.reportTarget).toBeNull();
    expect(value.authority.policy).toBeNull();
    expect(value.authority.policyExpiresAt).toBeNull();
    expect(value.authority.capabilities[0].actions).toEqual(['receipt:read']);
  });
  it('allows recovery after the project leaves execution', () => {
    const value = projectSiteReportAdmissionFixture('receipt-recovery');
    value.authority.target.siteStage = 'handover';
    value.authority.readAuthority.target.siteStage = 'handover';
    expect(
      decodeUniversalProjectSiteReportAdmission(
        value,
        expected('receipt-recovery'),
      ),
    ).toEqual(value);
  });
  it.each([
    ['requestId', ids.other],
    ['scope.organizationId', ids.other],
    ['authority.scope.userId', ids.other],
    ['authority.readAuthority.scope.userId', ids.other],
    ['authority.readAuthority.context.organizationId', ids.other],
    ['authority.readAuthority.context.entitlements', []],
    ['authority.target.projectId', ids.other],
    ['authority.target.projectIncarnation', ids.other],
    ['authority.capabilities.0.scope.projectId', ids.other],
    ['authority.capabilities.0.scope.branchId', ids.other],
    ['authority.readAuthority.capabilities.0.scope.projectId', ids.other],
    ['authority.readAuthority.epochs.staging', ids.other],
    ['authority.enrollment.leaseSeconds', 301],
    ['authority.enrollment.leaseSeconds', 0],
    ['authority.enrollment.generation', 'bad'],
    ['authority.enrollment.reviewedUntil', '2026-12-25T10:04:59.000Z'],
    ['authority.expiresAt', '2026-12-25T10:05:00.001Z'],
    ['authority.expiresAt', '2026-12-25T10:00:00.000Z'],
    ['authority.observedAt', '2026-12-25T09:59:59.999Z'],
    ['authority.readAuthority.enrollment.leaseSeconds', 299],
    ['authority.readAuthority.expiresAt', '2026-12-25T10:04:59.000Z'],
    [
      'authority.readAuthority.nextEntitlementTransitionAt',
      '2026-12-25T10:04:00.000Z',
    ],
    ['authority.access.submit', false],
    ['authority.reportTarget', null],
    ['authority.policy', null],
    ['authority.policy.minDate', '2026-12-17'],
    ['authority.policyExpiresAt', '2026-12-25T10:04:59.999Z'],
    ['authority.capabilities.0.operation', 'gate_add'],
    ['authority.capabilities.0.fields', ['kind', 'description', 'notes']],
    ['authority.capabilities.0.actions', ['record:read', 'command:create']],
    ['authority.issuer', 'business-os/universal-project-gate-admission-v1'],
    ['authority.unreviewed', true],
  ])('rejects inconsistent or broadened %s', (path, replacement) => {
    expect(() =>
      decodeUniversalProjectSiteReportAdmission(
        change(String(path), replacement),
        expected(),
      ),
    ).toThrow();
  });
  it.each([
    ['authority.access.submit', true],
    ['authority.reportTarget', { context: ids.reportContext }],
    [
      'authority.policy',
      { today: '2026-12-25', minDate: '2026-12-18', maxDate: '2026-12-26' },
    ],
    ['authority.policyExpiresAt', '2026-12-26T00:00:00.000Z'],
    ['authority.capabilities.0.actions', ['command:create']],
    ['authority.capabilities.0.fields', [...PROJECT_DAILY_REPORT_FIELDS]],
  ])(
    'refuses current-write data or authority in recovery %s',
    (path, replacement) => {
      expect(() =>
        decodeUniversalProjectSiteReportAdmission(
          change(String(path), replacement, 'receipt-recovery'),
          expected('receipt-recovery'),
        ),
      ).toThrow();
    },
  );
  it('bounds the command lease at the server policy transition', () => {
    const value = projectSiteReportAdmissionFixture();
    if (value.purpose !== 'command') throw Error('Fixture');
    value.authority.expiresAt = '2026-12-25T10:02:00.000Z';
    value.authority.policyExpiresAt = value.authority.expiresAt;
    expect(
      decodeUniversalProjectSiteReportAdmission(value, expected()),
    ).toEqual(value);
  });
  it('does not accept an execution-only command in a later phase', () => {
    const value = projectSiteReportAdmissionFixture();
    value.authority.target.siteStage = 'handover';
    value.authority.readAuthority.target.siteStage = 'handover';
    expect(() =>
      decodeUniversalProjectSiteReportAdmission(value, expected()),
    ).toThrow();
  });
  it('compares both enrollment identities and report rules while ignoring only observation times', () => {
    const first = projectSiteReportAdmissionFixture();
    const later = projectSiteReportAdmissionFixture();
    later.requestId = ids.other;
    later.authority.observedAt = '2026-12-25T10:01:00.000Z';
    later.authority.expiresAt = '2026-12-25T10:06:00.000Z';
    later.authority.readAuthority.observedAt = later.authority.observedAt;
    later.authority.readAuthority.expiresAt = later.authority.expiresAt;
    expect(sameUniversalProjectSiteReportAdmissionIdentity(first, later)).toBe(
      true,
    );
    for (const [path, replacement] of [
      ['authority.enrollment.generation', ids.other],
      ['authority.readAuthority.enrollment.generation', ids.other],
      ['authority.reportTarget.context', ids.other],
      ['authority.policy.today', '2026-12-26'],
    ])
      expect(
        sameUniversalProjectSiteReportAdmissionIdentity(
          first,
          change(path!, replacement) as UniversalProjectSiteReportAdmission,
        ),
      ).toBe(false);
  });
});

describe('versioned report delivery preserves the existing original', () => {
  const response = (
    purpose: UniversalProjectSiteReportPurpose = 'command',
  ): Extract<
    UniversalProjectSiteReportV2Response,
    { outcome: 'confirmed' }
  > => ({
    ...projectSiteReportV2Fixture(purpose),
    outcome: 'confirmed' as const,
    receipt: {
      ok: true as const,
      ...projectSiteReportCommandFixture(),
      submissionId: ids.submission,
      reportId: ids.entry,
    },
  });
  it.each(['command', 'receipt-recovery'] as const)(
    'round-trips exact raw values for %s',
    (purpose) => {
      const request = projectSiteReportV2Fixture(purpose);
      expect(
        decodeUniversalProjectSiteReportV2Request(
          request,
          purpose === 'command' ? 'commit' : 'receipt',
        ),
      ).toEqual(request);
      expect(
        decodeUniversalProjectSiteReportV2Response(response(purpose), request),
      ).toEqual(response(purpose));
    },
  );
  it('recovers an older report generation and date under a current read-only proof', () => {
    const request = projectSiteReportV2Fixture('receipt-recovery');
    const old = projectSiteReportCommandFixture();
    old.target.context = ids.other;
    old.values.report_date = '2024-02-29';
    request.original.body = JSON.stringify(old, null, 2);
    const result = {
      ...request,
      outcome: 'confirmed',
      receipt: {
        ok: true,
        ...old,
        submissionId: ids.submission,
        reportId: ids.entry,
      },
    };
    expect(decodeUniversalProjectSiteReportV2Response(result, request)).toEqual(
      result,
    );
  });
  it.each(['purpose', 'project', 'incarnation', 'body', 'operation'])(
    'rejects a substituted request %s',
    (field) => {
      const input = projectSiteReportV2Fixture();
      if (field === 'purpose') input.expected.purpose = 'receipt-recovery';
      if (field === 'project') input.origin.projectId = ids.other;
      if (field === 'incarnation') input.origin.projectIncarnation = ids.other;
      if (field === 'body') input.original.body = '{}';
      const raw =
        field === 'operation'
          ? { ...input, original: { ...input.original, operation: 'gate_add' } }
          : input;
      expect(() =>
        decodeUniversalProjectSiteReportV2Request(raw, 'commit'),
      ).toThrow();
    },
  );
  it.each(['origin', 'enrollment', 'body', 'worker', 'submission'])(
    'holds a substituted response %s',
    (field) => {
      const value = response();
      if (field === 'origin') value.origin.projectIncarnation = ids.other;
      if (field === 'enrollment')
        value.expected.enrollmentGeneration = ids.other;
      if (field === 'body')
        value.original.body = JSON.stringify(projectSiteReportCommandFixture());
      if (field === 'worker') value.receipt.values.worker_count = '8';
      if (field === 'submission') value.receipt.submissionId = ids.other;
      expect(() =>
        decodeUniversalProjectSiteReportV2Response(
          value,
          projectSiteReportV2Fixture(),
        ),
      ).toThrow();
    },
  );
  it('keeps a missing receipt unknown with no proof of non-commit', () => {
    const request = projectSiteReportV2Fixture('receipt-recovery');
    expect(
      decodeUniversalProjectSiteReportV2Response(
        { ...request, outcome: 'unknown', receipt: null },
        request,
      ).outcome,
    ).toBe('unknown');
  });
});
