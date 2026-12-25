'use client';
import { operationWorkOrderSourceSchema } from './operations/operation-work-order-schema';
import { OperationWorkOrderSourceSummary } from './operations/operation-work-order-fields';
import { operationSnagReviewSchema } from './operations/operation-snag-schema';
import { OperationSnagSourceSummary } from './operations/operation-snag-fields';

import { useEffect, useRef, useState } from 'react';
import {
  protectedOriginalCurrentLink,
  protectedOriginalRefKey,
  protectedOriginalUnavailable,
  sameProtectedOriginal,
  isLegacyProtectedOriginal,
  type ProtectedOriginalHistoryItem,
  type ProtectedOriginalPage,
  type ProtectedOriginalRef,
  type ProtectedOriginalView,
} from './protected-original-model';
import {
  openProtectedOriginalSaved,
  openProtectedOriginalSession,
  type ProtectedOriginalSession,
} from './protected-original-session';
import { operationHandoverSourceSchema } from './operations/operation-handover-schema';
import { operationPlanSourceSchema } from './operations/operation-plan-schema';
import { OperationPlanSourceSummary } from './operations/operation-plan-fields';
import { operationStructureOriginalSourceSchema } from './operations/operation-structure-model';
import { OperationStructureSourceSummary } from './operations/operation-structure-fields';

import { operationInspectionReviewSchema } from './operations/operation-inspection-schema';
import { OperationInspectionSourceSummary } from './operations/operation-inspection-fields';
import { operationStockReviewSchema } from './operations/operation-stock-schema';
import { OperationStockSourceSummary } from './operations/operation-stock-fields';

const explain = (error: unknown) =>
  error instanceof Error ? error.message : protectedOriginalUnavailable;
