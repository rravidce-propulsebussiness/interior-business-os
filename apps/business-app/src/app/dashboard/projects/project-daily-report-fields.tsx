'use client';

import type { ProjectDailyReportForm } from './project-daily-report-types';

type Field = keyof ProjectDailyReportForm;
const details: Record<
  Field,
  { label: string; rows?: number; placeholder?: string }
> = {
  report_date: { label: 'Work date' },
  worker_count: { label: 'Workers on site' },
  completed_work: {
    label: "Today's completed work",
    rows: 3,
    placeholder: 'Example: Column reinforcement, 12 columns completed',
  },
  tomorrow_plan: {
    label: 'Next work plan',
    rows: 3,
    placeholder:
      'What should happen next? Example: Begin shuttering and vertical-alignment check',
  },
  tomorrow_workers: { label: 'Workers needed tomorrow' },
  blockers: { label: 'Blockers / delays', placeholder: 'Optional' },
  checks_done: { label: 'Checks completed', rows: 2 },
  checks_required: { label: 'Checks required', rows: 2 },
};
/** Both surfaces use the original eight labels and field layout. Native raw
 * number/date inputs stay textual so an incomplete value survives navigation. */
export function ProjectDailyReportFields({
  values,
  defaultDate,
  disabled = false,
  readOnly = false,
  change,
}: {
  values?: ProjectDailyReportForm | undefined;
  defaultDate?: string | undefined;
  disabled?: boolean;
  readOnly?: boolean;
  change?: ((patch: Partial<ProjectDailyReportForm>) => void) | undefined;
}) {
  const field = (key: Field) => {
    const detail = details[key];
    if (readOnly)
      return (
        <div>
          <strong>{detail.label}</strong>
          <p style={{ whiteSpace: 'pre-wrap' }}>
            {values?.[key] ||
              (key === 'tomorrow_workers' ? 'Not specified' : 'Not entered')}
          </p>
        </div>
      );
    const native = values !== undefined;
    const common = {
      name: key,
      'aria-label': detail.label,
      disabled,
      ...(native
        ? {
            value: values[key],
            onChange: (event: { target: { value: string } }) =>
              change?.({ [key]: event.target.value }),
          }
        : {}),
      ...(detail.placeholder ? { placeholder: detail.placeholder } : {}),
    };
    const required = key === 'completed_work' || key === 'tomorrow_plan';
    return (
      <label>
        {detail.label}
        {detail.rows ? (
          <textarea
            {...common}
            rows={detail.rows}
            {...(native
              ? { maxLength: 16000 }
              : required
                ? { required: true, minLength: 5 }
                : {})}
          />
        ) : key === 'report_date' ? (
          <input
            {...common}
            {...(native
              ? {
                  type: 'text',
                  inputMode: 'numeric',
                  placeholder: 'YYYY-MM-DD',
                  maxLength: 128,
                }
              : {
                  type: 'date',
                  required: true,
                  max: defaultDate,
                  defaultValue: defaultDate,
                })}
          />
        ) : key === 'worker_count' || key === 'tomorrow_workers' ? (
          <input
            {...common}
            {...(native
              ? { type: 'text', inputMode: 'numeric', maxLength: 128 }
              : {
                  type: 'number',
                  min: '0',
                  max: '10000',
                  ...(key === 'worker_count'
                    ? { defaultValue: '0', required: true }
                    : {}),
                })}
          />
        ) : (
          <input {...common} maxLength={native ? 16000 : 2000} />
        )}
      </label>
    );
  };
  return (
    <>
      <div className="pv2-two">
        {field('report_date')}
        {field('worker_count')}
      </div>
      {field('completed_work')}
      {field('tomorrow_plan')}
      <div className="pv2-two">
        {field('tomorrow_workers')}
        {field('blockers')}
      </div>
      <div className="pv2-two">
        {field('checks_done')}
        {field('checks_required')}
      </div>
    </>
  );
}
