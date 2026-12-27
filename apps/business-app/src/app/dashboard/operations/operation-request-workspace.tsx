'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationRequest,
  lookupOperationRequest,
} from './operation-request-actions';
import {
  newOperationRequestForm,
  operationRequestReceiptMatches,
} from './operation-request-schema';
import {
  operationRequestActionSchema,
  operationRequestCommand,
  operationRequestIndex,
  operationRequestTitle,
  selectOperationRequest,
  type OperationRequestIndex,
  type OperationRequestSelection,
  type OperationRequestWorkspaceProps,
} from './operation-request-model';
import {
  operationRequestKey,
  type OperationRequestIdentity,
} from './operation-request-native';
import { OperationRequestEditor } from './operation-request-editor';
import {
  OperationRequestFields,
  OperationRequestRaw,
  OperationRequestSourceSummary,
} from './operation-request-fields';
import { OperationRequestSavedCommands } from './operation-request-saved';
import {
  operationRequestLink,
  requestOperationRequestReview,
} from './operation-request-review';
import type {
  OperationRequestAction,
  OperationRequestCommand,
  OperationRequestForm,
  OperationRequestReceipt,
} from './operation-request-types';

export function OperationRequestWorkspace({
  action = 'request_create',
  requestId = null,
  ...props
}: OperationRequestWorkspaceProps & {
  action?: OperationRequestAction;
  requestId?: string | null;
}) {
  const index = operationRequestIndex(props);
  if (!index?.access.view)
    return (
      <p role="status">
        The complete current request source is unavailable. Reopen this project
        with current access.
      </p>
    );
  return (
    <RequestContent
      key={
        index.organizationId +
        ':' +
        index.projectId +
        ':' +
        action +
        ':' +
        requestId
      }
      index={index}
      action={action}
      requestId={requestId}
    />
  );
}
function RequestContent({
  index,
  action,
  requestId,
}: {
  index: OperationRequestIndex;
  action: OperationRequestAction;
  requestId: string | null;
}) {
  const selection = selectOperationRequest(index, action, requestId);
  if (!usesPhoneDraft())
    return selection ? (
      <OperationRequestWebForm selection={selection} />
    ) : (
      <p role="status">
        {index.reason ||
          'This request is not available in the complete current source.'}
      </p>
    );
  if (action === 'request_create' && requestId === null)
    return <RequestCreations index={index} />;
  if (requestId === null)
    return (
      <p role="status">
        Select an existing request to prepare this transition.
      </p>
    );
  return (
    <div className="space-y-4">
      {!selection && (
        <p role="status">
          {index.reason ||
            'The current request source is missing. Its saved original can still be inspected with current read access.'}
        </p>
      )}
      <OperationRequestEditor
        identity={{
          operation: action,
          projectId: index.projectId,
          recordId: requestId,
        }}
        index={index}
        prepare
      />
    </div>
  );
}
function RequestCreations({ index }: { index: OperationRequestIndex }) {
  const selection = selectOperationRequest(index, 'request_create', null);
  const [drafts, setDrafts] = useState<OperationRequestIdentity[]>([]);
  const include = (identity: OperationRequestIdentity) => {
    if (
      identity.operation !== 'request_create' ||
      identity.projectId !== index.projectId
    )
      return;
    setDrafts((prior) =>
      prior.some(
        (row) => operationRequestKey(row) === operationRequestKey(identity),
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
      aria-label="Independent material request preparations"
    >
      <p>
        Each new preparation is saved separately. You can prepare another
        request while an earlier request is queued or waiting for its original
        confirmation.
      </p>
      {!selection?.submit && (
        <p role="status">
          {index.reason ||
            'Current access permits request review only. Saved originals remain available.'}
        </p>
      )}
      <button
        type="button"
        className="bos-btn bos-btn-primary"
        disabled={!selection?.submit}
        onClick={() =>
          include({
            operation: 'request_create',
            projectId: index.projectId,
            recordId: crypto.randomUUID(),
          })
        }
      >
        Prepare another material request
      </button>
      {drafts.map((identity) => (
        <OperationRequestEditor
          key={identity.recordId}
          identity={identity}
          index={index}
          prepare
        />
      ))}
      <OperationRequestSavedCommands
        projectId={index.projectId}
        onResume={include}
      />
    </section>
  );
}
export function OperationRequestEntry({
  action,
  projectId,
  requestId,
  requestWorkspace,
}: {
  action: string;
  projectId?: string | undefined;
  requestId?: string | null | undefined;
  requestWorkspace?: OperationRequestWorkspaceProps | null | undefined;
}) {
  const parsed = operationRequestActionSchema.safeParse(action);
  const index = useMemo(
    () => operationRequestIndex(requestWorkspace),
    [requestWorkspace],
  );
  if (
    !parsed.success ||
    !index ||
    !index.access.view ||
    (projectId && index.projectId !== projectId)
  )
    return (
      <p role="status">
        Open the complete current project request source before preparing this
        action. Earlier saved request originals remain retained.
      </p>
    );
  return (
    <OperationRequestWorkspace
      {...index}
      action={parsed.data}
      requestId={parsed.data === 'request_create' ? null : (requestId ?? null)}
    />
  );
}
export function OperationRequestTransitions({
  requestWorkspace,
  requestId,
}: {
  requestWorkspace?: OperationRequestWorkspaceProps | null | undefined;
  requestId: string;
}) {
  const index = operationRequestIndex(requestWorkspace);
  const source =
    index?.access.complete && index.access.view
      ? index.sources.find((s) => s.target.requestId === requestId)
      : null;
  if (!index || !source)
    return (
      <p role="status">
        Refresh this request to review its complete current items and available
        transitions.
      </p>
    );
  return (
    <section className="space-y-4" aria-label="Material request transitions">
      <OperationRequestSourceSummary source={source} choices={index.choices} />
      {usesPhoneDraft() && (
        <RequestActionsReview index={index} requestId={requestId} />
      )}
      {source.actions.length ? (
        <nav className="bos-inline-actions" aria-label="Request actions">
          {source.actions.map((action) => (
            <Link
              className="bos-btn bos-btn-secondary"
              key={action}
              href={operationRequestLink(action, index.projectId, requestId)}
            >
              {operationRequestTitle(action)}
            </Link>
          ))}
        </nav>
      ) : (
        <p>This request is read-only with its current status and permission.</p>
      )}
      {usesPhoneDraft() && (
        <details>
          <summary>Saved transitions for this request</summary>
          {(
            [
              'request_submit',
              'request_approve',
              'request_reject',
              'request_cancel',
            ] as const
          ).map((operation) => (
            <OperationRequestEditor
              key={operation}
              identity={{
                operation,
                projectId: index.projectId,
                recordId: requestId,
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

function RequestActionsReview({
  index,
  requestId,
}: {
  index: OperationRequestIndex;
  requestId: string;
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
    (item) => item.target.requestId === requestId,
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
            const confirmed = await requestOperationRequestReview(
              source.actions[0] ?? 'request_submit',
              index.projectId,
              requestId,
              index.organizationId,
              source.target,
            );
            if (epoch.current !== own) return;
            setMessage(
              confirmed
                ? 'Current request actions reviewed.'
                : 'The current request source changed. Review these actions again before continuing.',
            );
            running.current = false;
            setBusy(false);
          })();
        }}
      >
        Review current request actions
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function OperationRequestWebForm({
  selection,
}: {
  selection: OperationRequestSelection;
}) {
  const [pinnedSelection] = useState(() => structuredClone(selection));
  const changed = pinnedSelection.scope !== selection.scope;
  const [values, setValues] = useState<OperationRequestForm>(() =>
    newOperationRequestForm(selection.operation, selection.source),
  );
  const [original, setOriginal] = useState<{
    command: OperationRequestCommand;
    submission: string;
  } | null>(null);
  const [receipt, setReceipt] = useState<OperationRequestReceipt | null>(null);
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
      operationRequestCommand(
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
        receiptOnly ? lookupOperationRequest : submitOperationRequest
      )(pinned.command, pinned.submission);
      if (epoch.current !== own) return;
      if (
        operationRequestReceiptMatches(
          result,
          pinned.command,
          pinned.submission,
        )
      ) {
        setReceipt(result);
        setMessage('The exact original request command is acknowledged.');
      } else
        setMessage(
          result.ok
            ? 'The acknowledgment did not match the original request. Keep this original for receipt review.'
            : result.message,
        );
    } catch {
      if (epoch.current === own)
        setMessage(
          'The original outcome was not confirmed. Check its exact receipt before another request command.',
        );
    } finally {
      if (epoch.current === own) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  const valid = operationRequestCommand(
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
      <OperationRequestSourceSummary
        source={pinnedSelection.source}
        choices={pinnedSelection.choices}
      />
      {changed && (
        <p role="status">
          The current request source changed. This original preparation remains
          held for review.
        </p>
      )}
      {original ? (
        <OperationRequestRaw values={original.command.values} />
      ) : (
        <OperationRequestFields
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
          {operationRequestTitle(selection.operation)}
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
          Check original request receipt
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
