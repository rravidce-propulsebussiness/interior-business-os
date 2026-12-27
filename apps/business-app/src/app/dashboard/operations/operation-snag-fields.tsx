'use client';
import { useId } from 'react';
import {
  OPERATION_SNAG_PRIORITIES,
  OPERATION_SNAG_RAW_TEXT,
  type OperationSnagAction,
  type OperationSnagChoices,
  type OperationSnagForm,
  type OperationSnagRecord,
  type OperationSnagReview,
  type OperationSnagSource,
} from './operation-snag-types';

export function OperationSnagRaw({ values }: { values: OperationSnagForm }) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved snag values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}

export function OperationSnagSourceSummary({
  source,
  original = false,
}: {
  source: OperationSnagReview | OperationSnagSource | null;
  original?: boolean;
}) {
  if (!source)
    return (
      <p role="status">
        No snag source has been captured for this preparation. Its raw fields
        can be saved before all selections are complete.
      </p>
    );
  const label = original ? 'Original snag source' : 'Reviewed snag source';
  if (source.operation === 'snag_create')
    return (
      <div className="space-y-2" aria-label={label}>
        <p>New independent snag</p>
        {source.base.blockers.map((message) => (
          <p role="status" key={message}>
            {message}
          </p>
        ))}
      </div>
    );
  const record = source.record;
  return (
    <div className="space-y-3" aria-label={label}>
      <p>
        <strong>{record.number}</strong> · {record.status.replaceAll('_', ' ')}{' '}
        · version {record.version}
      </p>
      <p className="whitespace-pre-wrap">{record.title}</p>
      <p className="whitespace-pre-wrap">{record.description}</p>
      <p>
        Priority: {record.priority} ·{' '}
        {record.post_handover ? 'After handover' : 'Before handover'}
      </p>
      {source.operation === 'snag_assign' && (
        <dl className="grid gap-2 sm:grid-cols-2">
          <div>
            <dt>Member</dt>
            <dd>
              {source.fragments.member
                ? (source.fragments.member.body.label ?? 'Selected record')
                : 'No reviewed member'}
            </dd>
          </div>
          <div>
            <dt>Subcontractor/vendor</dt>
            <dd>
              {source.fragments.vendor
                ? (source.fragments.vendor.body.label ?? 'Selected record')
                : 'No reviewed subcontractor/vendor'}
            </dd>
          </div>
        </dl>
      )}
      <p className="whitespace-pre-wrap">
        Saved resolution: {record.resolution || 'None'}
      </p>
      <p className="whitespace-pre-wrap">
        Saved verification: {record.verification || 'None'}
      </p>
      {source.operation !== 'snag_assign' && (
        <p className="text-sm">
          Blank resolution or verification keeps the saved evidence.
        </p>
      )}
    </div>
  );
}

