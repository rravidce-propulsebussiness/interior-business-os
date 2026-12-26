'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationStructure,
  lookupOperationStructure,
} from './operation-structure-actions';
import { newOperationStructureForm } from './operation-structure-form';
import {
  operationStructureActionSchema,
  operationStructureCommand,
  operationStructureEntity,
  operationStructureIdentitySchema,
  operationStructureIndex,
  operationStructureOriginalSource,
  operationStructureReceiptMatches,
  operationStructureReceiptSourceMatches,
  operationStructureTitle,
  selectOperationStructure,
  type OperationStructureIndex,
  type OperationStructureSelection,
  type OperationStructureWorkspaceProps,
} from './operation-structure-model';
import type {
  OperationStructureAction,
  OperationStructureCommand,
  OperationStructureEntity,
  OperationStructureForm,
  OperationStructureIdentity,
  OperationStructureReceipt,
  OperationStructureSource,
} from './operation-structure-types';
import { OperationStructureEditor } from './operation-structure-editor';
import {
  OperationStructureFields,
  OperationStructureRaw,
  OperationStructureSourceSummary,
} from './operation-structure-fields';
import { OperationStructureSavedCommands } from './operation-structure-saved';
import {
  operationStructureLink,
  requestOperationStructureReview,
} from './operation-structure-review';

