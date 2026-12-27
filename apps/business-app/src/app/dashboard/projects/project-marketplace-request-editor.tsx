'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useProjectMarketplaceRequestIndex } from './project-marketplace-request-context';
import {
  canEditProjectMarketplaceRequest,
  canSubmitProjectMarketplaceRequest,
  currentProjectMarketplaceRequestOffers,
  projectMarketplaceRequestOfferKey,
  sameProjectMarketplaceRequestOffer,
  sameProjectMarketplaceRequestTarget,
  selectProjectMarketplaceRequest,
  type ProjectMarketplaceRequestSelection,
  type ProjectMarketplaceRequestView,
} from './project-marketplace-request-model';
import { projectMarketplaceRequestTotal } from './project-marketplace-request-schema';
import { requestProjectMarketplaceRequestReview } from './project-marketplace-request-review';
import {
  openProjectMarketplaceRequestSession,
  readProjectMarketplaceRequestHistory,
  type ProjectMarketplaceRequestHistory,
  type ProjectMarketplaceRequestSession,
} from './project-marketplace-request-session';
import type {
  ProjectMarketplaceRequestForm,
  ProjectMarketplaceRequestOffer,
} from './project-marketplace-request-types';

type PanelState = {
  view: ProjectMarketplaceRequestView | null;
  form: ProjectMarketplaceRequestForm;
  busy: boolean;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectMarketplaceRequestHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Controls = {
  choose: (offer: ProjectMarketplaceRequestOffer | null) => Promise<void>;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  history: (cursor?: string) => Promise<void>;
  checkReceipt: () => Promise<void>;
};
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'This supplier request needs review. Its original selected offer remains saved.';

export function ProjectMarketplaceRequestPanel({
  state,
  selection,
  controls,
  readOnly = false,
}: {
  state: PanelState;
  selection: ProjectMarketplaceRequestSelection | null;
  controls: Controls;
  readOnly?: boolean;
}) {
  const { view, form } = state;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectMarketplaceRequest(view, selection);
  const offers = currentProjectMarketplaceRequestOffers(view, selection);
  const currentOffer =
    form.offer &&
    offers.find((offer) =>
      sameProjectMarketplaceRequestOffer(offer, form.offer!),
    );
  const selectedKey = form.offer
    ? (currentOffer ? '' : 'retained:') +
      projectMarketplaceRequestOfferKey(form.offer)
    : '';
  const restartable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameProjectMarketplaceRequestTarget(view.currentTarget, selection.target);
  return (
    <div className="pv2-form" aria-label="Saved supplier request">
      {view && (
        <>
          <h4>Saved supplier request · {view.target.item}</h4>
          <p className="pv2-hint">
            Original requirement: {view.target.quantity} {view.target.unit}.
          </p>
          <p>
            Retained request:{' '}
            <strong>
              {view.status === 'done'
                ? 'Supplier request acknowledged'
                : view.status === 'sending'
                  ? 'Waiting for confirmation'
                  : view.status === 'review'
                    ? 'Held for review'
                    : view.status === 'pending'
                      ? 'Queued for Sync'
                      : 'Unsent supplier quote'}
            </strong>
          </p>
          <p className="pv2-hint">
            Supplier acceptance, payment and physical delivery are separate
            steps.
          </p>
          {view.receipt && (
            <p role="status">
              Original supplier request acknowledged for{' '}
              {view.receipt.offer.currency} {view.receipt.total}. Await the
              supplier’s decision.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The approved material or supplier terms changed. Review the saved
          quote against current terms before continuing.
        </p>
      )}
      {view && !view.currentTarget && (
        <p>
          There is no current eligible material source. The original request and
          its history remain available for review.
        </p>
      )}
      {!!state.message && <p role="status">{state.message}</p>}
      {form.offer && (
        <section aria-label="Original selected supplier quote">
          <strong>{form.offer.name}</strong>
          <p>
            {form.offer.sellerName} · {form.offer.sku}
          </p>
          <p>
            {form.offer.currency} {form.offer.price} / {form.offer.unit} ·
            Minimum {form.offer.minQuantity} {form.offer.unit}
          </p>
          {view && (
            <p>
              Quoted request total: {form.offer.currency}{' '}
              {projectMarketplaceRequestTotal(
                view.target.quantity,
                form.offer.price,
              ) ?? 'Review quantity and price'}
            </p>
          )}
        </section>
      )}
      {!readOnly && (
        <label>
          Supplier product
          <select
            aria-label="Supplier product"
            value={selectedKey}
            disabled={!editable}
            onChange={(event) => {
              const value = event.target.value;
              const offer = value
                ? offers.find(
                    (item) => projectMarketplaceRequestOfferKey(item) === value,
                  )
                : null;
              if (offer !== undefined) void controls.choose(offer);
            }}
          >
            <option value="">Choose matching listing</option>
            {form.offer && !currentOffer && (
              <option value={selectedKey}>
                {form.offer.name} · {form.offer.sellerName} ·{' '}
                {form.offer.currency} {form.offer.price} / {form.offer.unit} ·
                retained quote
              </option>
            )}
            {offers.map((offer) => (
              <option
                key={projectMarketplaceRequestOfferKey(offer)}
                value={projectMarketplaceRequestOfferKey(offer)}
              >
                {offer.name} · {offer.sellerName} · {offer.currency}{' '}
                {offer.price} / {offer.unit}
              </option>
            ))}
          </select>
        </label>
      )}
      {!readOnly && view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            !canSubmitProjectMarketplaceRequest(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved supplier request
        </button>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current supplier request
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent copy and choose supplier again
        </button>
      )}
      {restartable && view.status === 'done' && view.canStartCurrent && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(false);
          }}
        >
          Start another supplier request
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          className="pv2-button"
          disabled={state.busy}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original supplier request receipt
        </button>
      )}
      <details>
        <summary>Earlier supplier quotes</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            className="pv2-button"
            disabled={state.busy}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier supplier quotes
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier supplier quotes are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <strong>{copy.target.item}</strong>
            <p>
              {copy.status === 'done'
                ? 'Original request acknowledged'
                : copy.status === 'cancelled'
                  ? 'Cancelled before dispatch'
                  : 'Unsent saved quote'}{' '}
              · {copy.target.quantity} {copy.target.unit}
            </p>
            {copy.values.offer ? (
              <p>
                {copy.values.offer.name} · {copy.values.offer.sellerName} ·{' '}
                {copy.values.offer.currency} {copy.values.offer.price} /{' '}
                {copy.values.offer.unit}
              </p>
            ) : (
              <p>No supplier selected.</p>
            )}
          </article>
        ))}
        {state.next && (
          <button
            type="button"
            className="pv2-button"
            disabled={state.busy}
            onClick={() => {
              void controls.history(state.next!);
            }}
          >
            Review more supplier quotes
          </button>
        )}
      </details>
    </div>
  );
}

