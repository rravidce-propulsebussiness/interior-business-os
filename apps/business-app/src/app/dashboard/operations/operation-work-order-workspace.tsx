'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationWorkOrder,
  lookupOperationWorkOrder,
} from './operation-work-order-actions';
import {
  newOperationWorkOrderForm,
  operationWorkOrderReceiptMatches,
} from './operation-work-order-schema';
import {
  operationWorkOrderActionSchema,
  operationWorkOrderCommand,
  operationWorkOrderIndex,
  operationWorkOrderTitle,
  selectOperationWorkOrder,
  type OperationWorkOrderIndex,
  type OperationWorkOrderSelection,
  type OperationWorkOrderWorkspaceProps,
} from './operation-work-order-model';
import {
  operationWorkOrderKey,
  type OperationWorkOrderIdentity,
} from './operation-work-order-native';
import { OperationWorkOrderEditor } from './operation-work-order-editor';
import {
  OperationWorkOrderFields,
  OperationWorkOrderRaw,
  OperationWorkOrderSourceSummary,
} from './operation-work-order-fields';
import { OperationWorkOrderSavedCommands } from './operation-work-order-saved';
import {
  operationWorkOrderLink,
  requestOperationWorkOrderReview,
} from './operation-work-order-review';
import type {
  OperationWorkOrderAction,
  OperationWorkOrderCommand,
  OperationWorkOrderForm,
  OperationWorkOrderReceipt,
} from './operation-work-order-types';

