'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationSnag,
  lookupOperationSnag,
} from './operation-snag-actions';
import { newOperationSnagForm } from './operation-snag-form';
import {
  operationSnagActionSchema,
  operationSnagIdentitySchema,
  operationSnagIndex,
  operationSnagReceiptMatches,
  operationSnagSubmission,
  operationSnagTitle,
  operationSnagUuidSchema,
  parseOperationSnagRaw,
  reviewOperationSnag,
  sameOperationSnagReview,
} from './operation-snag-model';
import { OperationSnagEditor } from './operation-snag-editor';
import {
  OperationSnagFields,
  OperationSnagRaw,
  OperationSnagSourceSummary,
} from './operation-snag-fields';
import { OperationSnagSavedCommands } from './operation-snag-saved';
import {
  operationSnagLink,
  requestOperationSnagReview,
} from './operation-snag-review';
import {
  OPERATION_SNAG_ACTIONS,
  type OperationSnagAction,
  type OperationSnagCommand,
  type OperationSnagContext,
  type OperationSnagForm,
  type OperationSnagIdentity,
  type OperationSnagReceipt,
  type OperationSnagSource,
} from './operation-snag-types';

export function OperationSnagWorkspace({
  action,
  identity = null,
  ...props
}: OperationSnagContext & {
  action: OperationSnagAction;
  identity?: OperationSnagIdentity | null;
}) {
  const index = operationSnagIndex(props),
    parsed = operationSnagActionSchema.safeParse(action);
  if (
    !index?.access.view ||
    !parsed.success ||
    (identity !== null &&
      (!operationSnagIdentitySchema.safeParse(identity).success ||
        identity.operation !== action ||
        identity.projectId !== index.projectId))
  )
    return (
      <p role="status">
        The current snag source is unavailable. Reopen this project with current
        snag access.
      </p>
    );
  return (
    <SnagContent
      key={[
        index.organizationId,
        index.projectId,
        action,
        identity?.mode,
        identity?.recordId,
      ].join(':')}
      index={index}
      action={action}
      identity={identity}
    />
  );
}
function SnagContent({
  index,
  action,
  identity,
}: {
  index: OperationSnagContext;
  action: OperationSnagAction;
  identity: OperationSnagIdentity | null;
}) {
  const router = useRouter();
  if (!identity)
    return action === 'snag_create' && !usesPhoneDraft() ? (
      <HostedSnagCreation index={index} />
    ) : (
      <SnagPreparations index={index} action={action} />
    );
  if (!usesPhoneDraft())
    return <OperationSnagWebForm index={index} identity={identity} />;
  return (
    <div className="space-y-4">
      {index.reason && <p role="status">{index.reason}</p>}
      <OperationSnagEditor identity={identity} index={index} prepare />
      {identity.mode === 'creation' && (
        <>
          <Link
            href={
              '/dashboard/operations/command/snag_create?project=' +
              index.projectId
            }
          >
            Prepare another independent snag
          </Link>
          <OperationSnagSavedCommands
            projectId={index.projectId}
            operation={action}
            onResume={(saved) => router.push(operationSnagLink(saved))}
          />
        </>
      )}
    </div>
  );
}
function SnagPreparations({
  index,
  action,
}: {
  index: OperationSnagContext;
  action: OperationSnagAction;
}) {
  const router = useRouter(),
    create = action === 'snag_create';
  return (
    <section className="space-y-4" aria-label="Independent snag preparations">
      <h2>{create ? 'Independent snag preparations' : 'Choose a snag'}</h2>
      {create && (
        <p>
          Each snag keeps its own raw preparation. Another snag can be prepared
          while an earlier command waits for its original receipt.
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
              operationSnagLink({
                operation: 'snag_create',
                projectId: index.projectId,
                mode: 'creation',
                recordId: crypto.randomUUID(),
              }),
            )
          }
        >
          Start independent snag preparation
        </button>
      )}
      <ul>
        {index.records.map(({ record, actions }) => (
          <li key={record.id}>
            <Link href={'/dashboard/operations/project_snags/' + record.id}>
              {record.number} · {record.title} ·{' '}
              {record.status.replaceAll('_', ' ')}
            </Link>
            {!create &&
              actions.some((authority) => authority.operation === action) && (
                <>
                  {' '}
                  <Link
                    href={operationSnagLink({
                      operation: action,
                      projectId: index.projectId,
                      mode: 'record',
                      recordId: record.id,
                    })}
                  >
                    {operationSnagTitle(action)}
                  </Link>
                </>
              )}
          </li>
        ))}
      </ul>
      {usesPhoneDraft() && (
        <OperationSnagSavedCommands
          projectId={index.projectId}
          operation={action}
          onResume={(saved) => router.push(operationSnagLink(saved))}
        />
      )}
    </section>
  );
}

