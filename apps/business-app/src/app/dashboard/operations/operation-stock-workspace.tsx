'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationStock,
  lookupOperationStock,
} from './operation-stock-actions';
import { newOperationStockForm } from './operation-stock-form';
import {
  operationStockActionSchema,
  operationStockIdentitySchema,
  operationStockIndex,
  operationStockReceiptMatches,
  operationStockSubmission,
  operationStockTitle,
  reviewOperationStock,
  sameOperationStockReview,
} from './operation-stock-model';
import { OperationStockEditor } from './operation-stock-editor';
import {
  OperationStockFields,
  OperationStockRaw,
  OperationStockSourceSummary,
  operationStockRequiredFieldsMessage,
} from './operation-stock-fields';
import { OperationStockSavedCommands } from './operation-stock-saved';
import {
  operationStockLink,
  operationStockCurrentLink,
} from './operation-stock-review';
import {
  isOperationStockUsageAction,
  validOperationStockUsageSeed,
  type OperationStockUsageSeed,
} from './operation-stock-usage-model';
import type {
  OperationStockAction,
  OperationStockCommand,
  OperationStockContext,
  OperationStockForm,
  OperationStockIdentity,
  OperationStockReceipt,
  OperationStockSource,
} from './operation-stock-types';

export function OperationStockWorkspace({
  action,
  identity = null,
  seed = null,
  ...props
}: OperationStockContext & {
  action: OperationStockAction;
  identity?: OperationStockIdentity | null;
  seed?: OperationStockUsageSeed | null;
}) {
  const index = operationStockIndex(props),
    parsed = operationStockActionSchema.safeParse(action);
  if (
    !index?.access.view ||
    !parsed.success ||
    (seed !== null &&
      (!validOperationStockUsageSeed(seed) ||
        !isOperationStockUsageAction(action) ||
        seed.projectId !== index.projectId)) ||
    (identity !== null &&
      (!operationStockIdentitySchema.safeParse(identity).success ||
        identity.operation !== action ||
        identity.projectId !== index.projectId))
  )
    return (
      <p role="status">
        The current stock source is unavailable. Reopen this scope with current
        inventory access.
      </p>
    );
  return (
    <StockContent
      key={[
        index.organizationId,
        index.projectId ?? 'company',
        action,
        identity?.recordId,
        seed?.lotId,
        seed?.sourceLocationId,
      ].join(':')}
      index={index}
      action={action}
      identity={identity}
      seed={seed}
    />
  );
}
function StockContent({
  index,
  action,
  identity,
  seed,
}: {
  index: OperationStockContext;
  action: OperationStockAction;
  identity: OperationStockIdentity | null;
  seed: OperationStockUsageSeed | null;
}) {
  const router = useRouter();
  if (!identity) {
    if (!usesPhoneDraft())
      return <HostedStockCreation index={index} action={action} seed={seed} />;
    return <StockPreparations index={index} action={action} />;
  }
  if (!usesPhoneDraft())
    return (
      <OperationStockWebForm index={index} identity={identity} seed={seed} />
    );
  return (
    <div className="space-y-4">
      {index.reason && <p role="status">{index.reason}</p>}
      <OperationStockEditor
        identity={identity}
        index={index}
        prepare
        seed={seed}
      />
      <Link href={operationStockCurrentLink(identity)}>
        Prepare another independent stock movement
      </Link>
      <OperationStockSavedCommands
        projectId={index.projectId}
        operation={action}
        onResume={(saved) => router.push(operationStockLink(saved))}
      />
    </div>
  );
}
function StockPreparations({
  index,
  action,
}: {
  index: OperationStockContext;
  action: OperationStockAction;
}) {
  const router = useRouter(),
    base = index.bases.find((item) => item.operation === action);
  return (
    <section className="space-y-4" aria-label="Independent stock preparations">
      <h2>Independent stock movement preparations</h2>
      <p>
        Each movement keeps its own raw preparation. Another movement can be
        prepared while an earlier command is queued or waiting for its original
        receipt.
      </p>
      {index.reason && <p role="status">{index.reason}</p>}
      {base?.blockers.map((message) => (
        <p role="status" key={message}>
          {message}
        </p>
      ))}
      <button
        type="button"
        className="bos-btn bos-btn-primary"
        disabled={!index.access.complete || !base?.canCreate}
        onClick={() =>
          router.push(
            operationStockLink({
              operation: action,
              projectId: index.projectId,
              mode: 'creation',
              recordId: crypto.randomUUID(),
            }),
          )
        }
      >
        Start independent stock preparation
      </button>
      <OperationStockSavedCommands
        projectId={index.projectId}
        operation={action}
        onResume={(saved) => router.push(operationStockLink(saved))}
      />
    </section>
  );
}
export function OperationStockEntry({
  action,
  projectId,
  draftId,
  stockWorkspace,
  seed = null,
}: {
  action: string;
  projectId?: string | null | undefined;
  draftId?: string | null | undefined;
  stockWorkspace?: OperationStockContext | null | undefined;
  seed?: OperationStockUsageSeed | null;
}) {
  const parsed = operationStockActionSchema.safeParse(action),
    index = useMemo(
      () => operationStockIndex(stockWorkspace),
      [stockWorkspace],
    );
  if (
    !parsed.success ||
    !index?.access.view ||
    (projectId !== undefined && projectId !== index.projectId)
  )
    return (
      <p role="status">
        Open the current stock source before preparing this movement. Earlier
        saved originals remain retained.
      </p>
    );
  const selected = draftId
    ? operationStockIdentitySchema.safeParse({
        operation: parsed.data,
        projectId: index.projectId,
        mode: 'creation',
        recordId: draftId,
      })
    : null;
  if (selected && !selected.success)
    return (
      <p role="status">
        The selected stock identity is invalid. Reopen its current scope.
      </p>
    );
  return (
    <OperationStockWorkspace
      {...index}
      action={parsed.data}
      identity={selected?.success ? selected.data : null}
      seed={seed}
    />
  );
}
function HostedStockCreation({
  index,
  action,
  seed,
}: {
  index: OperationStockContext;
  action: OperationStockAction;
  seed: OperationStockUsageSeed | null;
}) {
  const [identity] = useState<OperationStockIdentity>(() => ({
    operation: action,
    projectId: index.projectId,
    mode: 'creation',
    recordId: crypto.randomUUID(),
  }));
  return (
    <OperationStockWebForm identity={identity} index={index} seed={seed} />
  );
}