/** Every dropdown change stores the complete chosen quote. Opening a form,
 * changing connectivity or receiving newer supplier terms never queues it. */
export function ProjectMarketplaceRequestEditor({
  projectId,
  materialId,
}: {
  projectId: string;
  materialId: string;
}) {
  const index = useProjectMarketplaceRequestIndex();
  const current = useRef(index);
  const session = useRef<ProjectMarketplaceRequestSession | null>(null);
  const working = useRef(false);
  const alive = useRef(false);
  const [view, setView] = useState<ProjectMarketplaceRequestView | null>(null);
  const [form, setForm] = useState<ProjectMarketplaceRequestForm>({
    offer: null,
  });
  const [scope, setScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<
    ProjectMarketplaceRequestHistory['items']
  >([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  useLayoutEffect(() => {
    current.current = index;
  }, [index]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const selection = selectProjectMarketplaceRequest(
    index,
    projectId,
    materialId,
  );
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      if (alive.current) {
        setFailed(true);
        setMessage(explain(error));
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const load = async () => {
    if (!current.current || current.current.projectId !== projectId)
      throw Error(
        'Reopen this exact project to review saved supplier requests.',
      );
    const selected = selectProjectMarketplaceRequest(
      current.current,
      projectId,
      materialId,
    );
    const opened = await openProjectMarketplaceRequestSession(
      projectId,
      materialId,
    );
    if (!alive.current) return;
    session.current = opened;
    setView(opened.view);
    setForm(opened.view.values ?? { offer: null });
    setScope(selected?.scope ?? null);
    setFailed(false);
    setCopies([]);
    setHistoryLoaded(false);
    setNext(null);
    setMessage(
      opened.view.message ||
        (opened.view.status === 'draft'
          ? 'Choose a supplier quote and queue it explicitly when ready. The request has not been sent.'
          : 'The original selected supplier and price are retained. Only its exact receipt can acknowledge the request.'),
    );
  };
  const owned = () => {
    const original = session.current;
    const selected = selectProjectMarketplaceRequest(
      current.current,
      projectId,
      materialId,
    );
    if (!original || !selected || selected.scope !== scope || failed)
      throw Error(
        'The material or supplier terms changed. Review the original saved quote before continuing.',
      );
    return { original, selected };
  };
  const controls: Controls = {
    choose: (offer) => {
      const chosen = structuredClone(offer);
      return run(async () => {
        const { original, selected } = owned();
        if (
          !canEditProjectMarketplaceRequest(original.view, selected) ||
          (chosen &&
            !currentProjectMarketplaceRequestOffers(
              original.view,
              selected,
            ).some((item) => sameProjectMarketplaceRequestOffer(item, chosen)))
        )
          throw Error(
            'Choose an exact current compatible supplier quote. The previous quote remains saved.',
          );
        const values = { offer: chosen };
        setForm(values);
        await original.save(values);
        if (alive.current) {
          setView(original.view);
          setMessage(
            'Supplier quote saved on this phone. Queue it explicitly when ready.',
          );
        }
      });
    },
    submit: () =>
      run(async () => {
        const { original, selected } = owned();
        if (!canSubmitProjectMarketplaceRequest(original.view, selected, form))
          throw Error(
            'Save the reviewed current supplier quote before queueing it.',
          );
        await original.submit();
        if (alive.current) {
          setView(original.view);
          setMessage(
            'Supplier request queued. Turn on Sync to send it; supplier acceptance and delivery remain separate.',
          );
        }
      }),
    review: () =>
      run(async () => {
        const original = session.current;
        const selected = selectProjectMarketplaceRequest(
          current.current,
          projectId,
          materialId,
        );
        const target =
          selected?.target ??
          original?.view.currentTarget ??
          original?.view.target;
        if (!current.current || !target) {
          await load();
          return;
        }
        const unchanged = await requestProjectMarketplaceRequestReview(
          projectId,
          current.current.organizationId,
          target,
        );
        if (!alive.current) return;
        if (!unchanged) {
          setFailed(true);
          setMessage(
            'The project or supplier terms changed. Review the retained quote against current terms.',
          );
          return;
        }
        await load();
      }),
    start: (fresh) =>
      run(async () => {
        const { original, selected } = owned();
        if (
          !selected.submit ||
          !original.view.currentTarget ||
          !sameProjectMarketplaceRequestTarget(
            original.view.currentTarget,
            selected.target,
          )
        )
          throw Error(
            'Review the current approved material before choosing another supplier.',
          );
        await (fresh ? original.startFresh() : original.startCurrent());
        if (alive.current) {
          setView(original.view);
          setForm({ offer: null });
          setCopies([]);
          setHistoryLoaded(false);
          setNext(null);
          setMessage(
            'The earlier quote is archived. Choose a current supplier; nothing has been queued.',
          );
        }
      }),
    history: (cursor = '') =>
      run(async () => {
        const page = session.current
          ? await session.current.history(cursor)
          : await readProjectMarketplaceRequestHistory(
              projectId,
              materialId,
              cursor,
            );
        if (alive.current) {
          setCopies((old) => (cursor ? [...old, ...page.items] : page.items));
          setNext(page.next);
          setHistoryLoaded(true);
        }
      }),
    checkReceipt: () =>
      run(async () => {
        if (!session.current)
          throw Error('Open the original saved supplier request first.');
        await session.current.checkReceipt();
        if (alive.current)
          setMessage(
            'Original receipt check requested. Turn on Sync to check acknowledgment; the supplier request is not sent again.',
          );
      }),
  };
  return (
    <div id={'project-marketplace-request-' + materialId}>
      <button
        type="button"
        className="pv2-button"
        disabled={busy}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved supplier request
      </button>
      {!index && (
        <p role="status">
          Sync and reopen this exact project to review supplier requests.
        </p>
      )}
      {!view && index?.message && <p role="status">{index.message}</p>}
      <ProjectMarketplaceRequestPanel
        state={{
          view,
          form,
          busy,
          failed,
          changed: !!view && scope !== (selection?.scope ?? null),
          message,
          copies,
          historyLoaded,
          next,
        }}
        selection={selection}
        controls={controls}
      />
    </div>
  );
}