export function OperationStructureWorkspace({
  action,
  identity = null,
  planId = null,
  ...props
}: OperationStructureWorkspaceProps & {
  action: OperationStructureAction;
  identity?: OperationStructureIdentity | null;
  planId?: string | null;
}) {
  const index = operationStructureIndex(props),
    parsed = operationStructureActionSchema.safeParse(action);
  if (
    !index?.access.view ||
    !parsed.success ||
    operationStructureEntity(action) !== index.entity ||
    (planId !== null && !z.uuid().safeParse(planId).success) ||
    (identity !== null &&
      (!operationStructureIdentitySchema.safeParse(identity).success ||
        identity.operation !== action ||
        identity.projectId !== index.projectId ||
        (planId && identity.planId !== planId)))
  )
    return (
      <p role="status">
        The current structure source is unavailable. Reopen this project with
        current access.
      </p>
    );
  return (
    <StructureContent
      key={[
        index.organizationId,
        index.projectId,
        action,
        planId,
        identity?.mode,
        identity?.recordId,
      ].join(':')}
      index={index}
      action={action}
      planId={planId}
      identity={identity}
    />
  );
}
function StructureContent({
  index,
  action,
  planId,
  identity,
}: {
  index: OperationStructureIndex;
  action: OperationStructureAction;
  planId: string | null;
  identity: OperationStructureIdentity | null;
}) {
  const router = useRouter();
  if (!identity)
    return <StructurePlans index={index} action={action} planId={planId} />;
  const selected = selectOperationStructure(index, identity);
  if (!usesPhoneDraft())
    return selected ? (
      <OperationStructureWebForm selection={selected} />
    ) : (
      <p role="status">
        {index.reason ||
          'This structure source is not available for authoring with current access.'}
      </p>
    );
  return (
    <div className="space-y-4">
      {!selected && (
        <p role="status">
          {index.reason ||
            'Current authoring choices are unavailable. Its original record and raw preparation remain inspectable with current record access.'}
        </p>
      )}
      <OperationStructureEditor
        identity={identity}
        index={index}
        prepare
        readOnly={!index.access.executionView}
      />
      {identity.mode === 'creation' && (
        <>
          <Link
            href={
              '/dashboard/operations/command/' +
              action +
              '?project=' +
              index.projectId +
              '&plan=' +
              identity.planId
            }
          >
            Prepare another independent record
          </Link>
          <OperationStructureSavedCommands
            projectId={index.projectId}
            planId={identity.planId}
            operation={action}
            onResume={(saved) => router.push(operationStructureLink(saved))}
          />
        </>
      )}
    </div>
  );
}
function StructurePlans({
  index,
  action,
  planId,
}: {
  index: OperationStructureIndex;
  action: OperationStructureAction;
  planId: string | null;
}) {
  const router = useRouter(),
    creation = action.startsWith('save_');
  const available =
    index.access.executionView && index.access.complete ? index.creations : [];
  const source = planId
    ? available.find((item) => item.target.planId === planId)
    : null;
  return (
    <section className="space-y-4" aria-label="Choose structure plan">
      <h2>{planId ? 'Independent record preparations' : 'Choose a plan'}</h2>
      <p>
        Each new record uses its own saved preparation. Another record can be
        prepared while an earlier command is queued or waiting for its original
        receipt.
      </p>
      {index.reason && <p role="status">{index.reason}</p>}
      {!creation && (
        <p>Select an existing task to review its dependency changes.</p>
      )}
      {!planId &&
        creation &&
        available.map((item, i) => (
          <article className="rounded border p-3" key={item.plan.id}>
            <h3>Plan {i + 1}</h3>
            <p>
              {item.plan.status.replaceAll('_', ' ')} · version{' '}
              {item.plan.version}
            </p>
            <details>
              <summary>Plan identity</summary>
              <code>{item.plan.id}</code>
            </details>
            <Link
              href={
                '/dashboard/operations/command/' +
                action +
                '?project=' +
                index.projectId +
                '&plan=' +
                item.plan.id
              }
            >
              Prepare record for this plan
            </Link>
          </article>
        ))}
      {planId && creation && (
        <>
          {source ? (
            <>
              <p>
                Plan status: {source.plan.status.replaceAll('_', ' ')} · version{' '}
                {source.plan.version}
              </p>
              <button
                type="button"
                className="bos-btn bos-btn-primary"
                disabled={
                  !index.access.submit || !source.actions.includes(action)
                }
                onClick={() =>
                  router.push(
                    operationStructureLink({
                      operation: action,
                      projectId: index.projectId,
                      planId,
                      mode: 'creation',
                      recordId: crypto.randomUUID(),
                    }),
                  )
                }
              >
                Start independent record preparation
              </button>
            </>
          ) : (
            <p>No complete creation source is available for this plan.</p>
          )}
        </>
      )}
      {index.access.executionView &&
        index.sources
          .filter((item) => !planId || item.target.planId === planId)
          .map((item) => (
            <p key={item.record!.id}>
              <Link
                href={
                  '/dashboard/operations/' +
                  index.entity +
                  '/' +
                  item.record!.id
                }
              >
                {'title' in item.record!
                  ? item.record!.title
                  : item.record!.name}
              </Link>
            </p>
          ))}
      {usesPhoneDraft() && (
        <OperationStructureSavedCommands
          projectId={index.projectId}
          {...(planId ? { planId } : {})}
          operation={action}
          onResume={(saved) => router.push(operationStructureLink(saved))}
        />
      )}
    </section>
  );
}
export function OperationStructureEntry({
  action,
  projectId,
  planId,
  recordId,
  draftId,
  structureWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  planId?: string | null | undefined;
  recordId?: string | null | undefined;
  draftId?: string | null | undefined;
  structureWorkspace?: OperationStructureWorkspaceProps | null | undefined;
}) {
  const parsed = operationStructureActionSchema.safeParse(action),
    index = useMemo(
      () => operationStructureIndex(structureWorkspace),
      [structureWorkspace],
    );
  if (
    !parsed.success ||
    !index?.access.view ||
    (projectId && projectId !== index.projectId) ||
    (recordId && draftId)
  )
    return (
      <p role="status">
        Open the complete current structure source before preparing this action.
        Earlier saved originals remain retained.
      </p>
    );
  const selectedPlan =
    planId ??
    (recordId
      ? index.sources.find((source) => source.target.recordId === recordId)
          ?.target.planId
      : null) ??
    null;
  const identity =
    recordId || draftId
      ? operationStructureIdentitySchema.safeParse({
          operation: parsed.data,
          projectId: index.projectId,
          planId: selectedPlan,
          mode: draftId ? 'creation' : 'record',
          recordId: draftId ?? recordId,
        })
      : null;
  if (identity && !identity.success)
    return (
      <p role="status">
        The selected structure identity is invalid. Reopen its current plan.
      </p>
    );
  return (
    <OperationStructureWorkspace
      {...index}
      action={parsed.data}
      planId={selectedPlan}
      identity={identity?.success ? identity.data : null}
    />
  );
}
export function OperationStructureTransitions({
  structureWorkspace,
  entity,
  projectId,
  planId,
  recordId,
}: {
  structureWorkspace?: OperationStructureWorkspaceProps | null | undefined;
  entity: OperationStructureEntity;
  projectId: string;
  planId: string;
  recordId: string;
}) {
  const index = operationStructureIndex(structureWorkspace);
  if (
    !index?.access.view ||
    index.projectId !== projectId ||
    index.entity !== entity ||
    ![projectId, planId, recordId].every((id) => z.uuid().safeParse(id).success)
  )
    return (
      <p role="status">
        Refresh this record to inspect its original structure and available
        actions.
      </p>
    );
  const source = index.sources.find(
      (item) =>
        item.target.planId === planId && item.target.recordId === recordId,
    ),
    operation = ('save_' + entity) as OperationStructureAction;
  const identity: OperationStructureIdentity = {
    operation,
    projectId,
    planId,
    mode: 'record',
    recordId,
  };
  const operations: OperationStructureAction[] =
    entity === 'project_tasks'
      ? [operation, 'dependency_add', 'dependency_remove']
      : [operation];
  return (
    <section className="space-y-4" aria-label="Structure actions">
      {source && (
        <OperationStructureSourceSummary
          source={source}
          choices={index.choices}
        />
      )}
      {source && usesPhoneDraft() && (
        <StructureActionsReview
          index={index}
          source={source}
          identity={identity}
        />
      )}
      {source?.actions.length ? (
        <nav
          className="bos-inline-actions"
          aria-label="Current structure actions"
        >
          {source.actions.map((action) => (
            <Link
              className="bos-btn bos-btn-secondary"
              key={action}
              href={operationStructureLink({ ...identity, operation: action })}
            >
              {operationStructureTitle(action)}
            </Link>
          ))}
        </nav>
      ) : (
        <p>
          Current access permits original record review. Complete execution and
          reference access is required to author a change.
        </p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved structure actions for this record</summary>
          {operations.map((action) => (
            <OperationStructureEditor
              key={action}
              identity={{ ...identity, operation: action }}
              index={index}
              readOnly
            />
          ))}
        </details>
      )}
    </section>
  );
}
function StructureActionsReview({
  index,
  source,
  identity,
}: {
  index: OperationStructureIndex;
  source: OperationStructureSource;
  identity: OperationStructureIdentity;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const running = useRef(false),
    epoch = useRef<object>({});
  useLayoutEffect(() => {
    const revoke = () => {
      epoch.current = {};
      running.current = false;
      setBusy(false);
      setMessage(
        'Current record access changed. Reopen the original with current access.',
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
            const own = epoch.current;
            running.current = true;
            setBusy(true);
            const ok = await requestOperationStructureReview(
              identity,
              index.organizationId,
              source.target,
            );
            if (epoch.current !== own) return;
            running.current = false;
            setBusy(false);
            setMessage(
              ok
                ? 'Current structure actions reviewed.'
                : 'The selected source changed. Review these actions again before continuing.',
            );
          })();
        }}
      >
        Review current structure actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
function OperationStructureWebForm({
  selection,
}: {
  selection: OperationStructureSelection;
}) {
  const [pinned] = useState(() => structuredClone(selection)),
    changed = pinned.scope !== selection.scope;
  const [values, setValues] = useState<OperationStructureForm>(() =>
    newOperationStructureForm(
      selection.operation,
      selection.projectId,
      selection.planId,
      operationStructureOriginalSource(selection.source),
    ),
  );
  const [original, setOriginal] = useState<{
      command: OperationStructureCommand;
      submission: string;
    } | null>(null),
    [receipt, setReceipt] = useState<OperationStructureReceipt | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const epoch = useRef<object>({}),
    running = useRef(false);
  useLayoutEffect(
    () => () => {
      epoch.current = {};
    },
    [],
  );
  const valid = operationStructureCommand(
    selection.operation,
    selection.projectId,
    selection.source.target,
    values,
    selection.source,
    selection.choices,
  );
  const send = async (receiptOnly: boolean) => {
    if (
      running.current ||
      receipt ||
      (!receiptOnly && (original || changed || !selection.submit))
    )
      return;
    const command = original?.command ?? valid;
    if (!command || (receiptOnly && !original)) return;
    const submitted = original ?? {
        command: structuredClone(command),
        submission: crypto.randomUUID(),
      },
      own = epoch.current;
    running.current = true;
    setBusy(true);
    setOriginal(submitted);
    setMessage('');
    try {
      const result = await (
        receiptOnly ? lookupOperationStructure : submitOperationStructure
      )(submitted.command, submitted.submission);
      if (epoch.current !== own) return;
      if (
        operationStructureReceiptMatches(
          result,
          submitted.command,
          submitted.submission,
        ) &&
        operationStructureReceiptSourceMatches(
          result,
          operationStructureOriginalSource(pinned.source),
        )
      ) {
        setReceipt(result);
        setMessage('The exact original structure command is acknowledged.');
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
      <OperationStructureSourceSummary
        source={operationStructureOriginalSource(pinned.source)}
        original
      />
      {changed && (
        <p role="status">
          The current structure source changed. This original preparation
          remains held for review.
        </p>
      )}
      {original ? (
        <OperationStructureRaw values={original.command.values} />
      ) : (
        <OperationStructureFields
          operation={selection.operation}
          values={values}
          source={{
            ...operationStructureOriginalSource(pinned.source),
            target: pinned.source.target,
          }}
          choices={pinned.choices}
          contractId={pinned.source.plan.contractId}
          keptReferences={pinned.source.keptReferences}
          disabled={busy || !selection.submit || changed}
          change={setValues}
        />
      )}
      {!original && (
        <button
          className="bos-btn bos-btn-primary"
          disabled={busy || !selection.submit || !valid || changed}
        >
          {operationStructureTitle(selection.operation)}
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
          Check original structure receipt
        </button>
      )}
      {receipt && (
        <p>
          Structure record {receipt.result.id} · version{' '}
          {receipt.result.version}. Plan version {receipt.result.planVersion}{' '}
          and revision version {receipt.result.revisionVersion} are unchanged.
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