export function OperationWorkOrderWorkspace({
  action = 'work_order_create',
  targetId = null,
  ...props
}: OperationWorkOrderWorkspaceProps & {
  action?: OperationWorkOrderAction;
  targetId?: string | null;
}) {
  const index = operationWorkOrderIndex(props);
  if (!index?.access.view)
    return (
      <p role="status">
        The complete current work order source is unavailable. Reopen this
        project with current access.
      </p>
    );
  return (
    <WorkOrderContent
      key={
        index.organizationId +
        ':' +
        index.projectId +
        ':' +
        action +
        ':' +
        targetId
      }
      index={index}
      action={action}
      targetId={targetId}
    />
  );
}
function WorkOrderContent({
  index,
  action,
  targetId,
}: {
  index: OperationWorkOrderIndex;
  action: OperationWorkOrderAction;
  targetId: string | null;
}) {
  const selection = selectOperationWorkOrder(index, action, targetId);
  if (!usesPhoneDraft())
    return selection ? (
      <OperationWorkOrderWebForm selection={selection} />
    ) : (
      <p role="status">
        {index.reason ||
          'This work order is not available in the complete current source.'}
      </p>
    );
  if (action === 'work_order_create' && targetId === null)
    return <WorkOrderCreations index={index} />;
  if (targetId === null)
    return (
      <p role="status">
        Select an existing work order to prepare this transition.
      </p>
    );
  return (
    <div className="space-y-4">
      {!selection && (
        <p role="status">
          {index.reason ||
            'The current work order source is missing. Its saved original can still be inspected with current read access.'}
        </p>
      )}
      <OperationWorkOrderEditor
        identity={{
          operation: action,
          projectId: index.projectId,
          recordId: targetId,
        }}
        index={index}
        prepare
      />
    </div>
  );
}
function WorkOrderCreations({ index }: { index: OperationWorkOrderIndex }) {
  const selection = selectOperationWorkOrder(index, 'work_order_create', null);
  const [drafts, setDrafts] = useState<OperationWorkOrderIdentity[]>([]);
  const include = (identity: OperationWorkOrderIdentity) => {
    if (
      identity.operation !== 'work_order_create' ||
      identity.projectId !== index.projectId
    )
      return;
    setDrafts((prior) =>
      prior.some(
        (row) => operationWorkOrderKey(row) === operationWorkOrderKey(identity),
      )
        ? prior
        : [...prior, identity],
    );
  };
  useLayoutEffect(() => {
    const revoke = () => setDrafts([]);
    window.addEventListener('business-access-revoked', revoke);
    return () => window.removeEventListener('business-access-revoked', revoke);
  }, []);
  return (
    <section
      className="space-y-4"
      aria-label="Independent work order preparations"
    >
      <p>
        Each new preparation is saved separately. You can prepare another work
        order while an earlier work order is queued or waiting for its original
        confirmation.
      </p>
      {!selection?.submit && (
        <p role="status">
          {index.reason ||
            'Current access permits work order review only. Saved originals remain available.'}
        </p>
      )}
      <button
        type="button"
        className="bos-btn bos-btn-primary"
        disabled={!selection?.submit}
        onClick={() =>
          include({
            operation: 'work_order_create',
            projectId: index.projectId,
            recordId: crypto.randomUUID(),
          })
        }
      >
        Prepare another work order
      </button>
      {drafts.map((identity) => (
        <OperationWorkOrderEditor
          key={identity.recordId}
          identity={identity}
          index={index}
          prepare
        />
      ))}
      <OperationWorkOrderSavedCommands
        projectId={index.projectId}
        onResume={include}
      />
    </section>
  );
}
export function OperationWorkOrderEntry({
  action,
  projectId,
  targetId,
  workOrderWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  targetId?: string | null | undefined;
  workOrderWorkspace?: OperationWorkOrderWorkspaceProps | null | undefined;
}) {
  const parsed = operationWorkOrderActionSchema.safeParse(action);
  const index = useMemo(
    () => operationWorkOrderIndex(workOrderWorkspace),
    [workOrderWorkspace],
  );
  if (
    !parsed.success ||
    !index ||
    !index.access.view ||
    (projectId && index.projectId !== projectId)
  )
    return (
      <p role="status">
        Open the complete current project work order source before preparing
        this action. Earlier saved work order originals remain retained.
      </p>
    );
  return (
    <OperationWorkOrderWorkspace
      {...index}
      action={parsed.data}
      targetId={parsed.data === 'work_order_create' ? null : (targetId ?? null)}
    />
  );
}
export function OperationWorkOrderTransitions({
  workOrderWorkspace,
  targetId,
}: {
  workOrderWorkspace?: OperationWorkOrderWorkspaceProps | null | undefined;
  targetId: string;
}) {
  const index = operationWorkOrderIndex(workOrderWorkspace);
  const source =
    index?.access.complete && index.access.view
      ? index.sources.find((s) => s.target.targetId === targetId)
      : null;
  if (!index || !source)
    return (
      <p role="status">
        Refresh this work order to review its complete current items and
        available transitions.
      </p>
    );
  return (
    <section className="space-y-4" aria-label="Work order transitions">
      <OperationWorkOrderSourceSummary
        source={source}
        choices={index.choices}
      />
      {usesPhoneDraft() && (
        <WorkOrderActionsReview index={index} targetId={targetId} />
      )}
      {source.actions.length ? (
        <nav className="bos-inline-actions" aria-label="Work order actions">
          {source.actions.map((action) => (
            <Link
              className="bos-btn bos-btn-secondary"
              key={action}
              href={operationWorkOrderLink(action, index.projectId, targetId)}
            >
              {operationWorkOrderTitle(action)}
            </Link>
          ))}
        </nav>
      ) : (
        <p>
          This work order is read-only with its current status and permission.
        </p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved transitions for this work order</summary>
          {(
            [
              'work_order_issue',
              'work_order_progress',
              'measurement_reject',
              'work_order_cancel',
            ] as const
          ).map((operation) => (
            <OperationWorkOrderEditor
              key={operation}
              identity={{
                operation,
                projectId: index.projectId,
                recordId: targetId,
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

function WorkOrderActionsReview({
  index,
  targetId,
}: {
  index: OperationWorkOrderIndex;
  targetId: string;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const epoch = useRef<object>({}),
    running = useRef(false);
  useLayoutEffect(() => {
    return () => {
      epoch.current = {};
    };
  }, []);
  const source = index.sources.find(
    (item) => item.target.targetId === targetId,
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
            const confirmed = await requestOperationWorkOrderReview(
              source.actions[0] ?? 'work_order_issue',
              index.projectId,
              targetId,
              index.organizationId,
              source.target,
            );
            if (epoch.current !== own) return;
            setMessage(
              confirmed
                ? 'Current work order actions reviewed.'
                : 'The current work order source changed. Review these actions again before continuing.',
            );
            running.current = false;
            setBusy(false);
          })();
        }}
      >
        Review current work order actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function OperationWorkOrderWebForm({
  selection,
}: {
  selection: OperationWorkOrderSelection;
}) {
  const [pinnedSelection] = useState(() => structuredClone(selection));
  const changed = pinnedSelection.scope !== selection.scope;
  const [values, setValues] = useState<OperationWorkOrderForm>(() =>
    newOperationWorkOrderForm(selection.operation, selection.source),
  );
  const [original, setOriginal] = useState<{
    command: OperationWorkOrderCommand;
    submission: string;
  } | null>(null);
  const [receipt, setReceipt] = useState<OperationWorkOrderReceipt | null>(
    null,
  );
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
      operationWorkOrderCommand(
        selection.operation,
        selection.projectId,
        selection.source.target,
        values,
        selection.source,
        selection.choices,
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
        receiptOnly ? lookupOperationWorkOrder : submitOperationWorkOrder
      )(pinned.command, pinned.submission);
      if (epoch.current !== own) return;
      if (
        operationWorkOrderReceiptMatches(
          result,
          pinned.command,
          pinned.submission,
        )
      ) {
        setReceipt(result);
        setMessage('The exact original work order command is acknowledged.');
      } else
        setMessage(
          result.ok
            ? 'The acknowledgment did not match the original work order. Keep this original for receipt review.'
            : result.message,
        );
    } catch {
      if (epoch.current === own)
        setMessage(
          'The original outcome was not confirmed. Check its exact receipt before another work order command.',
        );
    } finally {
      if (epoch.current === own) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  const valid = operationWorkOrderCommand(
    selection.operation,
    selection.projectId,
    selection.source.target,
    values,
    selection.source,
    selection.choices,
  );
  return (
    <form
      className="max-w-3xl space-y-4 rounded border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send(false);
      }}
    >
      <OperationWorkOrderSourceSummary
        source={pinnedSelection.source}
        choices={pinnedSelection.choices}
      />
      {changed && (
        <p role="status">
          The current work order source changed. This original preparation
          remains held for review.
        </p>
      )}
      {original ? (
        <OperationWorkOrderRaw values={original.command.values} />
      ) : (
        <OperationWorkOrderFields
          operation={selection.operation}
          values={values}
          source={pinnedSelection.source}
          choices={pinnedSelection.choices}
          disabled={busy || !selection.submit || changed}
          change={setValues}
        />
      )}
      {!original && (
        <button
          className="bos-btn bos-btn-primary"
          disabled={busy || !selection.submit || !valid || changed}
        >
          {operationWorkOrderTitle(selection.operation)}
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
          Check original work order receipt
        </button>
      )}
      {receipt && (
        <p>
          Request {receipt.result.id} ·{' '}
          {receipt.result.status.replaceAll('_', ' ')} · version{' '}
          {receipt.result.version}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
