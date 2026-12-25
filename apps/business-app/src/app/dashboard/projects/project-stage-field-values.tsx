'use client';
import type { ProjectStageFieldForm } from './project-stage-field-types';
export function projectStageFieldActionLabel(action: string): string {
  return (
    (
      {
        start: 'Start work',
        pause: 'Pause work',
        resume: 'Resume work',
        measure: 'Record measurements',
        complete: 'Complete work',
        reopen: 'Reopen item',
        assign: 'Assign engineer or crew',
        skip: 'Mark not applicable',
        add_optional: 'Add optional work',
        done: 'Complete field item',
        failed: 'Record failed field check',
      } as Record<string, string>
    )[action] ?? 'No action selected'
  );
}
const fields = [
  ['userId', 'Assigned engineer'],
  ['crew', 'Crew'],
  ['reason', 'Change reason'],
  ['changeOrderId', 'Approved change order'],
  ['title', 'Optional work title'],
] as const;
export function ProjectStageFieldRawValues({
  values,
}: {
  values: ProjectStageFieldForm;
}) {
  return (
    <dl className="pv2-detail-grid">
      <dt>Original action</dt>
      <dd>{values.action || 'No action selected'}</dd>
      <dt>Work note</dt>
      <dd style={{ whiteSpace: 'pre-wrap' }}>
        {values.note || 'No note entered'}
      </dd>
      <dt>Measurements</dt>
      <dd>
        {values.measurements.length ? (
          <ul>
            {values.measurements.map((row, i) => (
              <li key={i} style={{ whiteSpace: 'pre-wrap' }}>
                {row.label} · {row.value} · {row.unit}
              </li>
            ))}
          </ul>
        ) : (
          'No measurements entered'
        )}
      </dd>
      {fields.map(([key, label]) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd style={{ whiteSpace: 'pre-wrap' }}>
            {values[key] || 'No value entered'}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function ProjectStageFieldExtraFields({
  form,
  editable,
  change,
  engineers = [],
  prompts = [],
}: {
  form: ProjectStageFieldForm;
  editable: boolean;
  engineers?: readonly { id: string; label: string }[];
  prompts?: readonly { label: string; unit: string }[];
  change: (patch: Partial<ProjectStageFieldForm>) => void;
}) {
  const patch = (i: number, key: 'label' | 'value' | 'unit', value: string) =>
    change({
      measurements: form.measurements.map((row, index) =>
        i === index ? { ...row, [key]: value } : row,
      ),
    });
  return (
    <>
      {(form.action === 'measure' ||
        form.action === 'complete' ||
        form.measurements.length > 0) && (
        <fieldset disabled={!editable}>
          <legend>Measurements</legend>
          {form.measurements.map((row, i) => (
            <div key={i} className="pf-measure-grid">
              {(['label', 'value', 'unit'] as const).map((key) => (
                <label key={key}>
                  Measurement {key} {i + 1}
                  <input
                    aria-label={'Measurement ' + key + ' ' + (i + 1)}
                    value={row[key]}
                    maxLength={key === 'label' ? 320 : 128}
                    onChange={(event) => patch(i, key, event.target.value)}
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() =>
                  change({
                    measurements: form.measurements.filter((_, n) => n !== i),
                  })
                }
              >
                Remove measurement {i + 1}
              </button>
            </div>
          ))}
          {prompts.length > 0 && form.measurements.length === 0 && (
            <button
              type="button"
              onClick={() =>
                change({
                  measurements: prompts
                    .slice(0, 20)
                    .map((prompt) => ({ ...prompt, value: '' })),
                })
              }
            >
              Use suggested measurements
            </button>
          )}
          <button
            type="button"
            disabled={form.measurements.length >= 20}
            onClick={() =>
              change({
                measurements: [
                  ...form.measurements,
                  { label: '', value: '', unit: 'mm' },
                ],
              })
            }
          >
            Add measurement
          </button>
        </fieldset>
      )}
      {fields
        .filter(
          ([key]) =>
            form[key] ||
            (key === 'userId' || key === 'crew'
              ? form.action === 'assign'
              : key === 'reason'
                ? ['skip', 'add_optional'].includes(form.action)
                : key === 'changeOrderId'
                  ? form.action === 'skip'
                  : form.action === 'add_optional'),
        )
        .map(([key, label]) => (
          <label key={key}>
            {label}
            {key === 'userId' ? (
              <select
                aria-label={label}
                value={form.userId}
                disabled={!editable}
                onChange={(event) => change({ userId: event.target.value })}
              >
                <option value="">Unassigned</option>
                {form.userId &&
                  !engineers.some((person) => person.id === form.userId) && (
                    <option value={form.userId}>
                      Retained engineer: {form.userId}
                    </option>
                  )}
                {engineers.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.label}
                  </option>
                ))}
              </select>
            ) : (
              <textarea
                aria-label={label}
                rows={key === 'reason' ? 3 : 1}
                value={form[key]}
                maxLength={key === 'changeOrderId' ? 128 : 16000}
                disabled={!editable}
                onChange={(event) => change({ [key]: event.target.value })}
              />
            )}
          </label>
        ))}
    </>
  );
}
