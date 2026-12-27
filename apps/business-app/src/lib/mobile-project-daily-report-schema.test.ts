import { describe, expect, it } from 'vitest';
import {
  newProjectDailyReportForm,
  projectDailyReportCommandSchema,
  projectDailyReportFormSchema,
  projectDailyReportInputFits,
  projectDailyReportPolicySchema,
  projectDailyReportReceiptSchema,
  projectDailyReportWorkers,
  validateProjectDailyReportSubmission,
} from '../app/dashboard/projects/project-daily-report-schema';
import {
  reportCommand,
  reportId,
  reportPolicy,
  reportSubmission,
} from './mobile-project-daily-report-fixtures';
describe('exact daily-report input and original receipt semantics', () => {
  it('retains every raw field including signed padded counts and unknown tomorrow workers', () => {
    const original = reportCommand();
    expect(projectDailyReportCommandSchema.parse(original)).toEqual(original);
    expect(
      validateProjectDailyReportSubmission(original.values, reportPolicy),
    ).toEqual(original.values);
    expect(newProjectDailyReportForm(reportPolicy)).toEqual({
      report_date: reportPolicy.today,
      worker_count: '0',
      completed_work: '',
      tomorrow_plan: '',
      tomorrow_workers: '',
      blockers: '',
      checks_done: '',
      checks_required: '',
    });
    expect(newProjectDailyReportForm(null).report_date).toBe('');
    expect(newProjectDailyReportForm().report_date).toBe('');
  });
  it.each(['0', '-0', '+0001', '10000', ' \t\n\v\f\r+0005\t '])(
    'matches canonical int4 spelling without transforming %j',
    (raw) => {
      const values = {
        ...reportCommand().values,
        worker_count: raw,
        tomorrow_workers: raw,
      };
      expect(projectDailyReportWorkers(raw)).toBe(Number(raw));
      expect(validateProjectDailyReportSubmission(values)).toEqual(values);
    },
  );
  it.each([
    '',
    ' ',
    '1.0',
    '1e2',
    '0x10',
    '-1',
    '10001',
    '2147483648',
    '1_000',
    '+ 1',
    '\u00a01',
  ])('holds invalid current worker spelling %j', (raw) => {
    const values = { ...reportCommand().values, worker_count: raw };
    expect(projectDailyReportFormSchema.parse(values)).toEqual(values);
    expect(() => validateProjectDailyReportSubmission(values)).toThrow();
  });
  it('distinguishes exact empty tomorrow workers from zero and whitespace', () => {
    for (const raw of ['', '0'])
      expect(
        validateProjectDailyReportSubmission({
          ...reportCommand().values,
          tomorrow_workers: raw,
        }).tomorrow_workers,
      ).toBe(raw);
    expect(() =>
      validateProjectDailyReportSubmission({
        ...reportCommand().values,
        tomorrow_workers: ' ',
      }),
    ).toThrow();
  });
  it.each([
    '2026-02-30',
    '2026-02-29',
    '0000-01-01',
    'today',
    '2026-2-03',
    '2026-12-23T00:00:00Z',
  ])('retains but does not dispatch invalid raw date %s', (raw) => {
    const values = { ...reportCommand().values, report_date: raw };
    expect(projectDailyReportFormSchema.parse(values)).toEqual(values);
    expect(() => validateProjectDailyReportSubmission(values)).toThrow();
  });
  it('allows calendar-valid historical receipt recovery separately from fresh server date policy', () => {
    const command = reportCommand();
    command.values.report_date = '2024-02-29';
    expect(projectDailyReportCommandSchema.parse(command)).toEqual(command);
    expect(
      projectDailyReportReceiptSchema.parse({
        ...command,
        ok: true,
        submissionId: reportSubmission,
        reportId,
      }),
    ).toMatchObject({ values: command.values });
    expect(() =>
      validateProjectDailyReportSubmission(command.values, reportPolicy),
    ).toThrow(/outside/);
    expect(() =>
      validateProjectDailyReportSubmission(command.values, null),
    ).toThrow(/outside/);
  });
  it('accepts both server date boundaries without replacing a saved date', () => {
    for (const date of [reportPolicy.minDate, reportPolicy.maxDate])
      expect(
        validateProjectDailyReportSubmission(
          { ...reportCommand().values, report_date: date },
          reportPolicy,
        ).report_date,
      ).toBe(date);
    for (const date of ['2026-12-15', '2026-12-25'])
      expect(() =>
        validateProjectDailyReportSubmission(
          { ...reportCommand().values, report_date: date },
          reportPolicy,
        ),
      ).toThrow();
    expect(
      projectDailyReportPolicySchema.safeParse({
        ...reportPolicy,
        minDate: '2026-12-15',
      }).success,
    ).toBe(false);
  });
  it('checks Unicode code points and only canonical ASCII outer space trimming', () => {
    const values = {
      ...reportCommand().values,
      completed_work: '  🏗🏗🏗🏗🏗  ',
      tomorrow_plan: '\u00a0abcd',
    };
    expect(validateProjectDailyReportSubmission(values)).toEqual(values);
    expect(() =>
      validateProjectDailyReportSubmission({
        ...values,
        completed_work: '  abcd  ',
      }),
    ).toThrow();
    expect(() =>
      validateProjectDailyReportSubmission({
        ...values,
        checks_done: '🏗'.repeat(3001),
      }),
    ).toThrow();
  });
  it.each(['\0', '\ud800', '\udfff'])(
    'holds invalid PostgreSQL text %#',
    (raw) => {
      const values = { ...reportCommand().values, blockers: raw };
      expect(projectDailyReportFormSchema.parse(values)).toEqual(values);
      expect(projectDailyReportInputFits(values)).toBe(false);
      expect(() => validateProjectDailyReportSubmission(values)).toThrow();
    },
  );
  it('matches the exact eight-field JSONB 16000 byte budget including structural spaces', () => {
    const values = {
      ...reportCommand().values,
      completed_work: 'a'.repeat(5000),
      tomorrow_plan: 'b'.repeat(3000),
      blockers: 'c'.repeat(2000),
      checks_done: 'd'.repeat(3000),
      checks_required: '',
    };
    const bytes =
      new TextEncoder().encode(JSON.stringify(values)).byteLength + 15;
    values.checks_required = 'e'.repeat(16000 - bytes);
    expect(projectDailyReportInputFits(values)).toBe(true);
    expect(validateProjectDailyReportSubmission(values)).toEqual(values);
    expect(
      projectDailyReportInputFits({
        ...values,
        checks_required: values.checks_required + 'x',
      }),
    ).toBe(false);
    expect(() =>
      validateProjectDailyReportSubmission({
        ...values,
        checks_required: values.checks_required + 'x',
      }),
    ).toThrow();
  });
  it('counts UTF8 and JSON escapes rather than JavaScript string length', () => {
    const values = {
      ...reportCommand().values,
      completed_work: '🏗'.repeat(4000),
    };
    expect(projectDailyReportInputFits(values)).toBe(false);
    expect(
      validateProjectDailyReportSubmission({
        ...values,
        completed_work: '🏗'.repeat(500),
        blockers: 'line\n"quote"\\slash',
      }).blockers,
    ).toBe('line\n"quote"\\slash');
  });
  it.each(['field', 'source', 'count', 'operation'])(
    'rejects alternate or broadened wire %s',
    (kind) => {
      const command = reportCommand();
      const input =
        kind === 'field'
          ? { ...command, values: { ...command.values, photo: 'injected' } }
          : kind === 'source'
            ? { ...command, target: { ...command.target, version: 1 } }
            : kind === 'count'
              ? { ...command, values: { ...command.values, worker_count: 5 } }
              : { ...command, operation: 'report_add' };
      expect(projectDailyReportCommandSchema.safeParse(input).success).toBe(
        false,
      );
    },
  );
});
