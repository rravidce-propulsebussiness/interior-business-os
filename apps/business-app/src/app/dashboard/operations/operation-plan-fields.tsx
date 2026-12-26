'use client';
import { useId } from 'react';
import type {
  OperationPlanManager,
  OperationPlanRawForm,
} from './operation-plan-model';
import type {
  OperationPlanAction,
  OperationPlanCreateForm,
  OperationPlanRevisionForm,
  OperationPlanStatusForm,
  OperationPlanSource,
  OperationPlanSnapshot,
} from './operation-plan-types';

export function OperationPlanRaw({ values }: { values: unknown }) {
  return (
    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}
function Snapshot({
  snapshot,
  label,
}: {
  snapshot: OperationPlanSnapshot;
  label: string;
}) {
  const tasks = new Map(snapshot.tasks.map((item) => [item.id, item.title]));
  const packages = new Map(
    snapshot.work_packages.map((item) => [item.id, item.name]),
  );
  const milestones = new Map(
    snapshot.milestones.map((item) => [item.id, item.name]),
  );
  const text = (label: string, value: string | null) =>
    value ? (
      <p className="whitespace-pre-wrap">
        <strong>{label}:</strong> {value}
      </p>
    ) : null;
  const dates = (item: {
    planned_start: string | null;
    planned_end: string | null;
    actual_start: string | null;
    actual_end: string | null;
  }) => (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
      <dt>Planned start</dt>
      <dd>{item.planned_start || 'Not set'}</dd>
      <dt>Planned finish</dt>
      <dd>{item.planned_end || 'Not set'}</dd>
      <dt>Actual start</dt>
      <dd>{item.actual_start || 'Not recorded'}</dd>
      <dt>Actual finish</dt>
      <dd>{item.actual_end || 'Not recorded'}</dd>
    </dl>
  );
  return (
    <section className="space-y-3" aria-label={label}>
      <h4>{label}</h4>
      <p>
        {snapshot.plan.plan_number} ·{' '}
        {snapshot.plan.status.replaceAll('_', ' ')} · version{' '}
        {snapshot.plan.version}
      </p>
      {dates(snapshot.plan)}
      {text('Plan notes', snapshot.plan.notes)}
      <details>
        <summary>Work packages ({snapshot.work_packages.length})</summary>
        {snapshot.work_packages.map((item) => (
          <article className="space-y-2 rounded border p-3" key={item.id}>
            <h5>{item.name}</h5>
            <p>
              Scope: {item.scope_state.replaceAll('_', ' ')} · Work weight:{' '}
              {item.weight}
            </p>
            {text('Work package notes', item.notes)}
          </article>
        ))}
        {!snapshot.work_packages.length && (
          <p>No work packages in this snapshot.</p>
        )}
      </details>
      <details>
        <summary>Milestones ({snapshot.milestones.length})</summary>
        {snapshot.milestones.map((item) => (
          <article className="space-y-2 rounded border p-3" key={item.id}>
            <h5>
              {item.sequence}. {item.name}
            </h5>
            <p>
              {item.status.replaceAll('_', ' ')} · {item.completion_percentage}%
              complete
            </p>
            {text('Description', item.description)}
            {dates(item)}
            {text('Milestone notes', item.notes)}
          </article>
        ))}
        {!snapshot.milestones.length && <p>No milestones in this snapshot.</p>}
      </details>
      <details>
        <summary>Tasks ({snapshot.tasks.length})</summary>
        {snapshot.tasks.map((item) => (
          <article className="space-y-2 rounded border p-3" key={item.id}>
            <h5>{item.title}</h5>
            <p>
              {item.status.replaceAll('_', ' ')} · {item.completion_percentage}%
              complete · {item.priority} priority
            </p>
            {text('Description', item.description)}
            {item.work_package_id && (
              <p>Work package: {packages.get(item.work_package_id)}</p>
            )}
            {item.milestone_id && (
              <p>Milestone: {milestones.get(item.milestone_id)}</p>
            )}
            {dates(item)}
            {text('Blocked because', item.block_reason)}
            {text('Task notes', item.notes)}
          </article>
        ))}
        {!snapshot.tasks.length && <p>No tasks in this snapshot.</p>}
      </details>
      <details>
        <summary>Dependencies ({snapshot.dependencies.length})</summary>
        {snapshot.dependencies.map((item) => (
          <p key={item.id}>
            {tasks.get(item.task_id)} follows {tasks.get(item.predecessor_id)}.
          </p>
        ))}
        {!snapshot.dependencies.length && (
          <p>No dependencies in this snapshot.</p>
        )}
      </details>
      <details>
        <summary>Exact {label.toLowerCase()} evidence</summary>
        <OperationPlanRaw values={snapshot} />
      </details>
    </section>
  );
}
export function OperationPlanSourceSummary({
  source,
  managers = [],
  original = false,
}: {
  source: OperationPlanSource;
  managers?: readonly OperationPlanManager[];
  original?: boolean;
}) {
  const label = original ? 'Original' : 'Reviewed';
  return (
    <section
      className="space-y-3"
      aria-label={label + ' execution plan source'}
    >
      <h3>
        {source.plan?.plan_number ?? 'New execution plan'}
        {source.revision ? ' · revision ' + source.revision.number : ''}
      </h3>
      <p>
        Contract {source.contract.number} ·{' '}
        {source.contract.status.replaceAll('_', ' ')} · version{' '}
        {source.contract.version}
      </p>
      <p>Contract acceptance recorded: {source.contract.acceptedAt}</p>
      {source.plan && (
        <p>
          Plan {source.plan.status.replaceAll('_', ' ')} · version{' '}
          {source.target.planVersion}
        </p>
      )}
      {source.revision && (
        <p>
          Revision {source.revision.status.replaceAll('_', ' ')} · version{' '}
          {source.target.revisionVersion}
        </p>
      )}
      <section aria-label={label + ' approved estimate'}>
        <h4>{label} approved estimate</h4>
        {source.estimate ? (
          <>
            <p>
              {source.estimate.number} · revision{' '}
              {source.estimate.revisionNumber} · version{' '}
              {source.estimate.version}
            </p>
            <p>
              {source.estimate.matchesCurrentScope
                ? 'The estimate matches the reviewed contract scope.'
                : 'The approved estimate does not match the reviewed contract scope.'}
            </p>
            <details>
              <summary>Complete approved estimate basis</summary>
              <OperationPlanRaw values={source.estimate} />
            </details>
          </>
        ) : (
          <p>No complete approved estimate is available in this source.</p>
        )}
      </section>
      {source.draftRevision && (
        <details>
          <summary>
            Existing draft revision {source.draftRevision.number}
          </summary>
          <p>
            {source.draftRevision.status} · version{' '}
            {source.draftRevision.version}
          </p>
          <p className="whitespace-pre-wrap">
            {source.draftRevision.notes || 'No revision notes.'}
          </p>
        </details>
      )}
      {source.approvedRevision && (
        <details>
          <summary>Approved revision {source.approvedRevision.number}</summary>
          <p>
            {source.approvedRevision.status} · version{' '}
            {source.approvedRevision.version}
          </p>
          <p className="whitespace-pre-wrap">
            {source.approvedRevision.notes || 'No revision notes.'}
          </p>
          {source.approvedRevision.approvedAt && (
            <p>Approved on {source.approvedRevision.approvedAt}</p>
          )}
        </details>
      )}
      {source.nextRevisionNumber !== null && (
        <p>Next revision number: {source.nextRevisionNumber}</p>
      )}
      {source.review && (
        <Snapshot
          snapshot={source.review}
          label={label + ' complete plan review'}
        />
      )}
      {source.savedSnapshot && (
        <Snapshot
          snapshot={source.savedSnapshot}
          label="Saved approved revision snapshot"
        />
      )}
      <details>
        <summary>{label} readiness</summary>
        <ul>
          {(
            [
              ['tasks_complete', 'Tasks complete'],
              ['snags_resolved', 'Snags resolved'],
              ['final_passed', 'Final inspection passed'],
              ['inspections_passed', 'Required inspections passed'],
              ['critical_resolved', 'Critical issues resolved'],
              ['ready', 'Ready for handover'],
            ] as const
          ).map(([key, title]) => (
            <li key={key}>
              {title}: {source.readiness[key] ? 'Yes' : 'No'}
            </li>
          ))}
        </ul>
        <p>Agreement authorized: {source.agreementAuthorized ? 'Yes' : 'No'}</p>
        <p>
          Approved handover recorded:{' '}
          {source.hasApprovedHandover ? 'Yes' : 'No'}
        </p>
      </details>
      {source.kind === 'creation' && (
        <p>
          Empty planned dates leave the new plan dates unset. Dates use
          YYYY-MM-DD.
        </p>
      )}
      {managers.length > 0 && (
        <details>
          <summary>{label} project managers</summary>
          <ul>
            {managers.map((manager) => (
              <li key={manager.id}>{manager.label}</li>
            ))}
          </ul>
        </details>
      )}
      {source.blockers.length > 0 && (
        <ul>
          {source.blockers.map((message, index) => (
            <li key={index}>{message}</li>
          ))}
        </ul>
      )}
      <details>
        <summary>
          Exact {original ? 'original' : 'reviewed'} source evidence
        </summary>
        <OperationPlanRaw values={{ source, managers }} />
      </details>
    </section>
  );
}
export function OperationPlanFields({
  operation,
  values,
  source,
  managers,
  disabled = false,
  readOnly = false,
  change,
}: {
  operation: OperationPlanAction;
  values: OperationPlanRawForm;
  source: OperationPlanSource;
  managers: readonly OperationPlanManager[];
  disabled?: boolean;
  readOnly?: boolean;
  change?: (value: OperationPlanRawForm) => void;
}) {
  const prefix = useId();
  if (readOnly) return <OperationPlanRaw values={values} />;
  const blocked = disabled || !change;
  const field = (
    label: string,
    key: string,
    value: string,
    onChange: (next: string) => void,
    multiline = false,
  ) => (
    <label className="block space-y-1" htmlFor={prefix + key}>
      <span>{label}</span>
      {multiline ? (
        <textarea
          id={prefix + key}
          aria-label={label}
          className="w-full rounded border p-2"
          value={value}
          maxLength={16000}
          disabled={blocked}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={prefix + key}
          aria-label={label}
          className="w-full rounded border p-2"
          type="text"
          value={value}
          maxLength={128}
          disabled={blocked}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
  if (operation === 'plan_create') {
    const raw = values as OperationPlanCreateForm;
    return (
      <div className="space-y-3">
        <label className="block space-y-1">
          <span>Accepted contract</span>
          <select
            aria-label="Accepted contract"
            className="w-full rounded border p-2"
            disabled={blocked}
            value={raw.contract_id}
            onChange={(event) =>
              change?.({ ...raw, contract_id: event.target.value })
            }
          >
            <option value="">Select…</option>
            {raw.contract_id &&
              raw.contract_id !== source.target.contractId && (
                <option value={raw.contract_id}>
                  Saved contract choice: {raw.contract_id}
                </option>
              )}
            <option value={source.target.contractId}>
              {source.contract.number}
            </option>
          </select>
        </label>
        <label className="block space-y-1">
          <span>Project manager</span>
          <select
            aria-label="Project manager"
            className="w-full rounded border p-2"
            disabled={blocked}
            value={raw.manager_id}
            onChange={(event) =>
              change?.({ ...raw, manager_id: event.target.value })
            }
          >
            <option value="">Unassigned</option>
            {raw.manager_id &&
              !managers.some((item) => item.id === raw.manager_id) && (
                <option value={raw.manager_id}>
                  Saved manager choice: {raw.manager_id}
                </option>
              )}
            {managers.map((item) => (
              <option value={item.id} key={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        {field('Planned start', 'planned_start', raw.planned_start, (next) =>
          change?.({ ...raw, planned_start: next }),
        )}
        {field('Planned end', 'planned_end', raw.planned_end, (next) =>
          change?.({ ...raw, planned_end: next }),
        )}
        <p>Dates use YYYY-MM-DD. Empty dates leave the new plan dates unset.</p>
        {field(
          'Plan notes',
          'notes',
          raw.notes,
          (next) => change?.({ ...raw, notes: next }),
          true,
        )}
      </div>
    );
  }
  if (operation === 'plan_revise') {
    const raw = values as OperationPlanRevisionForm;
    return (
      <div className="space-y-3">
        <p>
          A new draft revision keeps the existing approved revision and its
          saved snapshot.
        </p>
        {field(
          'Revision notes',
          'notes',
          raw.notes,
          (next) => change?.({ ...raw, notes: next }),
          true,
        )}
      </div>
    );
  }
  if (operation === 'plan_status') {
    const raw = values as OperationPlanStatusForm;
    return (
      <div className="space-y-3">
        <label className="block space-y-1">
          <span>Execution status</span>
          <select
            aria-label="Execution status"
            className="w-full rounded border p-2"
            disabled={blocked}
            value={raw.status}
            onChange={(event) =>
              change?.({ ...raw, status: event.target.value })
            }
          >
            <option value="">Select…</option>
            {raw.status &&
              !source.allowedStatuses.some(
                (status) => status === raw.status,
              ) && (
                <option value={raw.status}>Saved status: {raw.status}</option>
              )}
            {source.allowedStatuses.map((status) => (
              <option key={status} value={status}>
                {status.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        {field(
          'Status reason',
          'reason',
          raw.reason,
          (next) => change?.({ ...raw, reason: next }),
          true,
        )}
      </div>
    );
  }
  return (
    <p>
      {operation === 'plan_approve'
        ? 'Review the complete plan, tasks, dependencies and approved estimate before approving this revision.'
        : 'Review the complete draft and current approved estimate before refreshing its estimate basis.'}
    </p>
  );
}
