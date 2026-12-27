'use client';

import { useRef, useState } from 'react';
import { newProjectMaterialTransitionForm } from './project-material-transition-schema';
import type { PhoneRow } from '../phone-editor';
import { projectMaterialTransitionCancellationIdentity } from './project-material-transition-cancellation';
import { ProjectMaterialTransitionPanel } from './project-material-transition-editor';
import type { ProjectMaterialTransitionView } from './project-material-transition-model';
import {
  openProjectMaterialTransitionSaved,
  openProjectMaterialTransitionSession,
  readProjectMaterialTransitionHistory,
  type ProjectMaterialTransitionHistory,
  type ProjectMaterialTransitionSaved,
  type ProjectMaterialTransitionSession,
} from './project-material-transition-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved material details could not be reviewed. It remains retained on this phone.';

/** A read-only native review remains available without a current material,
 * current ordering state or write grant. Only opening the current project can grant
 * editing against newly reviewed authoritative sources. */
export function ProjectMaterialTransitionRetainedCommand({
  projectId,
  materialId,
  label = 'Open saved material command',
}: {
  projectId: string;
  materialId: string;
  label?: string;
}) {
  const session = useRef<ProjectMaterialTransitionSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectMaterialTransitionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<
    ProjectMaterialTransitionHistory['items']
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
      const opened = await openProjectMaterialTransitionSession(
        projectId,
        materialId,
      );
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls = {
    review,
    change: () => {
      throw Error(
        'Open the current project before editing a material details.',
      );
    },
    submit: async () => {
      throw Error(
        'Open the current project before queueing a material command.',
      );
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another material command.',
      );
    },
    checkReceipt: () =>
      run(async () => {
        if (!session.current)
          throw Error('Open the original saved command first.');
        await session.current.checkReceipt();
        setView(session.current.view);
        setMessage(
          'Original receipt check requested. Sync checks the original command without sending it again.',
        );
      }),
    history: (cursor = '') =>
      run(async () => {
        const page = await readProjectMaterialTransitionHistory(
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
          '/procurement#project-material-transition-' +
          materialId
        }
      >
        Open current project material form
      </a>
      {loaded ? (
        <ProjectMaterialTransitionPanel
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? newProjectMaterialTransitionForm(),
            pendingWrites: 0,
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
          Review earlier material details
        </button>
      )}
      {!loaded && message && <p role="status">{message}</p>}
    </div>
  );
}

export function ProjectMaterialTransitionRetainedRow({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectMaterialTransitionCancellationIdentity(row);
  return identity ? (
    <ProjectMaterialTransitionRetainedCommand
      projectId={identity.projectId}
      materialId={identity.materialId}
      label="Review retained material command"
    />
  ) : (
    <p>Reopen this exact project to review the original material command.</p>
  );
}

/** Native keeps a scoped locator even for raw drafts and archived commands,
 * which have no active queue row after a material is removed or cancelled. */
export function ProjectMaterialTransitionSavedCommands() {
  const reader = useRef<ReturnType<
    typeof openProjectMaterialTransitionSaved
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectMaterialTransitionSaved['items']>(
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
      reader.current ??= openProjectMaterialTransitionSaved();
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
      <summary>Saved material commands</summary>
      <p>
        Review original material details, pending commands and acknowledged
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
        Review saved material commands
      </button>
      {loaded && !items.length && (
        <p>
          No saved material commands are available with current project access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.projectId + ':' + item.materialId}>
          <h4>{item.item}</h4>
          <ProjectMaterialTransitionRetainedCommand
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
          Review more saved material commands
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
