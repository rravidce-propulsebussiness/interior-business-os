'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationHandover,
  lookupOperationHandover,
} from './operation-handover-actions';
import {
  newOperationHandoverForm,
  operationHandoverReceiptMatches,
} from './operation-handover-schema';
import {
  operationHandoverActionSchema,
  operationHandoverCommand,
  operationHandoverIndex,
  operationHandoverTitle,
  selectOperationHandover,
  type OperationHandoverIndex,
  type OperationHandoverSelection,
  type OperationHandoverWorkspaceProps,
  type OperationHandoverRawForm,
} from './operation-handover-model';
import { OperationHandoverEditor } from './operation-handover-editor';
import {
  OperationHandoverFields,
  OperationHandoverRaw,
  OperationHandoverSourceSummary,
} from './operation-handover-fields';
import { OperationHandoverSavedCommands } from './operation-handover-saved';
import {
  operationHandoverLink,
  requestOperationHandoverReview,
} from './operation-handover-review';
import type {
  OperationHandoverAction,
  OperationHandoverCommand,
  OperationHandoverReceipt,
} from './operation-handover-types';

export function OperationHandoverWorkspace({
  action = 'handover_create',
  recordId = null,
  ...props
}: OperationHandoverWorkspaceProps & {
  action?: OperationHandoverAction;
  recordId?: string | null;
}) {
  const index = operationHandoverIndex(props);
  if (!index?.access.view)
    return (
      <p role="status">
        The complete current handover source is unavailable. Reopen this project
        with current access.
      </p>
    );
  return (
    <HandoverContent
      key={
        index.organizationId +
        ':' +
        index.projectId +
        ':' +
        action +
        ':' +
        recordId
      }
      index={index}
      action={action}
      recordId={recordId}
    />
  );
}
function HandoverContent({
  index,
  action,
  recordId,
}: {
  index: OperationHandoverIndex;
  action: OperationHandoverAction;
  recordId: string | null;
}) {
  if (action === 'handover_create' && recordId === null)
    return <HandoverPlans index={index} />;
  if (recordId === null)
    return (
      <p role="status">Select an existing handover to prepare this action.</p>
    );
  const selection = selectOperationHandover(index, action, recordId);
  if (!usesPhoneDraft())
    return selection ? (
      <OperationHandoverWebForm selection={selection} />
    ) : (
      <p role="status">
        {index.reason ||
          'This handover is not available in the complete current source.'}
      </p>
    );
  return (
    <div className="space-y-4">
      {!selection && (
        <p role="status">
          {index.reason ||
            'The current handover source is missing. Its saved original can still be inspected with current read access.'}
        </p>
      )}
      <OperationHandoverEditor
        identity={{ operation: action, projectId: index.projectId, recordId }}
        index={index}
        prepare
      />
      {action === 'handover_create' && (
        <OperationHandoverSavedCommands projectId={index.projectId} />
      )}
    </div>
  );
}
function HandoverPlans({ index }: { index: OperationHandoverIndex }) {
  return (
    <section className="space-y-4" aria-label="Choose handover plan">
      <h2>Choose an execution plan</h2>
      <p>
        Each plan has its own handover preparation and saved original. A plan
        with a handover opens its existing record.
      </p>
      {!index.access.complete && <p role="status">{index.reason}</p>}
      {index.creations.map((source) => (
        <article
          className="space-y-2 rounded border p-3"
          key={source.target.planId}
        >
          <p>
            <strong>{source.planNumber}</strong> ·{' '}
            {source.planStatus.replaceAll('_', ' ')}
          </p>
          <Link
            className="bos-btn bos-btn-secondary"
            href={operationHandoverLink(
              'handover_create',
              index.projectId,
              source.target.planId,
            )}
          >
            Open handover for {source.planNumber}
          </Link>
        </article>
      ))}
      {index.sources.map((source) => (
        <p key={source.target.handoverId}>
          <Link
            href={
              '/dashboard/operations/handover_records/' +
              source.target.handoverId
            }
          >
            Open {source.number} · {source.planNumber}
          </Link>
        </p>
      ))}
      {index.access.complete &&
        !index.creations.length &&
        !index.sources.length && (
          <p>No complete execution plans are available for handover.</p>
        )}
      {usesPhoneDraft() && (
        <OperationHandoverSavedCommands projectId={index.projectId} />
      )}
    </section>
  );
}
export function OperationHandoverEntry({
  action,
  projectId,
  recordId,
  handoverWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  recordId?: string | null | undefined;
  handoverWorkspace?: OperationHandoverWorkspaceProps | null | undefined;
}) {
  const parsed = operationHandoverActionSchema.safeParse(action);
  const index = useMemo(
    () => operationHandoverIndex(handoverWorkspace),
    [handoverWorkspace],
  );
  if (
    !parsed.success ||
    !index?.access.view ||
    (projectId && index.projectId !== projectId)
  )
    return (
      <p role="status">
        Open the complete current project handover source before preparing this
        action. Earlier saved handover originals remain retained.
      </p>
    );
  return (
    <OperationHandoverWorkspace
      {...index}
      action={parsed.data}
      recordId={recordId ?? null}
    />
  );
}
export function OperationHandoverTransitions({
  handoverWorkspace,
  handoverId,
}: {
  handoverWorkspace?: OperationHandoverWorkspaceProps | null | undefined;
  handoverId: string;
}) {
  const index = operationHandoverIndex(handoverWorkspace);
  const source =
    index?.access.complete && index.access.view
      ? index.sources.find((s) => s.target.handoverId === handoverId)
      : null;
  if (!index || !source)
    return (
      <p role="status">
        Refresh this handover to review its frozen checklist, current plan and
        available actions.
      </p>
    );
  return (
    <section className="space-y-4" aria-label="Handover actions">
      <OperationHandoverSourceSummary source={source} />
      {usesPhoneDraft() && (
        <HandoverActionsReview index={index} handoverId={handoverId} />
      )}
      {source.actions.length ? (
        <nav
          className="bos-inline-actions"
          aria-label="Current handover actions"
        >
          {source.actions.map((action) => (
            <Link
              className="bos-btn bos-btn-secondary"
              key={action}
              href={operationHandoverLink(action, index.projectId, handoverId)}
            >
              {operationHandoverTitle(action)}
            </Link>
          ))}
        </nav>
      ) : (
        <p>
          This handover is read-only with its current status and permission.
        </p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved actions for this handover</summary>
          {(['handover_save', 'handover_approve'] as const).map((operation) => (
            <OperationHandoverEditor
              key={operation}
              identity={{
                operation,
                projectId: index.projectId,
                recordId: handoverId,
              }}
              index={index}
              readOnly
            />
          ))}
        </details>
      )}
    </section>
  );
}
function HandoverActionsReview({
  index,
  handoverId,
}: {
  index: OperationHandoverIndex;
  handoverId: string;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const epoch = useRef<object>({}),
    running = useRef(false);
  useLayoutEffect(() => {
    const revoked = () => {
      epoch.current = {};
      running.current = false;
      setBusy(false);
      setMessage(
        'Current handover access changed. Reopen this record with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoked);
    return () => {
      epoch.current = {};
      window.removeEventListener('business-access-revoked', revoked);
    };
  }, []);
  const source = index.sources.find(
    (item) => item.target.handoverId === handoverId,
  );
  return (
    <div>
      <button
        type="button"
        disabled={busy || !source}
        onClick={() => {
          void (async () => {
            if (!source || running.current) return;
            const own = epoch.current;
            running.current = true;
            setBusy(true);
            const confirmed = await requestOperationHandoverReview(
              source.actions[0] ?? 'handover_save',
              index.projectId,
              handoverId,
              index.organizationId,
              source.target,
            );
            if (epoch.current !== own) return;
            setMessage(
              confirmed
                ? 'Current handover actions reviewed.'
                : 'The current handover source changed. Review these actions again before continuing.',
            );
            running.current = false;
            setBusy(false);
          })();
        }}
      >
        Review current handover actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function OperationHandoverWebForm({
  selection,
}: {
  selection: OperationHandoverSelection;
}) {
  const [pinnedSelection] = useState(() => structuredClone(selection));
  const changed = pinnedSelection.scope !== selection.scope;
  const [values, setValues] = useState<OperationHandoverRawForm>(() =>
    newOperationHandoverForm(selection.operation, selection.source),
  );
  const [original, setOriginal] = useState<{
    command: OperationHandoverCommand;
    submission: string;
  } | null>(null);
  const [receipt, setReceipt] = useState<OperationHandoverReceipt | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const epoch = useRef<object>({}),
    working = useRef(false);
  useLayoutEffect(() => {
    return () => {
      epoch.current = {};
    };
  }, []);
  const send = async (receiptOnly: boolean) => {
    if (working.current || receipt) return;
    const command =
      original?.command ??
      operationHandoverCommand(
        selection.operation,
        selection.projectId,
        selection.source.target,
        values,
        selection.source,
        selection.templates,
      );
    if (
      !command ||
      (!receiptOnly && (!selection.submit || original || changed))
    )
      return;
    const pinned = original ?? {
      command: structuredClone(command),
      submission: crypto.randomUUID(),
    };
    const own = epoch.current;
    working.current = true;
    setBusy(true);
    setOriginal(pinned);
    setMessage('');
    try {
      const result = await (
        receiptOnly ? lookupOperationHandover : submitOperationHandover
      )(pinned.command, pinned.submission);
      if (epoch.current !== own) return;
      if (
        operationHandoverReceiptMatches(
          result,
          pinned.command,
          pinned.submission,
        )
      ) {
        setReceipt(result);
        setMessage('The exact original handover command is acknowledged.');
      } else
        setMessage(
          result.ok
            ? 'The acknowledgment did not match the original handover. Keep this original for receipt review.'
            : result.message,
        );
    } catch {
      if (epoch.current === own)
        setMessage(
          'The original outcome was not confirmed. Check its exact receipt before another handover command.',
        );
    } finally {
      if (epoch.current === own) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  const valid = operationHandoverCommand(
    selection.operation,
    selection.projectId,
    selection.source.target,
    values,
    selection.source,
    selection.templates,
  );
  return (
    <form
      className="max-w-3xl space-y-4 rounded border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send(false);
      }}
    >
      <OperationHandoverSourceSummary
        source={pinnedSelection.source}
        templates={pinnedSelection.templates}
        original
      />
      {changed && (
        <p role="status">
          The current handover source changed. This original preparation remains
          held for review.
        </p>
      )}
      {original ? (
        <OperationHandoverRaw values={original.command.values} />
      ) : (
        <OperationHandoverFields
          operation={selection.operation}
          values={values}
          source={pinnedSelection.source}
          templates={pinnedSelection.templates}
          disabled={busy || !selection.submit || changed}
          change={setValues}
        />
      )}
      {!original && (
        <button
          className="bos-btn bos-btn-primary"
          disabled={busy || !selection.submit || !valid || changed}
        >
          {operationHandoverTitle(selection.operation)}
        </button>
      )}
      {original && !receipt && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void send(true);
          }}
        >
          Check original handover receipt
        </button>
      )}
      {receipt && (
        <p>
          Handover {receipt.result.id} ·{' '}
          {receipt.result.status.replaceAll('_', ' ')} · version{' '}
          {receipt.result.version} · plan version {receipt.result.planVersion} ·{' '}
          {receipt.result.planStatus.replaceAll('_', ' ')}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
