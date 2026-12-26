'use client';

import { useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { projectMarketplaceCancellationIdentity } from './project-marketplace-request-cancellation';
import { ProjectMarketplaceRequestPanel } from './project-marketplace-request-editor';
import type { ProjectMarketplaceRequestView } from './project-marketplace-request-model';
import {
  openProjectMarketplaceRequestSaved,
  openProjectMarketplaceRequestSession,
  readProjectMarketplaceRequestHistory,
  type ProjectMarketplaceRequestHistory,
  type ProjectMarketplaceRequestSaved,
  type ProjectMarketplaceRequestSession,
} from './project-marketplace-request-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved supplier quote could not be reviewed. It remains retained on this phone.';

/** A read-only native review remains available without a current material,
 * eligible offer or write grant. Only opening the current project can grant
 * editing against newly reviewed authoritative sources. */
export function ProjectMarketplaceRetainedRequest({
  projectId,
  materialId,
  label = 'Open saved supplier request',
}: {
  projectId: string;
  materialId: string;
  label?: string;
}) {
  const session = useRef<ProjectMarketplaceRequestSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectMarketplaceRequestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<
    ProjectMarketplaceRequestHistory['items']
  >([]);
  const [loaded, setLoaded] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      session.current = null;
      setView(null);
      setCopies([]);
      setHistoryLoaded(false);
      setNext(null);
      setMessage(explain(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const review = () =>
    run(async () => {
      setLoaded(true);
      const opened = await openProjectMarketplaceRequestSession(
        projectId,
        materialId,
      );
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls = {
    review,
    choose: async () => {
      throw Error('Open the current project before editing a supplier quote.');
    },
    submit: async () => {
      throw Error(
        'Open the current project before queueing a supplier request.',
      );
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another supplier request.',
      );
    },
    checkReceipt: () =>
      run(async () => {
        if (!session.current)
          throw Error('Open the original saved request first.');
        await session.current.checkReceipt();
        setMessage(
          'Original receipt check requested. Sync checks the original request without sending it again.',
        );
      }),
    history: (cursor = '') =>
      run(async () => {
        const page = await readProjectMarketplaceRequestHistory(
          projectId,
          materialId,
          cursor,
        );
        setCopies((previous) =>
          cursor ? [...previous, ...page.items] : page.items,
        );
        setNext(page.next);
        setHistoryLoaded(true);
        setLoaded(true);
      }),
  };
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void review();
        }}
      >
        {label}
      </button>
      <a
        href={
          '/dashboard/projects/' +
          projectId +
          '/procurement#project-marketplace-request-' +
          materialId
        }
      >
        Open current project supplier form
      </a>
      {loaded ? (
        <ProjectMarketplaceRequestPanel
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? { offer: null },
            busy,
            failed: false,
            changed: false,
            message,
            copies,
            historyLoaded,
            next,
          }}
        />
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void controls.history();
          }}
        >
          Review earlier supplier quotes
        </button>
      )}
      {!loaded && message && <p role="status">{message}</p>}
    </div>
  );
}

export function ProjectMarketplaceRetainedRow({ row }: { row: PhoneRow }) {
  const identity = projectMarketplaceCancellationIdentity(row);
  return identity ? (
    <ProjectMarketplaceRetainedRequest
      projectId={identity.projectId}
      materialId={identity.materialId}
      label="Review retained supplier request"
    />
  ) : (
    <p>Reopen this exact project to review the original supplier request.</p>
  );
}

/** Native keeps a scoped locator even for raw drafts and archived quotes,
 * which have no active queue row after a material is removed or cancelled. */
export function ProjectMarketplaceSavedRequests() {
  const reader = useRef<ReturnType<
    typeof openProjectMarketplaceRequestSaved
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectMarketplaceRequestSaved['items']>(
    [],
  );
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = async (cursor?: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      reader.current ??= openProjectMarketplaceRequestSaved();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [
                  item.projectId + ':' + item.materialId,
                  item,
                ]),
              ).values(),
            ],
      );
      setNext(page.next);
      setLoaded(true);
    } catch (error) {
      reader.current = null;
      setItems([]);
      setNext(null);
      setLoaded(false);
      setMessage(explain(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <details>
      <summary>Saved supplier requests</summary>
      <p>
        Review original supplier quotes, pending requests and acknowledged
        copies, including materials that no longer appear in the current
        project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review saved supplier requests
      </button>
      {loaded && !items.length && (
        <p>
          No saved supplier requests are available with current project access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.projectId + ':' + item.materialId}>
          <h4>{item.item}</h4>
          <ProjectMarketplaceRetainedRequest
            projectId={item.projectId}
            materialId={item.materialId}
          />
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
          Review more saved supplier requests
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