export function OperationSnagEntry({
  action,
  initial = {},
  context,
}: {
  action: string;
  initial?: Record<string, unknown> | undefined;
  context?: OperationSnagContext | null | undefined;
}) {
  const parsed = operationSnagActionSchema.safeParse(action),
    index = operationSnagIndex(context);
  if (
    !parsed.success ||
    !index?.access.view ||
    (initial.project_id !== undefined &&
      initial.project_id !== index.projectId) ||
    (initial.id != null && initial.draft_id != null)
  )
    return (
      <p role="status">
        Open the complete current snag source before preparing this action.
        Earlier saved originals remain retained.
      </p>
    );
  const record = initial.id,
    draft = initial.draft_id;
  const selected =
    record != null || draft != null
      ? operationSnagIdentitySchema.safeParse({
          operation: parsed.data,
          projectId: index.projectId,
          mode: draft != null ? 'creation' : 'record',
          recordId: draft ?? record,
        })
      : null;
  if (selected && !selected.success)
    return (
      <p role="status">
        The selected snag identity is invalid. Reopen its current project.
      </p>
    );
  return (
    <OperationSnagWorkspace
      {...index}
      action={parsed.data}
      identity={selected?.success ? selected.data : null}
    />
  );
}

export function OperationSnagSiteForm({
  project,
  snagWorkspace,
}: {
  project: string;
  snagWorkspace?: OperationSnagContext | null | undefined;
}) {
  const index = operationSnagIndex(snagWorkspace);
  if (!index?.access.view || index.projectId !== project)
    return (
      <p role="status">
        Open the current snag workspace to prepare a snag for this project.
      </p>
    );
  return usesPhoneDraft() ? (
    <OperationSnagWorkspace {...index} action="snag_create" />
  ) : (
    <HostedSnagCreation index={index} submitLabel="Save" />
  );
}