export function OperationSnagFields({
  operation,
  values,
  review,
  record = null,
  choices,
  disabled,
  readOnly = false,
  change,
}: {
  operation: OperationSnagAction;
  values: OperationSnagForm;
  review?: OperationSnagReview | OperationSnagSource | null;
  record?: OperationSnagRecord | null;
  choices?: OperationSnagChoices | undefined;
  disabled: boolean;
  readOnly?: boolean;
  change: (values: OperationSnagForm) => void;
}) {
  const prefix = useId(),
    control = 'block w-full rounded border p-2';
  if (readOnly) return <OperationSnagRaw values={values} />;
  if (operation === 'snag_create' && 'title' in values)
    return (
      <div className="space-y-3">
        <input type="hidden" name="project_id" value={values.project_id} />
        <label className="block text-sm" htmlFor={prefix + 'title'}>
          Title
          <input
            id={prefix + 'title'}
            name="title"
            aria-label="Title"
            className={control}
            value={values.title}
            maxLength={200}
            required
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, title: event.target.value })
            }
          />
        </label>
        <label className="block text-sm" htmlFor={prefix + 'description'}>
          Description
          <textarea
            id={prefix + 'description'}
            name="description"
            aria-label="Description"
            className={control}
            value={values.description}
            maxLength={3000}
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, description: event.target.value })
            }
          />
        </label>
        <label className="block text-sm" htmlFor={prefix + 'priority'}>
          Priority
          <select
            id={prefix + 'priority'}
            name="priority"
            aria-label="Priority"
            className={control}
            value={values.priority}
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, priority: event.target.value })
            }
          >
            {!OPERATION_SNAG_PRIORITIES.some(
              (priority) => priority === values.priority,
            ) && (
              <option value={values.priority}>
                Saved priority: {values.priority || '(unfinished)'}
              </option>
            )}
            {OPERATION_SNAG_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {priority}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  if (operation === 'snag_assign' && 'assigned_to' in values) {
    const assignment = review?.operation === 'snag_assign' ? review : null;
    const reference = (
      key: 'assigned_to' | 'vendor_id',
      label: string,
      category: 'members' | 'vendors',
      kind: 'member' | 'vendor',
    ) => {
      const rows = choices?.[category] ?? null,
        raw = values[key];
      const selected = assignment?.fragments[kind];
      const known = selected?.proof.id === raw.toLowerCase() ? selected : null;
      const old = kind === 'member' ? record?.assigned_to : record?.vendor_id;
      return (
        <div>
          <label htmlFor={prefix + key} className="block text-sm">
            {label}
          </label>
          <select
            id={prefix + key}
            name={key}
            aria-label={label}
            className={control}
            value={raw}
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, [key]: event.target.value })
            }
          >
            <option value="">None</option>
            {raw && !rows?.some((row) => row.proof.id === raw) && (
              <option value={raw}>
                {known?.body.label ??
                  (old === raw.toLowerCase()
                    ? 'Selected record'
                    : 'Saved selection')}
              </option>
            )}
            {rows?.map((row) => (
              <option key={row.proof.id} value={row.proof.id}>
                {row.body.label ?? 'Selected record'}
              </option>
            ))}
          </select>
          {rows === null && (
            <p className="text-sm">
              Current directory choices are unavailable. A saved selection stays
              unchanged until you edit it.
            </p>
          )}
        </div>
      );
    };
    return (
      <div className="space-y-3">
        {reference('assigned_to', 'Member', 'members', 'member')}
        {reference('vendor_id', 'Subcontractor/vendor', 'vendors', 'vendor')}
        <p className="text-sm">
          Select a member, a subcontractor/vendor, or both. Choosing None clears
          that assignment when this command is confirmed.
        </p>
      </div>
    );
  }
  if (
    operation !== 'snag_create' &&
    operation !== 'snag_assign' &&
    'status' in values
  ) {
    const status = operation.slice('snag_'.length),
      needsVerification = [
        'snag_verified',
        'snag_closed',
        'snag_reopened',
      ].includes(operation);
    return (
      <div className="space-y-3">
        <label className="block text-sm" htmlFor={prefix + 'status'}>
          Status
          <select
            id={prefix + 'status'}
            name="status"
            aria-label="Status"
            className={control}
            value={values.status}
            required
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, status: event.target.value })
            }
          >
            {values.status !== status && (
              <option value={values.status}>
                Saved status: {values.status || '(unfinished)'}
              </option>
            )}
            <option value={status}>{status.replaceAll('_', ' ')}</option>
          </select>
        </label>
        <label className="block text-sm" htmlFor={prefix + 'resolution'}>
          Resolution
          <textarea
            id={prefix + 'resolution'}
            name="resolution"
            aria-label="Resolution"
            className={control}
            value={values.resolution}
            maxLength={OPERATION_SNAG_RAW_TEXT}
            required={operation === 'snag_ready_for_review'}
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, resolution: event.target.value })
            }
          />
        </label>
        <label className="block text-sm" htmlFor={prefix + 'verification'}>
          Verification
          <textarea
            id={prefix + 'verification'}
            name="verification"
            aria-label="Verification"
            className={control}
            value={values.verification}
            maxLength={OPERATION_SNAG_RAW_TEXT}
            required={needsVerification}
            disabled={disabled}
            onChange={(event) =>
              change({ ...values, verification: event.target.value })
            }
          />
        </label>
        <p className="text-sm">
          Blank optional evidence keeps the saved value. Required evidence must
          be entered before queueing.
        </p>
      </div>
    );
  }
  return (
    <p role="status">
      The exact snag fields could not be confirmed. Reopen the retained
      original.
    </p>
  );
}
