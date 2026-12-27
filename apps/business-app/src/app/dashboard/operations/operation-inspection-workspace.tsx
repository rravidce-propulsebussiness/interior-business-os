'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationInspection,
  lookupOperationInspection,
} from './operation-inspection-actions';
import { newOperationInspectionForm } from './operation-inspection-form';
import {
  operationInspectionActionSchema,
  operationInspectionIdentitySchema,
  operationInspectionIndex,
  operationInspectionReceiptMatches,
  operationInspectionSubmission,
  operationInspectionTitle,
  operationInspectionUuidSchema,
  reviewOperationInspection,
  sameOperationInspectionReview,
} from './operation-inspection-model';
import { OperationInspectionEditor } from './operation-inspection-editor';
import {
  OperationInspectionFields,
  OperationInspectionRaw,
  OperationInspectionSourceSummary,
} from './operation-inspection-fields';
import { OperationInspectionSavedCommands } from './operation-inspection-saved';
import {
  operationInspectionLink,
  requestOperationInspectionReview,
} from './operation-inspection-review';
import type {
  OperationInspectionAction,
  OperationInspectionCommand,
  OperationInspectionContext,
  OperationInspectionForm,
  OperationInspectionIdentity,
  OperationInspectionReceipt,
  OperationInspectionSource,
} from './operation-inspection-types';

export function OperationInspectionWorkspace({
  action,
  identity = null,
  predecessorId = null,
  ...props
}: OperationInspectionContext & {
  action: OperationInspectionAction;
  identity?: OperationInspectionIdentity | null;
  predecessorId?: string | null;
}) {
  const index = operationInspectionIndex(props),
    parsed = operationInspectionActionSchema.safeParse(action);
  if (
    !index?.access.view ||
    !parsed.success ||
    (predecessorId !== null &&
      (action !== 'inspection_create' ||
        !operationInspectionUuidSchema.safeParse(predecessorId).success)) ||
    (identity !== null &&
      (!operationInspectionIdentitySchema.safeParse(identity).success ||
        identity.operation !== action ||
        identity.projectId !== index.projectId))
  )
    return (
      <p role="status">
        The current inspection source is unavailable. Reopen this project with
        current inspection access.
      </p>
    );
  return (
    <InspectionContent
      key={[
        index.organizationId,
        index.projectId,
        action,
        identity?.mode,
        identity?.recordId,
        predecessorId,
      ].join(':')}
      index={index}
      action={action}
      identity={identity}
      predecessorId={predecessorId}
    />
  );
}

function InspectionContent({
  index,
  action,
  identity,
  predecessorId,
}: {
  index: OperationInspectionContext;
  action: OperationInspectionAction;
  identity: OperationInspectionIdentity | null;
  predecessorId: string | null;
}) {
  const router = useRouter();
  if (!identity) {
    if (action === 'inspection_create' && !usesPhoneDraft())
      return (
        <HostedInspectionCreation index={index} predecessorId={predecessorId} />
      );
    return (
      <InspectionPreparations
        index={index}
        action={action}
        predecessorId={predecessorId}
      />
    );
  }
  if (!usesPhoneDraft())
    return (
      <OperationInspectionWebForm
        index={index}
        identity={identity}
        predecessorId={predecessorId}
      />
    );
  return (
    <div className="space-y-4">
      {index.reason && <p role="status">{index.reason}</p>}
      <OperationInspectionEditor
        identity={identity}
        index={index}
        prepare
        predecessorId={predecessorId}
      />
      {identity.mode === 'creation' && (
        <>
          <Link
            href={
              '/dashboard/operations/command/inspection_create?project=' +
              index.projectId
            }
          >
            Prepare another independent inspection
          </Link>
          <OperationInspectionSavedCommands
            projectId={index.projectId}
            operation={action}
            onResume={(saved) => router.push(operationInspectionLink(saved))}
          />
        </>
      )}
    </div>
  );
}

