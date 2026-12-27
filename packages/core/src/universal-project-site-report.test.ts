import { describe, expect, it } from 'vitest';
import {
  decodeProjectSiteReportDatabaseReceipt,
  decodeUniversalSiteReportRequest,
  decodeUniversalSiteReportResponse,
  parseUniversalSiteReportBody,
} from './universal-project-site-report';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const context = '55555555-5555-4555-8555-555555555555';
const reportId = '66666666-6666-4666-8666-666666666666';
const other = '77777777-7777-4777-8777-777777777777';
function command() {
  return {
    operation: 'site_report' as const,
    projectId,
    target: { context },
    values: {
      report_date: '2024-02-29',
      worker_count: ' \t+0008\n',
      completed_work: '  Complete the brick wall 🧱\n  ',
      tomorrow_plan: '  Prepare the next floor  ',
      tomorrow_workers: '',
      blockers: '  Rain\n',
      checks_done: 'Rebar inspected',
      checks_required: '  Curing check ',
    },
  };
}
function request() {
  return {
    version: 1 as const,
    original: {
      scope: { userId, organizationId },
      id: submissionId,
      operation: 'site_report' as const,
      body: JSON.stringify(command(), null, 2),
    },
  };
}
function databaseReceipt() {
  return {
    organization_id: organizationId,
    project_id: projectId,
    submission_id: submissionId,
    report_id: reportId,
    target: command().target,
    values: command().values,
  };
}
function confirmation() {
  return {
    version: 1 as const,
    original: request().original,
    outcome: 'confirmed' as const,
    receipt: decodeProjectSiteReportDatabaseReceipt(
      databaseReceipt(),
      organizationId,
      submissionId,
      command(),
    ),
  };
}
describe('portable exact daily-report boundary', () => {
  it('retains body whitespace and all eight raw strings across the canonical receipt', () => {
    expect(decodeUniversalSiteReportRequest(request())).toEqual(request());
    expect(parseUniversalSiteReportBody(request().original.body)).toEqual(
      command(),
    );
    const response = decodeUniversalSiteReportResponse(
      confirmation(),
      request(),
    );
    expect(response).toEqual(confirmation());
    if (response.outcome === 'confirmed')
      expect(response.receipt.values).toEqual(command().values);
  });
  it('accepts historical receipt data with an aged report date without a current-day gate', () => {
    expect(
      decodeUniversalSiteReportResponse(confirmation(), request()).outcome,
    ).toBe('confirmed');
  });
  it('retains a missing receipt as unknown', () => {
    expect(
      decodeUniversalSiteReportResponse(
        { ...confirmation(), outcome: 'unknown', receipt: null },
        request(),
      ).outcome,
    ).toBe('unknown');
  });
  it.each([
    { organization_id: other },
    { project_id: other },
    { submission_id: other },
    { target: { context: other } },
    { report_id: 'bad' },
    { extra: true },
    { values: { ...command().values, worker_count: '8' } },
    { values: { ...command().values, tomorrow_workers: '0' } },
    {
      values: {
        ...command().values,
        completed_work: command().values.completed_work.trim(),
      },
    },
  ])('refuses a changed database receipt %#', (patch) => {
    expect(() =>
      decodeProjectSiteReportDatabaseReceipt(
        { ...databaseReceipt(), ...patch },
        organizationId,
        submissionId,
        command(),
      ),
    ).toThrow();
  });
  it.each([
    { id: other },
    { scope: { userId: other, organizationId } },
    { scope: { userId, organizationId: other } },
    { body: JSON.stringify(command()) },
    { operation: 'report_add' },
  ])('refuses a mismatched HTTP original %#', (patch) => {
    expect(() =>
      decodeUniversalSiteReportResponse(
        { ...confirmation(), original: { ...request().original, ...patch } },
        request(),
      ),
    ).toThrow();
  });
  it.each([
    { submissionId: other },
    { projectId: other },
    { target: { context: other } },
    { values: { ...command().values, checks_done: 'Another check' } },
    { extra: true },
  ])('refuses a changed HTTP receipt %#', (patch) => {
    expect(() =>
      decodeUniversalSiteReportResponse(
        { ...confirmation(), receipt: { ...confirmation().receipt, ...patch } },
        request(),
      ),
    ).toThrow();
  });
  it.each([
    '',
    '{}',
    'null',
    '{',
    JSON.stringify({ ...command(), operation: 'report_add' }),
  ])('rejects invalid command body %s', (body) => {
    expect(() =>
      decodeUniversalSiteReportRequest({
        ...request(),
        original: { ...request().original, body },
      }),
    ).toThrow();
  });
  it('bounds raw strings in UTF-16 code units before materialization', () => {
    const body = JSON.stringify({
      ...command(),
      values: { ...command().values, blockers: 'a'.repeat(65536) },
    });
    expect(() => parseUniversalSiteReportBody(body)).toThrow();
  });
  it('does not transform a raw worker count to a number', () => {
    const value = command();
    expect(() =>
      parseUniversalSiteReportBody(
        JSON.stringify({
          ...value,
          values: { ...value.values, worker_count: 8 },
        }),
      ),
    ).toThrow();
  });
});
