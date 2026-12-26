import { describe, expect, it } from 'vitest';
import {
  canEditProjectDailyReport,
  canSubmitProjectDailyReport,
  projectDailyReportCommand,
  projectDailyReportIndex,
  sameProjectDailyReportForm,
  selectProjectDailyReport,
} from './project-daily-report-model';
import {
  doneView,
  form,
  nativeView,
  other,
  policy,
  projectId,
  provider,
  target,
} from './project-daily-report.test-fixtures';
import { newProjectDailyReportForm } from './project-daily-report-schema';
import { PROJECT_DAILY_REPORT_FIELDS } from './project-daily-report-types';

const select = (props = provider()) =>
  selectProjectDailyReport(projectDailyReportIndex(props), projectId);
describe('daily report current authority and exact raw values', () => {
  it('selects the exact project source without deriving write permission from labels or ordinary report edits', () => {
    const selected = select();
    expect(selected).toMatchObject({ projectId, target, policy, submit: true });
    expect(
      selectProjectDailyReport(projectDailyReportIndex(provider()), other),
    ).toBeNull();
    expect(
      select({ ...provider(), projectTitle: 'Renamed project' })?.scope,
    ).toBe(selected?.scope);
    expect(canEditProjectDailyReport(nativeView(), selected)).toBe(true);
    expect(canSubmitProjectDailyReport(nativeView(), selected, form())).toBe(
      true,
    );
  });
  it('retains a complete read-only grant when the reporting state disappears but current policy is valid', () => {
    const index = projectDailyReportIndex({
      ...provider(),
      access: { schemaVersion: 1, complete: true, submit: false },
      target: null,
    });
    expect(index?.access).toEqual({
      schemaVersion: 1,
      complete: true,
      submit: false,
    });
    expect(index?.policy).toEqual(policy);
    expect(selectProjectDailyReport(index, projectId)).toBeNull();
  });
  it.each([
    { access: undefined },
    { access: { schemaVersion: 1, complete: false, submit: true } },
    { access: { schemaVersion: 2, complete: true, submit: true } },
    { target: null },
    { target: { context: 'not-a-generation' } },
    { target: { context: target.context, version: 1 } },
    { policy: null },
    { policy: { ...policy, minDate: '2026-12-17' } },
    { policy: { ...policy, maxDate: '2026-12-25' } },
  ])('fails closed on incomplete or incoherent source %#', (patch) => {
    const index = projectDailyReportIndex({
      ...provider(),
      ...patch,
    } as Parameters<typeof projectDailyReportIndex>[0]);
    expect(index?.access).toBeNull();
    expect(selectProjectDailyReport(index, projectId)).toBeNull();
  });
  it('uses a display-only fallback for invalid project labels instead of changing current authority', () => {
    const original = select();
    const index = projectDailyReportIndex({
      ...provider(),
      projectTitle: '\u0000',
    });
    expect(index?.projectTitle).toBe(projectId);
    expect(selectProjectDailyReport(index, projectId)?.scope).toBe(
      original?.scope,
    );
  });
  it('preserves all eight original strings, including signed padded counts and an unspecified tomorrow count', () => {
    const values = form();
    const command = projectDailyReportCommand(projectId, target, values);
    expect(command?.values).toEqual(values);
    expect(command?.values.worker_count).toBe('  +005 ');
    expect(command?.values.tomorrow_workers).toBe('');
    expect(command?.values.completed_work).toBe(
      '  Installed first floor beams  ',
    );
    expect(newProjectDailyReportForm(policy)).toEqual({
      report_date: policy.today,
      worker_count: '0',
      completed_work: '',
      tomorrow_plan: '',
      tomorrow_workers: '',
      blockers: '',
      checks_done: '',
      checks_required: '',
    });
    expect(newProjectDailyReportForm(null).report_date).toBe('');
  });
  it.each(PROJECT_DAILY_REPORT_FIELDS)(
    'does not queue an older saved %s value while a newer raw value is visible',
    (field) => {
      const visible = { ...form(), [field]: form()[field] + ' ' };
      expect(sameProjectDailyReportForm(form(), visible)).toBe(false);
      expect(canSubmitProjectDailyReport(nativeView(), select(), visible)).toBe(
        false,
      );
    },
  );
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'does not edit or submit an immutable %s original',
    (status) => {
      const view =
        status === 'done'
          ? doneView()
          : { ...nativeView(), status, canSave: false, canSubmit: false };
      expect(canEditProjectDailyReport(view, select())).toBe(false);
      expect(canSubmitProjectDailyReport(view, select(), form())).toBe(false);
    },
  );
  it('keeps a now-aged report editable but does not allow a fresh queue outside server policy', () => {
    const values = { ...form(), report_date: '2026-12-15' };
    const view = { ...nativeView(), values, canSubmit: false };
    expect(
      projectDailyReportCommand(projectId, target, values)?.values,
    ).toEqual(values);
    expect(canEditProjectDailyReport(view, select())).toBe(true);
    expect(canSubmitProjectDailyReport(view, select(), values)).toBe(false);
  });
  it.each([
    { currentTarget: null },
    { currentTarget: { context: other } },
    { target: { context: other } },
    { conflict: true },
    { canSave: false },
    {
      policy: {
        today: '2026-12-24',
        minDate: '2026-12-17',
        maxDate: '2026-12-25',
      },
    },
  ])('holds a changed native source %#', (patch) => {
    expect(
      canEditProjectDailyReport({ ...nativeView(), ...patch }, select()),
    ).toBe(false);
  });
  it('does not infer queue permission from a valid-looking form or retained native access alone', () => {
    expect(
      canSubmitProjectDailyReport(
        { ...nativeView(), canSubmit: false },
        select(),
        form(),
      ),
    ).toBe(false);
    expect(
      canSubmitProjectDailyReport(
        nativeView(),
        select({
          ...provider(),
          access: { schemaVersion: 1, complete: true, submit: false },
        }),
        form(),
      ),
    ).toBe(false);
  });
});