function RawValues({ value }: { value: unknown }) {
  if (value === null)
    return (
      <p>
        No live preparation remains in this source. Its earlier copies are
        available below.
      </p>
    );
  return (
    <dl>
      {Object.entries(value as Record<string, unknown>).map(([key, raw]) => (
        <div key={key}>
          <dt>{key.replaceAll('_', ' ')}</dt>
          <dd style={{ marginInlineStart: 12 }}>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)}
            </pre>
            {raw === '' && <small>Empty text</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function OriginalContents({
  item,
  family,
}: {
  family: ProtectedOriginalRef['family'];
  item: Pick<
    ProtectedOriginalView,
    | 'target'
    | 'values'
    | 'attachments'
    | 'submissionId'
    | 'receipt'
    | 'source'
    | 'review'
    | 'templates'
    | 'managers'
    | 'choices'
  >;
}) {
  const workOrder =
    family === 'operation_work_order'
      ? operationWorkOrderSourceSchema.safeParse(item.source)
      : null;
  const snag =
    family === 'operation_snag' && item.review !== null
      ? operationSnagReviewSchema.safeParse(item.review)
      : null;
  const stock =
    family === 'operation_stock' && item.review !== null
      ? operationStockReviewSchema.safeParse(item.review)
      : null;
  const inspection =
    family === 'operation_inspection' && item.review !== null
      ? operationInspectionReviewSchema.safeParse(item.review)
      : null;
  const handover =
    family === 'operation_handover'
      ? operationHandoverSourceSchema.safeParse(item.source)
      : null;
  const plan =
    family === 'operation_plan'
      ? operationPlanSourceSchema.safeParse(item.source)
      : null;
  const structure =
    family === 'operation_structure'
      ? operationStructureOriginalSourceSchema.safeParse(item.source)
      : null;
  return (
    <>
      {workOrder?.success && (
        <>
          <OperationWorkOrderSourceSummary source={workOrder.data} />
          <details>
            <summary>Original reviewed choices</summary>
            <RawValues value={item.choices} />
          </details>
        </>
      )}
      {family === 'operation_snag' && (
        <OperationSnagSourceSummary
          source={snag?.success ? snag.data : null}
          original
        />
      )}
      {family === 'operation_stock' && (
        <OperationStockSourceSummary
          source={stock?.success ? stock.data : null}
          original
        />
      )}
      {family === 'operation_inspection' && (
        <OperationInspectionSourceSummary
          source={inspection?.success ? inspection.data : null}
          original
        />
      )}
      {structure?.success && (
        <OperationStructureSourceSummary source={structure.data} original />
      )}
      {plan?.success && (
        <OperationPlanSourceSummary
          source={plan.data}
          managers={item.managers ?? []}
          original
        />
      )}
      {handover?.success && (
        <section aria-label="Original frozen handover checklist">
          <h5>Original frozen handover source</h5>
          <p>
            {handover.data.number ?? 'New handover'} · plan{' '}
            {handover.data.planNumber} · original plan version{' '}
            {handover.data.target.planVersion}
          </p>
          {handover.data.checklist.length > 0 && (
            <div className="bos-table-wrap">
              <table className="bos-table">
                <thead>
                  <tr>
                    <th>Original checklist item</th>
                    <th>Required</th>
                    <th>Original saved result</th>
                  </tr>
                </thead>
                <tbody>
                  {handover.data.checklist.map((check) => (
                    <tr key={check.key}>
                      <td>{check.label}</td>
                      <td>{check.required ? 'Required' : 'Optional'}</td>
                      <td>{check.result.replaceAll('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <details>
            <summary>Original readiness and date policy</summary>
            <RawValues value={handover.data} />
          </details>
        </section>
      )}
      {item.templates && item.templates.length > 0 && (
        <details>
          <summary>Original handover template inventory</summary>
          <RawValues value={{ templates: item.templates }} />
        </details>
      )}
      <h5>Original text and choices</h5>
      <RawValues value={item.values} />
      {item.attachments && Object.keys(item.attachments).length > 0 && (
        <section aria-label="Original attachment metadata">
          <h5>Original image files</h5>
          <p>
            These are the saved file details. The protected reader does not
            upload, replace or reopen image bytes.
          </p>
          <RawValues value={item.attachments} />
        </section>
      )}
      {item.submissionId && (
        <p>
          Original submission: <code>{item.submissionId}</code>
        </p>
      )}
      {item.receipt && (
        <details>
          <summary>Original acknowledgement</summary>
          <p>
            The receipt confirms this exact original submission and its saved
            values.
          </p>
          <RawValues value={item.receipt} />
        </details>
      )}
      {item.target && (
        <details>
          <summary>Original source details</summary>
          <RawValues value={item.target} />
        </details>
      )}
    </>
  );
}
export function ProtectedOriginalPanel({
  view,
  copies,
  historyLoaded,
  next,
  busy,
  read,
  history,
  checkReceipt,
}: {
  view: ProtectedOriginalView;
  copies: readonly ProtectedOriginalHistoryItem[];
  historyLoaded: boolean;
  next: string | null;
  busy: boolean;
  read: () => void;
  history: (cursor?: string) => void;
  checkReceipt: () => void;
}) {
  return (
    <section aria-label="Protected original details">
      <p>
        <strong>
          {view.status === 'history'
            ? 'Earlier copies only'
            : 'Original status: ' + view.status}
        </strong>
      </p>
      {view.message && <p>{view.message}</p>}
      <p>
        This original is read-only. Its text, attachments and history stay with
        the workspace in which they were saved.
      </p>
      <details>
        <summary>Saved workspace identity</summary>
        <p>
          <code>{view.ref.sourceMenu}</code>
        </p>
      </details>
      {isLegacyProtectedOriginal(view.ref) ? (
        <>
          <h5>
            {view.ref.family === 'legacy_request_creation'
              ? 'Original legacy request input'
              : view.ref.family === 'legacy_plan_creation' ||
                  view.ref.family === 'legacy_plan_record'
                ? 'Original legacy execution plan input'
                : view.ref.family === 'legacy_structure_creation' ||
                    view.ref.family === 'legacy_structure_record'
                  ? 'Original legacy structure input'
                  : view.ref.family === 'legacy_inspection_creation' ||
                      view.ref.family === 'legacy_inspection_record'
                    ? 'Original legacy inspection input'
                    : view.ref.family === 'legacy_stock_record'
                      ? 'Original legacy stock input'
                      : view.ref.family === 'legacy_snag_record'
                        ? 'Original legacy snag input'
                        : 'Original legacy handover input'}
          </h5>
          <RawValues value={view.legacyInput ?? null} />
          <p>
            {view.ref.family === 'legacy_request_creation'
              ? 'Original saved submission: '
              : 'Original saved identity: '}
            <code>{view.submissionId}</code>
          </p>
          <p>
            This legacy record preserves its stored status and input. Its stored
            evidence does not establish a canonical{' '}
            {view.ref.family === 'legacy_request_creation'
              ? 'request'
              : view.ref.family === 'legacy_plan_creation' ||
                  view.ref.family === 'legacy_plan_record'
                ? 'execution plan'
                : view.ref.family === 'legacy_structure_creation' ||
                    view.ref.family === 'legacy_structure_record'
                  ? 'structure'
                  : view.ref.family === 'legacy_inspection_creation' ||
                      view.ref.family === 'legacy_inspection_record'
                    ? 'inspection'
                    : view.ref.family === 'legacy_stock_record'
                      ? 'stock'
                      : view.ref.family === 'legacy_snag_record'
                        ? 'snag'
                        : 'handover'}{' '}
            receipt.
          </p>
          {view.legacyAcknowledgment && (
            <details>
              <summary>Stored legacy evidence</summary>
              <RawValues value={view.legacyAcknowledgment} />
            </details>
          )}
        </>
      ) : (
        <OriginalContents item={view} family={view.ref.family} />
      )}
      <button type="button" disabled={busy} onClick={read}>
        Read original status
      </button>
      {view.canCheckReceipt && (
        <button type="button" disabled={busy} onClick={checkReceipt}>
          Check original receipt
        </button>
      )}
      {view.canCheckReceipt && (
        <p>
          A receipt check looks only for the original submission. It does not
          send the command again.
        </p>
      )}
      {view.hasHistory && !historyLoaded && (
        <button type="button" disabled={busy} onClick={() => history()}>
          Inspect original history
        </button>
      )}
      {historyLoaded && copies.length === 0 && (
        <p>No earlier copies are available with current access.</p>
      )}
      {copies.map((copy) => (
        <details key={copy.id}>
          <summary>Earlier original · {copy.status}</summary>
          <p>
            Saved copy: <code>{copy.id}</code>
          </p>
          <OriginalContents item={copy} family={view.ref.family} />
        </details>
      ))}
      {next && (
        <button type="button" disabled={busy} onClick={() => history(next)}>
          Inspect more original history
        </button>
      )}
      <p>
        <a href={protectedOriginalCurrentLink(view.ref)}>Open current source</a>
      </p>
    </section>
  );
}

export function ProtectedOriginalReader({
  reference,
}: {
  reference: ProtectedOriginalRef;
}) {
  return (
    <ProtectedOriginalReaderSession
      key={protectedOriginalRefKey(reference)}
      reference={reference}
    />
  );
}
function ProtectedOriginalReaderSession({
  reference,
}: {
  reference: ProtectedOriginalRef;
}) {
  const session = useRef<ProtectedOriginalSession | null>(null);
  const pin = useRef<ProtectedOriginalView | null>(null);
  const epoch = useRef({});
  const working = useRef(false);
  const [view, setView] = useState<ProtectedOriginalView | null>(null);
  const [copies, setCopies] = useState<ProtectedOriginalHistoryItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const key = protectedOriginalRefKey(reference);
  useEffect(() => {
    const revoke = () => {
      epoch.current = {};
      session.current?.close();
      session.current = null;
      pin.current = null;
      working.current = false;
      setView(null);
      setCopies([]);
      setNext(null);
      setHistoryLoaded(false);
      setBusy(false);
      setMessage(protectedOriginalUnavailable);
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      epoch.current = {};
      session.current?.close();
      session.current = null;
      pin.current = null;
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, [key]);
  async function run(task: (current: () => boolean) => Promise<void>) {
    if (working.current) return;
    const started = epoch.current;
    working.current = true;
    setBusy(true);
    setMessage('');
    const current = () => epoch.current === started;
    try {
      await task(current);
    } catch (error) {
      if (current()) {
        session.current?.close();
        session.current = null;
        setView(null);
        setCopies([]);
        setNext(null);
        setHistoryLoaded(false);
        setMessage(explain(error));
      }
    } finally {
      if (current()) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  const accept = (value: ProtectedOriginalView) => {
    if (pin.current && !sameProtectedOriginal(pin.current, value))
      throw Error(protectedOriginalUnavailable);
    pin.current = value;
    setView(value);
  };
  const open = () =>
    run(async (current) => {
      session.current?.close();
      session.current = null;
      const opened = await openProtectedOriginalSession(reference);
      if (!current()) {
        opened.close();
        return;
      }
      accept(opened.view);
      session.current = opened;
      setCopies([]);
      setNext(null);
      setHistoryLoaded(false);
    });
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void open();
        }}
      >
        Inspect protected original
      </button>
      {view && (
        <ProtectedOriginalPanel
          view={view}
          copies={copies}
          historyLoaded={historyLoaded}
          next={next}
          busy={busy}
          read={() => {
            void run(async (current) => {
              if (!session.current) throw Error(protectedOriginalUnavailable);
              const value = await session.current.read();
              if (current()) accept(value);
            });
          }}
          history={(cursor) => {
            void run(async (current) => {
              if (!session.current) throw Error(protectedOriginalUnavailable);
              const page = await session.current.history(cursor);
              if (current()) {
                setCopies((previous) =>
                  cursor === undefined
                    ? page.items
                    : [...previous, ...page.items],
                );
                setNext(page.nextCursor);
                setHistoryLoaded(true);
              }
            });
          }}
          checkReceipt={() => {
            void run(async (current) => {
              if (!session.current) throw Error(protectedOriginalUnavailable);
              const value = await session.current.checkReceipt();
              if (current()) {
                accept(value);
                setMessage(
                  'Original receipt check requested. Read the original status to inspect the result. The command is not sent again.',
                );
              }
            });
          }}
        />
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

export function ProtectedOriginalSaved() {
  const reader = useRef<ReturnType<typeof openProtectedOriginalSaved> | null>(
    null,
  );
  const epoch = useRef({});
  const working = useRef(false);
  const [items, setItems] = useState<ProtectedOriginalPage['items']>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const revoke = () => {
      epoch.current = {};
      reader.current?.close();
      reader.current = null;
      working.current = false;
      setItems([]);
      setNext(null);
      setLoaded(false);
      setBusy(false);
      setMessage(protectedOriginalUnavailable);
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      epoch.current = {};
      reader.current?.close();
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  const load = async (cursor?: string) => {
    if (working.current) return;
    const started = epoch.current;
    const current = () => epoch.current === started;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (cursor === undefined) {
        reader.current?.close();
        reader.current = openProtectedOriginalSaved();
        setItems([]);
        setNext(null);
        setLoaded(false);
      }
      if (!reader.current) throw Error(protectedOriginalUnavailable);
      const page = await reader.current.read(cursor);
      if (current()) {
        setItems((previous) =>
          cursor === undefined ? page.items : [...previous, ...page.items],
        );
        setNext(page.nextCursor);
        setLoaded(true);
      }
    } catch (error) {
      if (current()) {
        reader.current?.close();
        reader.current = null;
        setItems([]);
        setNext(null);
        setLoaded(false);
        setMessage(explain(error));
      }
    } finally {
      if (current()) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <details>
      <summary>Protected originals from earlier workspaces</summary>
      <p>
        Inspect saved originals from an earlier workspace access snapshot.
        Original values and evidence stay separate from current forms.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Find protected originals
      </button>
      {loaded && items.length === 0 && (
        <p>No protected originals are available with current access.</p>
      )}
      {items.map((item) => (
        <article key={protectedOriginalRefKey(item.ref)}>
          <h4>{item.title}</h4>
          <p>
            {item.status === 'history'
              ? 'Earlier copies available'
              : 'Saved original · ' + item.status}
          </p>
          <ProtectedOriginalReader reference={item.ref} />
        </article>
      ))}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void load(next);
          }}
        >
          Find more protected originals
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