function InspectionPreparations({
  index,
  action,
  predecessorId,
}: {
  index: OperationInspectionContext;
  action: OperationInspectionAction;
  predecessorId: string | null;
}) {
  const router = useRouter(),
    create = action === 'inspection_create';
  return (
    <section
      className="space-y-4"
      aria-label="Independent inspection preparations"
    >
      <h2>
        {create
          ? 'Independent inspection preparations'
          : 'Choose an inspection'}
      </h2>
      {create && (
        <p>
          Each inspection keeps its own raw preparation. Another inspection can
          be prepared while an earlier command is queued or waiting for its
          original receipt.
        </p>
      )}
      {predecessorId && (
        <p>
          Prepare a reinspection of the selected failed inspection. Its matching
          template must be selected and reviewed before queueing.
        </p>
      )}
      {index.reason && <p role="status">{index.reason}</p>}
      {create && (
        <button
          type="button"
          className="bos-btn bos-btn-primary"
          disabled={!index.access.complete || !index.creation?.canCreate}
          onClick={() =>
            router.push(
              operationInspectionLink(
                {
                  operation: 'inspection_create',
                  projectId: index.projectId,
                  mode: 'creation',
                  recordId: crypto.randomUUID(),
                },
                predecessorId,
              ),
            )
          }
        >
          Start independent inspection preparation
        </button>
      )}
      <ul>
        {index.records.map(({ record, save, approve }) => (
          <li key={record.id}>
            <Link
              href={'/dashboard/operations/project_inspections/' + record.id}
            >
              {record.number} · {record.status.replaceAll('_', ' ')}
            </Link>
            {!create && (action === 'inspection_save' ? save : approve) && (
              <>
                {' '}
                <Link
                  href={operationInspectionLink({
                    operation: action,
                    projectId: index.projectId,
                    mode: 'record',
                    recordId: record.id,
                  })}
                >
                  {operationInspectionTitle(action)}
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
      {usesPhoneDraft() && (
        <OperationInspectionSavedCommands
          projectId={index.projectId}
          operation={action}
          onResume={(saved) => router.push(operationInspectionLink(saved))}
        />
      )}
    </section>
  );
}

export function OperationInspectionEntry({
  action,
  projectId,
  recordId,
  draftId,
  predecessorId,
  inspectionWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  recordId?: string | null | undefined;
  draftId?: string | null | undefined;
  predecessorId?: string | null | undefined;
  inspectionWorkspace?: OperationInspectionContext | null | undefined;
}) {
  const parsed = operationInspectionActionSchema.safeParse(action),
    index = useMemo(
      () => operationInspectionIndex(inspectionWorkspace),
      [inspectionWorkspace],
    );
  if (
    !parsed.success ||
    !index?.access.view ||
    (projectId && projectId !== index.projectId) ||
    (recordId && draftId)
  )
    return (
      <p role="status">
        Open the complete current inspection source before preparing this
        action. Earlier saved originals remain retained.
      </p>
    );
  const selected =
    recordId || draftId
      ? operationInspectionIdentitySchema.safeParse({
          operation: parsed.data,
          projectId: index.projectId,
          mode: draftId ? 'creation' : 'record',
          recordId: draftId ?? recordId,
        })
      : null;
  if (selected && !selected.success)
    return (
      <p role="status">
        The selected inspection identity is invalid. Reopen its current project.
      </p>
    );
  return (
    <OperationInspectionWorkspace
      {...index}
      action={parsed.data}
      identity={selected?.success ? selected.data : null}
      predecessorId={predecessorId ?? null}
    />
  );
}

export function OperationInspectionTransitions({
  inspectionWorkspace,
  projectId,
  recordId,
}: {
  inspectionWorkspace?: OperationInspectionContext | null | undefined;
  projectId: string;
  recordId: string;
}) {
  const index = operationInspectionIndex(inspectionWorkspace);
  if (
    !index?.access.view ||
    index.projectId !== projectId ||
    !operationInspectionUuidSchema.safeParse(recordId).success
  )
    return (
      <p role="status">
        Refresh this inspection to inspect its original record and available
        actions.
      </p>
    );
  const entry = index.records.find((item) => item.record.id === recordId),
    predecessor = index.choices.predecessors?.find(
      (item) => item.proof.id === recordId,
    ),
    identity: OperationInspectionIdentity = {
      operation: 'inspection_save',
      projectId,
      mode: 'record',
      recordId,
    };
  return (
    <section className="space-y-4" aria-label="Inspection actions">
      {entry && (
        <>
          <h3>{entry.record.number}</h3>
          <p>
            {entry.record.status.replaceAll('_', ' ')} · version{' '}
            {entry.record.version} · {entry.record.inspection_date}
          </p>
          <p>
            {entry.record.template_snapshot.name} ·{' '}
            {entry.record.is_final ? 'Final inspection' : 'Inspection'} ·{' '}
            {entry.record.mandatory ? 'Mandatory' : 'Optional'}
          </p>
          <ul>
            {entry.record.checklist.map((item) => (
              <li className="whitespace-pre-wrap" key={item.key}>
                {item.label} · {item.result.replaceAll('_', ' ')}
                {item.note ? ' · ' + item.note : ''}
              </li>
            ))}
          </ul>
          {entry.blockers.map((message) => (
            <p role="status" key={message}>
              {message}
            </p>
          ))}
        </>
      )}
      {entry && usesPhoneDraft() && (
        <InspectionActionsReview index={index} identity={identity} />
      )}
      <nav
        className="bos-inline-actions"
        aria-label="Current inspection actions"
      >
        {entry?.save && (
          <Link
            className="bos-btn bos-btn-secondary"
            href={operationInspectionLink(identity)}
          >
            Save inspection
          </Link>
        )}
        {entry?.approve && (
          <Link
            className="bos-btn bos-btn-secondary"
            href={operationInspectionLink({
              ...identity,
              operation: 'inspection_approve',
            })}
          >
            Approve inspection
          </Link>
        )}
        {predecessor && index.creation?.canCreate && (
          <Link
            className="bos-btn bos-btn-secondary"
            href={
              '/dashboard/operations/command/inspection_create?project=' +
              projectId +
              '&predecessor=' +
              recordId
            }
          >
            Reinspect
          </Link>
        )}
      </nav>
      {!entry?.save && !entry?.approve && (
        <p>
          Current access permits original inspection review. Finalized
          inspections keep their frozen history.
        </p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved inspection actions for this record</summary>
          {(['inspection_save', 'inspection_approve'] as const).map(
            (operation) => (
              <OperationInspectionEditor
                key={operation}
                identity={{ ...identity, operation }}
                index={index}
                readOnly
              />
            ),
          )}
        </details>
      )}
    </section>
  );
}
export const OperationInspectionRecordWorkspace =
  OperationInspectionTransitions;

function InspectionActionsReview({
  index,
  identity,
}: {
  index: OperationInspectionContext;
  identity: OperationInspectionIdentity;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    running = useRef(false),
    epoch = useRef<object>({});
  useLayoutEffect(() => {
    const revoke = () => {
      epoch.current = {};
      running.current = false;
      setBusy(false);
      setMessage(
        'Current inspection access changed. Reopen the record with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      epoch.current = {};
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void (async () => {
            if (running.current) return;
            const own = epoch.current,
              entry = index.records.find(
                (item) => item.record.id === identity.recordId,
              );
            running.current = true;
            setBusy(true);
            const ok = await requestOperationInspectionReview(
              identity,
              index.organizationId,
              entry?.save?.target ?? null,
            );
            if (epoch.current !== own) return;
            running.current = false;
            setBusy(false);
            setMessage(
              ok
                ? 'Current inspection actions reviewed.'
                : 'The selected source changed. Review these actions again before continuing.',
            );
          })();
        }}
      >
        Review current inspection actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function HostedInspectionCreation({
  index,
  predecessorId,
}: {
  index: OperationInspectionContext;
  predecessorId: string | null;
}) {
  const [identity] = useState<OperationInspectionIdentity>(() => ({
    operation: 'inspection_create',
    projectId: index.projectId,
    mode: 'creation',
    recordId: crypto.randomUUID(),
  }));
  return (
    <OperationInspectionWebForm
      identity={identity}
      index={index}
      predecessorId={predecessorId}
    />
  );
}

export function OperationInspectionWebForm({
  index,
  identity,
  predecessorId = null,
}: {
  index: OperationInspectionContext;
  identity: OperationInspectionIdentity;
  predecessorId?: string | null;
}) {
  const [pinned] = useState(() => structuredClone(index)),
    [values, setValues] = useState<OperationInspectionForm | null>(() => {
      const record = index.records.find(
        (entry) => entry.record.id === identity.recordId,
      )?.record;
      if (identity.mode === 'record' && !record) return null;
      return newOperationInspectionForm(
        identity.operation,
        identity.projectId,
        record ?? null,
        predecessorId ? { predecessor_id: predecessorId } : {},
      );
    }),
    [original, setOriginal] = useState<{
      command: OperationInspectionCommand;
      source: OperationInspectionSource;
      submission: string;
    } | null>(null),
    [receipt, setReceipt] = useState<OperationInspectionReceipt | null>(null),
    [busy, setBusy] = useState(false),
    [revoked, setRevoked] = useState(false),
    [message, setMessage] = useState(''),
    epoch = useRef<object>({}),
    running = useRef(false);
  useLayoutEffect(() => {
    const revoke = () => {
      epoch.current = {};
      running.current = false;
      setBusy(false);
      setRevoked(true);
      setMessage(
        'Current inspection access changed. Reopen the original with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      epoch.current = {};
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  if (!values)
    return (
      <p role="status">
        The original inspection is not available for this action.
      </p>
    );
  if (revoked)
    return (
      <p role="status">
        Current inspection access changed. Reopen the original with current
        access.
      </p>
    );
  const reviewed = reviewOperationInspection(pinned, identity, values),
    current = reviewOperationInspection(index, identity, values),
    changed = !sameOperationInspectionReview(reviewed, current);
  let ready: ReturnType<typeof operationInspectionSubmission> | null = null,
    invalid = '';
  try {
    ready = operationInspectionSubmission(identity, values, reviewed);
  } catch (error) {
    invalid =
      error instanceof Error
        ? error.message
        : 'Review the inspection fields before submitting.';
  }
  const send = async (receiptOnly: boolean) => {
    if (
      running.current ||
      revoked ||
      receipt ||
      (!receiptOnly && (original || changed)) ||
      (receiptOnly && !original)
    )
      return;
    const submitted =
      original ??
      (ready
        ? { ...structuredClone(ready), submission: crypto.randomUUID() }
        : null);
    if (!submitted) return;
    const own = epoch.current;
    running.current = true;
    setBusy(true);
    setOriginal(submitted);
    setMessage('');
    try {
      const result = await (
        receiptOnly ? lookupOperationInspection : submitOperationInspection
      )(submitted.command, submitted.submission);
      if (epoch.current !== own) return;
      const matches = await operationInspectionReceiptMatches(
        result,
        submitted.command,
        submitted.submission,
        submitted.source,
      );
      if (epoch.current !== own) return;
      if (matches && result.ok) {
        setReceipt(result);
        setMessage('The exact original inspection command is acknowledged.');
      } else
        setMessage(
          result.ok
            ? 'The acknowledgment did not match this original. Keep it for receipt review.'
            : result.message,
        );
    } catch {
      if (epoch.current === own)
        setMessage(
          'The original outcome was not confirmed. Check its exact receipt before another command.',
        );
    } finally {
      if (epoch.current === own) {
        running.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <form
      className="max-w-3xl space-y-4 rounded border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send(false);
      }}
    >
      <OperationInspectionSourceSummary
        source={original?.source ?? reviewed}
        original={original !== null}
      />
      {changed && (
        <p role="status">
          The current inspection source changed. This original preparation
          remains held for review.
        </p>
      )}
      {original ? (
        <OperationInspectionRaw values={original.command.values} />
      ) : (
        <OperationInspectionFields
          operation={identity.operation}
          values={values}
          review={reviewed}
          record={
            pinned.records.find(
              (entry) => entry.record.id === identity.recordId,
            )?.record ?? null
          }
          choices={pinned.choices}
          disabled={busy || revoked || changed}
          change={setValues}
        />
      )}
      {!original && (
        <button
          className="bos-btn bos-btn-primary"
          disabled={busy || revoked || changed || !ready}
        >
          {operationInspectionTitle(identity.operation)}
        </button>
      )}
      {!original && invalid && <p role="status">{invalid}</p>}
      {original && !receipt && (
        <button
          type="button"
          disabled={busy || revoked}
          onClick={() => {
            void send(true);
          }}
        >
          Check original inspection receipt
        </button>
      )}
      {receipt && (
        <p>
          Inspection {receipt.result.record.number} ·{' '}
          {receipt.result.status.replaceAll('_', ' ')} · version{' '}
          {receipt.result.version}.{' '}
          <Link
            href={
              '/dashboard/operations/project_inspections/' + receipt.result.id
            }
          >
            Open inspection record
          </Link>
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
