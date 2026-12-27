'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { usesPhoneDraft } from '../phone-draft-mode';
import { operationStockIndex } from './operation-stock-model';
import { OperationStockEditor } from './operation-stock-editor';
import { OperationStockSavedCommands } from './operation-stock-saved';
import { OperationStockWebForm } from './operation-stock-workspace';
import {
  OPERATION_STOCK_USAGE_ACTIONS,
  isOperationStockUsageAction,
  validOperationStockUsageSeed,
  type OperationStockUsageAction,
  type OperationStockUsageSeed,
} from './operation-stock-usage-model';
import type {
  OperationStockContext,
  OperationStockIdentity,
} from './operation-stock-types';

/** The balance supplies fixed navigation hints, never stock source authority. */
export function OperationStockUsage({
  project,
  lot,
  location,
  stockWorkspace,
}: {
  project: string;
  lot: string;
  location: string;
  stockWorkspace?: OperationStockContext | null | undefined;
}) {
  return (
    <BoundStockUsage
      key={[stockWorkspace?.organizationId, project, lot, location].join(':')}
      seed={{ projectId: project, lotId: lot, sourceLocationId: location }}
      stockWorkspace={stockWorkspace}
    />
  );
}

function BoundStockUsage({
  seed,
  stockWorkspace,
}: {
  seed: OperationStockUsageSeed;
  stockWorkspace?: OperationStockContext | null | undefined;
}) {
  const [operation, setOperation] =
      useState<OperationStockUsageAction>('stock_consumption'),
    [identities, setIdentities] = useState<OperationStockIdentity[]>([]),
    [active, setActive] = useState<string | null>(null),
    [revoked, setRevoked] = useState(false),
    selected = useRef<OperationStockIdentity | null>(null),
    index = operationStockIndex(stockWorkspace),
    phone = usesPhoneDraft();
  useLayoutEffect(() => {
    const revoke = () => {
      selected.current = null;
      setActive(null);
      setRevoked(true);
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => window.removeEventListener('business-access-revoked', revoke);
  }, []);
  if (
    revoked ||
    !validOperationStockUsageSeed(seed) ||
    !index?.access.view ||
    index.projectId !== seed.projectId
  )
    return (
      <p role="status">
        Open the current project stock source to record usage. Saved movements
        remain retained in their original forms.
      </p>
    );
  const canPrepare =
      index.access.complete &&
      Boolean(
        index.bases.find((base) => base.operation === operation)?.canCreate,
      ),
    open = (identity: OperationStockIdentity) => {
      if (
        identity.projectId !== seed.projectId ||
        !isOperationStockUsageAction(identity.operation)
      )
        return;
      selected.current = identity;
      setOperation(identity.operation);
      setIdentities((prior) =>
        prior.some((item) => item.recordId === identity.recordId)
          ? prior
          : [...prior, identity],
      );
      setActive(identity.recordId);
    },
    prepare = (action = operation) => {
      if (
        !index.access.complete ||
        !index.bases.find((base) => base.operation === action)?.canCreate
      )
        return;
      open({
        operation: action,
        projectId: seed.projectId,
        mode: 'creation',
        recordId: crypto.randomUUID(),
      });
    };
  return (
    <section className="space-y-4" aria-label="Record usage">
      <label className="text-sm">
        Record{' '}
        <select
          name="operation"
          aria-label="Record"
          value={operation}
          disabled={
            !index.access.complete ||
            !index.bases.some(
              (base) =>
                isOperationStockUsageAction(base.operation) && base.canCreate,
            )
          }
          onChange={(event) => {
            const next = event.target.value as OperationStockUsageAction;
            if (!isOperationStockUsageAction(next)) return;
            setOperation(next);
            if (selected.current) prepare(next);
          }}
        >
          {OPERATION_STOCK_USAGE_ACTIONS.map((action) => (
            <option
              key={action}
              value={action}
              disabled={
                !index.bases.find((base) => base.operation === action)
                  ?.canCreate
              }
            >
              {action.slice('stock_'.length)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm">
        This preparation uses the selected project, receipt lot and source
        location. Quantity and reason remain exactly as entered.
      </p>
      <button
        type="button"
        className="bos-btn bos-btn-secondary"
        disabled={!canPrepare}
        onClick={() => prepare()}
      >
        {active ? 'Prepare another stock usage' : 'Prepare stock usage'}
      </button>
      {identities.map((identity) => (
        <div key={identity.recordId} hidden={identity.recordId !== active}>
          {phone ? (
            <OperationStockEditor
              identity={identity}
              index={index}
              prepare
              seed={seed}
            />
          ) : (
            <OperationStockWebForm
              identity={identity}
              index={index}
              seed={seed}
            />
          )}
        </div>
      ))}
      {phone && (
        <OperationStockSavedCommands
          projectId={seed.projectId}
          usage={{ lotId: seed.lotId, sourceLocationId: seed.sourceLocationId }}
          onResume={open}
        />
      )}
    </section>
  );
}