export function OperationSnagRecordWorkspace({
  context,
  snagWorkspace,
  projectId,
  recordId,
}: {
  context?: OperationSnagContext | null | undefined;
  snagWorkspace?: OperationSnagContext | null | undefined;
  projectId?: string | undefined;
  recordId: string;
}) {
  const index = operationSnagIndex(context ?? snagWorkspace);
  if (
    !index?.access.view ||
    (projectId !== undefined && index.projectId !== projectId) ||
    !operationSnagUuidSchema.safeParse(recordId).success
  )
    return (
      <p role="status">
        Refresh this snag to inspect its original record and available actions.
      </p>
    );
  const entry = index.records.find((item) => item.record.id === recordId);
  const identity: OperationSnagIdentity = {
    operation: 'snag_assign',
    projectId: index.projectId,
    mode: 'record',
    recordId,
  };
  return (
    <section className="space-y-4" aria-label="Snag actions">
      {entry && (
        <>
          <h3>
            {entry.record.number} · {entry.record.title}
          </h3>
          <p>
            {entry.record.status.replaceAll('_', ' ')} · version{' '}
            {entry.record.version} · {entry.record.priority}
          </p>
          <p className="whitespace-pre-wrap">{entry.record.description}</p>
          {entry.blockers.map((message) => (
            <p role="status" key={message}>
              {message}
            </p>
          ))}
        </>
      )}
      {entry && usesPhoneDraft() && (
        <SnagActionsReview index={index} identity={identity} />
      )}
      <nav className="bos-inline-actions" aria-label="Current snag actions">
        {entry?.actions.map((authority) => (
          <Link
            className="bos-btn bos-btn-secondary"
            key={authority.operation}
            href={operationSnagLink({
              ...identity,
              operation: authority.operation,
            })}
          >
            {operationSnagTitle(authority.operation)}
          </Link>
        ))}
      </nav>
      {!entry?.actions.length && (
        <p>
          Current access permits original snag review. Saved originals remain
          available.
        </p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved snag actions for this record</summary>
          {OPERATION_SNAG_ACTIONS.filter(
            (operation) => operation !== 'snag_create',
          ).map((operation) => (
            <OperationSnagEditor
              key={operation}
              identity={{ ...identity, operation }}
              index={index}
              readOnly
            />
          ))}
        </details>
      )}
    </section>
  );
}
function SnagActionsReview({
  index,
  identity,
}: {
  index: OperationSnagContext;
  identity: OperationSnagIdentity;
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
        'Current snag access changed. Reopen the record with current access.',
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
            const ok = await requestOperationSnagReview(
              identity,
              index.organizationId,
              null,
            );
            if (epoch.current !== own) return;
            running.current = false;
            setBusy(false);
            setMessage(
              ok
                ? 'Current snag actions reviewed.'
                : 'The selected source changed. Review these actions again before continuing.',
            );
          })();
        }}
      >
        Review current snag actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function HostedSnagCreation({
  index,
  submitLabel,
}: {
  index: OperationSnagContext;
  submitLabel?: string;
}) {
  const [identity] = useState<OperationSnagIdentity>(() => ({
    operation: 'snag_create',
    projectId: index.projectId,
    mode: 'creation',
    recordId: crypto.randomUUID(),
  }));
  return (
    <OperationSnagWebForm
      identity={identity}
      index={index}
      {...(submitLabel ? { submitLabel } : {})}
    />
  );
}
export function OperationSnagWebForm({
  index,
  identity,
  submitLabel,
}: {
  index: OperationSnagContext;
  identity: OperationSnagIdentity;
  submitLabel?: string;
}) {
  const [pinned] = useState(() => structuredClone(index)),
    [values, setValues] = useState<OperationSnagForm | null>(() => {
      const record = index.records.find(
        (entry) => entry.record.id === identity.recordId,
      )?.record;
      if (identity.mode === 'record' && !record) return null;
      return parseOperationSnagRaw(
        identity.operation,
        newOperationSnagForm(
          identity.operation,
          identity.projectId,
          record ?? null,
        ),
      );
    }),
    [original, setOriginal] = useState<{
      command: OperationSnagCommand;
      source: OperationSnagSource;
      submission: string;
    } | null>(null),
    [receipt, setReceipt] = useState<OperationSnagReceipt | null>(null),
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
        'Current snag access changed. Reopen the original with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      epoch.current = {};
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  if (revoked)
    return (
      <p role="status">
        Current snag access changed. Reopen the original with current access.
      </p>
    );
  if (!values)
    return (
      <div>
        <p role="status">
          The exact current snag fields are unavailable or exceed this
          preparation&apos;s capacity. The original record remains readable.
        </p>
        <pre
          className="whitespace-pre-wrap break-words"
          aria-label="Current snag record"
        >
          {JSON.stringify(
            index.records.find((entry) => entry.record.id === identity.recordId)
              ?.record ?? null,
            null,
            2,
          )}
        </pre>
      </div>
    );
  const reviewed = reviewOperationSnag(pinned, identity, values),
    current = reviewOperationSnag(index, identity, values),
    changed = !sameOperationSnagReview(reviewed, current);
  let ready: ReturnType<typeof operationSnagSubmission> | null = null,
    invalid = '';
  try {
    ready = operationSnagSubmission(identity, values, reviewed);
  } catch (error) {
    invalid =
      error instanceof Error
        ? error.message
        : 'Review the snag fields before submitting.';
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
        receiptOnly ? lookupOperationSnag : submitOperationSnag
      )(submitted.command, submitted.submission);
      if (epoch.current !== own) return;
      const matches = await operationSnagReceiptMatches(
        result,
        submitted.command,
        submitted.submission,
        submitted.source,
      );
      if (epoch.current !== own) return;
      if (matches && result.ok) {
        setReceipt(result);
        setMessage('The exact original snag command is acknowledged.');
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
      <OperationSnagSourceSummary
        source={original?.source ?? reviewed}
        original={original !== null}
      />
      {changed && (
        <p role="status">
          The current snag source changed. This original preparation remains
          held for review.
        </p>
      )}
      {original ? (
        <OperationSnagRaw values={original.command.values} />
      ) : (
        <OperationSnagFields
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
          {submitLabel ?? operationSnagTitle(identity.operation)}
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
          Check original snag receipt
        </button>
      )}
      {receipt && (
        <p>
          Snag {receipt.result.record.number} ·{' '}
          {receipt.result.status.replaceAll('_', ' ')} · version{' '}
          {receipt.result.version}.{' '}
          <Link
            href={'/dashboard/operations/project_snags/' + receipt.result.id}
          >
            Open snag record
          </Link>
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