export function OperationStockWebForm({
  index,
  identity,
  seed = null,
}: {
  index: OperationStockContext;
  identity: OperationStockIdentity;
  seed?: OperationStockUsageSeed | null;
}) {
  const [pinned] = useState(() => structuredClone(index)),
    [values, setValues] = useState<OperationStockForm>(() =>
      newOperationStockForm(
        identity.operation,
        identity.projectId,
        seed
          ? { lot_id: seed.lotId, source_location_id: seed.sourceLocationId }
          : {},
      ),
    ),
    [original, setOriginal] = useState<{
      command: OperationStockCommand;
      source: OperationStockSource;
      submission: string;
    } | null>(null),
    [receipt, setReceipt] = useState<OperationStockReceipt | null>(null),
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
        'Current stock access changed. Reopen the original with current access.',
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
      <p role="status">The original stock is not available for this action.</p>
    );
  if (revoked)
    return (
      <p role="status">
        Current stock access changed. Reopen the original with current access.
      </p>
    );
  const reviewed = reviewOperationStock(pinned, identity, values),
    current = reviewOperationStock(index, identity, values),
    changed = !sameOperationStockReview(reviewed, current);
  let ready: ReturnType<typeof operationStockSubmission> | null = null,
    invalid = '';
  try {
    ready = operationStockSubmission(identity, values, reviewed);
    invalid = operationStockRequiredFieldsMessage(identity.operation, values);
    if (invalid) ready = null;
  } catch (error) {
    invalid =
      error instanceof Error
        ? error.message
        : 'Review the stock fields before submitting.';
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
        receiptOnly ? lookupOperationStock : submitOperationStock
      )(submitted.command, submitted.submission);
      if (epoch.current !== own) return;
      const matches = await operationStockReceiptMatches(
        result,
        submitted.command,
        submitted.submission,
        submitted.source,
      );
      if (epoch.current !== own) return;
      if (matches && result.ok) {
        setReceipt(result);
        setMessage('The exact original stock command is acknowledged.');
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
      <OperationStockSourceSummary
        source={original?.source ?? reviewed}
        original={original !== null}
      />
      {changed && (
        <p role="status">
          The current stock source changed. This original preparation remains
          held for review.
        </p>
      )}
      {original ? (
        <OperationStockRaw values={original.command.values} />
      ) : (
        <OperationStockFields
          operation={identity.operation}
          values={values}
          review={reviewed}
          usage={seed !== null}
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
          {operationStockTitle(identity.operation)}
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
          Check original stock receipt
        </button>
      )}
      {receipt && (
        <p>
          Stock {receipt.result.record.number} ·{' '}
          {receipt.result.kind.replaceAll('_', ' ')}.{' '}
          <Link
            href={
              '/dashboard/operations/inventory_transactions/' +
              receipt.result.id
            }
          >
            Open stock movement
          </Link>
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
