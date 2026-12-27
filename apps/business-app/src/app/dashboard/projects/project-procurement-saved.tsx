'use client';

import { useRef, useState } from 'react';
import { newProjectProcurementForm } from './project-procurement-model';
import type { PhoneRow } from '../phone-editor';
import { projectProcurementCancellationIdentity } from './project-procurement-cancellation';
import { ProjectProcurementPanel } from './project-procurement-editor';
import {
  projectProcurementKey,
  type ProjectProcurementView,
  type ProjectProcurementIdentity,
} from './project-procurement-model';
import { projectProcurementLink } from './project-procurement-review';
import { z } from 'zod';
import {
  openProjectProcurementSaved,
  openProjectProcurementSession,
  readProjectProcurementHistory,
  type ProjectProcurementHistory,
  type ProjectProcurementSaved,
  type ProjectProcurementSession,
} from './project-procurement-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved procurement details could not be reviewed. It remains retained on this phone.';

/** A read-only native review remains available without a current material,
 * current ordering state or write grant. Only opening the current project can grant
 * editing against newly reviewed authoritative sources. */
export function ProjectProcurementRetainedCommand({
  label = 'Open saved procurement command',
  ...identity
}: ProjectProcurementIdentity & { label?: string }) {
  const session = useRef<ProjectProcurementSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectProcurementView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<ProjectProcurementHistory['items']>([]);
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
      const opened = await openProjectProcurementSession(identity);
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls = {
    review,
    change: () => {
      throw Error(
        'Open the current project before editing a procurement details.',
      );
    },
    submit: async () => {
      throw Error(
        'Open the current project before queueing a procurement command.',
      );
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another procurement command.',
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
        const page = await readProjectProcurementHistory(identity, cursor);
        setCopies((previous) =>
          cursor ? [...previous, ...page.items] : page.items,
        );
        setNext(page.nextCursor);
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
      <a href={projectProcurementLink(identity)}>
        Open current project material form
      </a>
      {loaded ? (
        <ProjectProcurementPanel
          identity={identity}
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? newProjectProcurementForm(identity.operation),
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
          Review earlier procurement details
        </button>
      )}
      {!loaded && message && <p role="status">{message}</p>}
    </div>
  );
}

export function ProjectProcurementRetainedRow({ row }: { row: PhoneRow }) {
  const identity = projectProcurementCancellationIdentity(row);
  return identity ? (
    <ProjectProcurementRetainedCommand
      operation={identity.operation}
      projectId={identity.projectId}
      recordId={identity.recordId}
      label="Review retained procurement command"
    />
  ) : (
    <ProjectProcurementLegacyRow row={row} />
  );
}
export function ProjectProcurementLegacyRow({ row }: { row: PhoneRow }) {
  const project = z.uuid().safeParse(row.input.projectId),
    values = row.input.values;
  if (
    row.kind !== 'site' ||
    !['material_permission', 'cash'].includes(String(row.input.operation)) ||
    !project.success ||
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values)
  )
    return (
      <p>
        Reopen this exact project to review the original procurement command.
      </p>
    );
  const entries = Object.entries(values);
  if (entries.some(([, value]) => typeof value !== 'string'))
    return (
      <p>
        The earlier procurement copy remains retained. Its exact inputs need
        review in the original project.
      </p>
    );
  return (
    <details>
      <summary>Earlier procurement preparation</summary>
      <p>
        This earlier copy remains read-only. Prepare any new command against the
        current project source.
      </p>
      <dl>
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>
              <pre>{String(value)}</pre>
            </dd>
          </div>
        ))}
      </dl>
      <a href={'/dashboard/projects/' + project.data + '/procurement'}>
        Open current procurement
      </a>
    </details>
  );
}

/** Native keeps a scoped locator even for raw drafts and archived commands,
 * which have no active queue row after a material is removed or cancelled. */
export function ProjectProcurementSavedCommands() {
  const reader = useRef<ReturnType<typeof openProjectProcurementSaved> | null>(
    null,
  );
  const working = useRef(false);
  const [items, setItems] = useState<ProjectProcurementSaved['items']>([]);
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
      reader.current ??= openProjectProcurementSaved();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [
                  projectProcurementKey(item),
                  item,
                ]),
              ).values(),
            ],
      );
      setNext(page.nextCursor);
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
      <summary>Saved procurement commands</summary>
      <p>
        Review original procurement details, pending commands and acknowledged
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
        Review saved procurement commands
      </button>
      {loaded && !items.length && (
        <p>
          No saved procurement commands are available with current project
          access.
        </p>
      )}
      {items.map((item) => (
        <article key={projectProcurementKey(item)}>
          <h4>{item.title}</h4>
          <ProjectProcurementRetainedCommand
            operation={item.operation}
            projectId={item.projectId}
            recordId={item.recordId}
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
          Review more saved procurement commands
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
