'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationPlan,
  lookupOperationPlan,
} from './operation-plan-actions';
import {
  newOperationPlanForm,
  operationPlanReceiptMatches,
} from './operation-plan-schema';
import {
  operationPlanActionSchema,
  operationPlanCommand,
  operationPlanReceiptSourceMatches,
  operationPlanIndex,
  operationPlanTitle,
  selectOperationPlan,
  type OperationPlanIndex,
  type OperationPlanSelection,
  type OperationPlanWorkspaceProps,
  type OperationPlanRawForm,
} from './operation-plan-model';
import { OperationPlanEditor } from './operation-plan-editor';
import {
  OperationPlanFields,
  OperationPlanRaw,
  OperationPlanSourceSummary,
} from './operation-plan-fields';
import { OperationPlanSavedCommands } from './operation-plan-saved';
import {
  operationPlanLink,
  requestOperationPlanReview,
} from './operation-plan-review';
import type {
  OperationPlanAction,
  OperationPlanCommand,
  OperationPlanReceipt,
  OperationPlanSource,
} from './operation-plan-types';

export function OperationPlanWorkspace({
  action = 'plan_create',
  recordId = null,
  ...props
}: OperationPlanWorkspaceProps & {
  action?: OperationPlanAction;
  recordId?: string | null;
}) {
  const index = operationPlanIndex(props);
  if (!index?.access.view)
    return (
      <p role="status">
        The complete current execution plan source is unavailable. Reopen this
        project with current access.
      </p>
    );
  return (
    <PlanContent
      key={[index.organizationId, index.projectId, action, recordId].join(':')}
      index={index}
      action={action}
      recordId={recordId}
    />
  );
}
function PlanContent({
  index,
  action,
  recordId,
}: {
  index: OperationPlanIndex;
  action: OperationPlanAction;
  recordId: string | null;
}) {
  if (action === 'plan_create' && recordId === null)
    return <PlanContracts index={index} />;
  if (recordId === null)
    return (
      <p role="status">
        Select an existing plan or revision to prepare this action.
      </p>
    );
  const selection = selectOperationPlan(index, action, recordId);
  if (!usesPhoneDraft())
    return selection ? (
      <OperationPlanWebForm selection={selection} />
    ) : (
      <p role="status">
        {index.reason ||
          'This plan source is not available with current access.'}
      </p>
    );
  return (
    <div className="space-y-4">
      {!selection && (
        <p role="status">
          {index.reason ||
            'The current execution plan source is missing. Its saved original can still be inspected with current read access.'}
        </p>
      )}
      <OperationPlanEditor
        identity={{ operation: action, projectId: index.projectId, recordId }}
        index={index}
        prepare
      />
      {action === 'plan_create' && (
        <OperationPlanSavedCommands projectId={index.projectId} />
      )}
    </div>
  );
}
function PlanContracts({ index }: { index: OperationPlanIndex }) {
  const plans = index.sources.filter((source) => source.kind === 'plan');
  return (
    <section className="space-y-4" aria-label="Choose execution plan contract">
      <h2>Choose an accepted contract</h2>
      <p>
        Each contract has its own plan preparation and saved original. A
        contract with an execution plan opens its existing record.
      </p>
      {!index.access.complete && <p role="status">{index.reason}</p>}
      {index.creations.map((source) => (
        <article
          className="space-y-2 rounded border p-3"
          key={source.target.contractId}
        >
          <p>
            <strong>{source.contract.number}</strong> ·{' '}
            {source.contract.status.replaceAll('_', ' ')}
          </p>
          <p>
            {source.estimate
              ? source.estimate.number +
                ' · approved estimate revision ' +
                source.estimate.revisionNumber
              : 'No current approved estimate'}
          </p>
          <Link
            className="bos-btn bos-btn-secondary"
            href={operationPlanLink(
              'plan_create',
              index.projectId,
              source.target.contractId,
            )}
          >
            Create plan for {source.contract.number}
          </Link>
        </article>
      ))}
      {plans.map((source) => (
        <p key={source.target.planId}>
          <Link
            href={
              '/dashboard/operations/execution_plans/' + source.target.planId
            }
          >
            Open {source.plan?.plan_number} · {source.contract.number}
          </Link>
        </p>
      ))}
      {index.access.complete && !index.creations.length && !plans.length && (
        <p>
          No complete accepted contract sources are available for execution
          planning.
        </p>
      )}
      {usesPhoneDraft() && (
        <OperationPlanSavedCommands projectId={index.projectId} />
      )}
    </section>
  );
}
export function OperationPlanEntry({
  action,
  projectId,
  recordId,
  planWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  recordId?: string | null | undefined;
  planWorkspace?: OperationPlanWorkspaceProps | null | undefined;
}) {
  const parsed = operationPlanActionSchema.safeParse(action),
    index = useMemo(() => operationPlanIndex(planWorkspace), [planWorkspace]);
  if (
    !parsed.success ||
    !index?.access.view ||
    (projectId && index.projectId !== projectId)
  )
    return (
      <p role="status">
        Open the complete current execution plan source before preparing this
        action. Earlier saved plan originals remain retained.
      </p>
    );
  return (
    <OperationPlanWorkspace
      {...index}
      action={parsed.data}
      recordId={recordId ?? null}
    />
  );
}
export function OperationPlanTransitions({
  planWorkspace,
  entity,
  recordId,
}: {
  planWorkspace?: OperationPlanWorkspaceProps | null | undefined;
  entity: 'execution_plans' | 'execution_plan_revisions';
  recordId: string;
}) {
  const index = operationPlanIndex(planWorkspace),
    kind = entity === 'execution_plans' ? 'plan' : 'revision';
  const source =
    index?.access.complete && index.access.view
      ? index.sources.find(
          (item) =>
            item.kind === kind &&
            (kind === 'plan'
              ? item.target.planId === recordId
              : item.target.revisionId === recordId),
        )
      : null;
  if (!index || !source)
    return (
      <p role="status">
        Refresh this execution record to review its complete plan, approved
        estimate, saved revision snapshot and available actions.
      </p>
    );
  const operations: readonly OperationPlanAction[] =
    kind === 'plan'
      ? ['plan_revise', 'plan_status']
      : ['plan_refresh', 'plan_approve'];
  const revisions =
    kind === 'plan'
      ? index.sources.filter(
          (item) =>
            item.kind === 'revision' &&
            item.target.planId === source.target.planId,
        )
      : [];
  return (
    <section className="space-y-4" aria-label="Execution plan actions">
      <OperationPlanSourceSummary source={source} />
      {usesPhoneDraft() && (
        <PlanActionsReview index={index} source={source} recordId={recordId} />
      )}
      {source.actions.length ? (
        <nav
          className="bos-inline-actions"
          aria-label="Current execution plan actions"
        >
          {source.actions.map((action) => (
            <Link
              className="bos-btn bos-btn-secondary"
              key={action}
              href={operationPlanLink(action, index.projectId, recordId)}
            >
              {operationPlanTitle(action)}
            </Link>
          ))}
        </nav>
      ) : (
        <p>
          This plan source is read-only with its current status and permission.
        </p>
      )}
      {revisions.length > 0 && (
        <section aria-label="Plan revision history">
          <h3>Plan revisions</h3>
          <p>Open a revision to inspect its own complete saved snapshot.</p>
          {revisions.map((item) => (
            <p key={item.target.revisionId}>
              <Link
                href={
                  '/dashboard/operations/execution_plan_revisions/' +
                  item.target.revisionId
                }
              >
                Revision {item.revision?.number} ·{' '}
                {item.revision?.status.replaceAll('_', ' ')}
              </Link>
            </p>
          ))}
        </section>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved actions for this plan source</summary>
          {operations.map((operation) => (
            <OperationPlanEditor
              key={operation}
              identity={{ operation, projectId: index.projectId, recordId }}
              index={index}
              readOnly
            />
          ))}
        </details>
      )}
    </section>
  );
}
function PlanActionsReview({
  index,
  source,
  recordId,
}: {
  index: OperationPlanIndex;
  source: OperationPlanSource;
  recordId: string;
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
        'Current execution plan access changed. Reopen this record with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoked);
    return () => {
      epoch.current = {};
      window.removeEventListener('business-access-revoked', revoked);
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
            const own = epoch.current;
            running.current = true;
            setBusy(true);
            const confirmed = await requestOperationPlanReview(
              source.actions[0] ??
                (source.kind === 'plan' ? 'plan_status' : 'plan_approve'),
              index.projectId,
              recordId,
              index.organizationId,
              source.target,
            );
            if (epoch.current !== own) return;
            setMessage(
              confirmed
                ? 'Current execution plan actions reviewed.'
                : 'The current execution plan source changed. Review these actions again before continuing.',
            );
            running.current = false;
            setBusy(false);
          })();
        }}
      >
        Review current execution plan actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function OperationPlanWebForm({
  selection,
}: {
  selection: OperationPlanSelection;
}) {
  const [pinnedSelection] = useState(() => structuredClone(selection));
  const changed = pinnedSelection.scope !== selection.scope;
  const [values, setValues] = useState<OperationPlanRawForm>(() =>
    newOperationPlanForm(selection.operation, selection.source),
  );
  const [original, setOriginal] = useState<{
    command: OperationPlanCommand;
    submission: string;
  } | null>(null);
  const [receipt, setReceipt] = useState<OperationPlanReceipt | null>(null);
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
      operationPlanCommand(
        selection.operation,
        selection.projectId,
        selection.source.target,
        values,
        selection.source,
        selection.managers,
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
        receiptOnly ? lookupOperationPlan : submitOperationPlan
      )(pinned.command, pinned.submission);
      if (epoch.current !== own) return;
      if (
        operationPlanReceiptMatches(
          result,
          pinned.command,
          pinned.submission,
        ) &&
        operationPlanReceiptSourceMatches(result, pinnedSelection.source)
      ) {
        setReceipt(result);
        setMessage(
          'The exact original execution plan command is acknowledged.',
        );
      } else
        setMessage(
          result.ok
            ? 'The acknowledgment did not match the original execution plan. Keep this original for receipt review.'
            : result.message,
        );
    } catch {
      if (epoch.current === own)
        setMessage(
          'The original outcome was not confirmed. Check its exact receipt before another execution plan command.',
        );
    } finally {
      if (epoch.current === own) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  const valid = operationPlanCommand(
    selection.operation,
    selection.projectId,
    selection.source.target,
    values,
    selection.source,
    selection.managers,
  );
  return (
    <form
      className="max-w-3xl space-y-4 rounded border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send(false);
      }}
    >
      <OperationPlanSourceSummary
        source={pinnedSelection.source}
        managers={pinnedSelection.managers}
        original
      />
      {changed && (
        <p role="status">
          The current execution plan source changed. This original preparation
          remains held for review.
        </p>
      )}
      {original ? (
        <OperationPlanRaw values={original.command.values} />
      ) : (
        <OperationPlanFields
          operation={selection.operation}
          values={values}
          source={pinnedSelection.source}
          managers={pinnedSelection.managers}
          disabled={busy || !selection.submit || changed}
          change={setValues}
        />
      )}
      {!original && (
        <button
          className="bos-btn bos-btn-primary"
          disabled={busy || !selection.submit || !valid || changed}
        >
          {operationPlanTitle(selection.operation)}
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
          Check original execution plan receipt
        </button>
      )}
      {receipt && (
        <p>
          Execution plan {receipt.result.id} ·{' '}
          {receipt.result.status.replaceAll('_', ' ')} · version{' '}
          {receipt.result.version} · plan version {receipt.result.planVersion} ·{' '}
          {receipt.result.planStatus.replaceAll('_', ' ')}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
