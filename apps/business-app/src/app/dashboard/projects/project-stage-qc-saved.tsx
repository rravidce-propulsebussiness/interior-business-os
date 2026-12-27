'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { projectStageQcCancellationIdentity } from './project-stage-qc-cancellation';
import {
  ProjectStageQcPanel,
  type ProjectStageQcControls,
} from './project-stage-qc-editor';
import { readProjectStageQcAttachment } from './project-stage-qc-attachment';
import type { ProjectStageQcView } from './project-stage-qc-model';
import {
  newProjectStageQcForm,
  openProjectStageQcSaved,
  openProjectStageQcSession,
  readProjectStageQcHistory,
  type ProjectStageQcHistory,
  type ProjectStageQcSaved,
  type ProjectStageQcSession,
} from './project-stage-qc-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved QC finding could not be reviewed. Its text and photograph remain retained.';
export function ProjectStageQcRetainedFinding({
  projectId,
  stageId,
  index,
  label = 'Open saved QC finding',
}: {
  projectId: string;
  stageId: string;
  index: number;
  label?: string;
}) {
  const session = useRef<ProjectStageQcSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectStageQcView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<ProjectStageQcHistory['items']>([]);
  const [loaded, setLoaded] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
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
      setPreview(null);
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
      const opened = await openProjectStageQcSession(projectId, stageId, index);
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls: ProjectStageQcControls = {
    review,
    change: () => {
      throw Error(
        'Open the current project before editing inspection evidence.',
      );
    },
    importPhoto: async () => {
      throw Error(
        'Open the current project before importing an inspection photograph.',
      );
    },
    submit: async () => {
      throw Error('Open the current project before queueing a QC finding.');
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another QC finding.',
      );
    },
    history: (cursor = '') =>
      run(async () => {
        const page = await readProjectStageQcHistory(
          projectId,
          stageId,
          index,
          cursor,
        );
        setCopies((prior) => (cursor ? [...prior, ...page.items] : page.items));
        setNext(page.next);
        setHistoryLoaded(true);
        setLoaded(true);
      }),
    checkReceipt: () =>
      run(async () => {
        if (!session.current)
          throw Error('Open the retained original finding first.');
        await session.current.checkReceipt();
        setMessage(
          'Original QC receipt check requested. Sync checks the finding without submitting or uploading it again.',
        );
      }),
    preview: (attachment, archive) =>
      run(async () => {
        const file = await readProjectStageQcAttachment(
          { projectId, stageId, index },
          attachment,
          archive,
        );
        if (live.current) setPreview(URL.createObjectURL(file));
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
          '/timeline#project-stage-qc-' +
          stageId +
          '-' +
          index
        }
      >
        Open current project QC form
      </a>
      {loaded ? (
        <ProjectStageQcPanel
          projectId={projectId}
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? newProjectStageQcForm(),
            busy,
            pendingWrites: 0,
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
          Review earlier saved QC findings
        </button>
      )}
      {!loaded && message && <p role="status">{message}</p>}
      {preview && (
        <div>
          <Image
            src={preview}
            width={800}
            height={600}
            unoptimized
            alt="Original retained inspection photograph"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
          <button type="button" onClick={() => setPreview(null)}>
            Close photograph review
          </button>
        </div>
      )}
    </div>
  );
}
export function ProjectStageQcRetainedRow({ row }: { row: PhoneRow }) {
  const identity = projectStageQcCancellationIdentity(row);
  return identity ? (
    <ProjectStageQcRetainedFinding
      projectId={identity.projectId}
      stageId={identity.stageId}
      index={identity.index}
      label="Review retained QC finding"
    />
  ) : (
    <p>
      Reopen the exact project to review its retained QC finding and evidence.
    </p>
  );
}
export function ProjectStageQcSavedFindings() {
  const reader = useRef<ReturnType<typeof openProjectStageQcSaved> | null>(
    null,
  );
  const working = useRef(false);
  const [items, setItems] = useState<ProjectStageQcSaved['items']>([]);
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
      reader.current ??= openProjectStageQcSaved();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [
                  item.projectId + ':' + item.stageId + ':' + item.index,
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
      <summary>Saved QC findings</summary>
      <p>
        Original raw inspections, photographs and earlier acknowledged findings
        remain reviewable after a QC item disappears from the current project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review saved QC findings
      </button>
      {loaded && !items.length && (
        <p>No saved QC findings are available with current project access.</p>
      )}
      {items.map((item) => (
        <article key={item.projectId + ':' + item.stageId + ':' + item.index}>
          <h4>
            {item.stageTitle} · {item.title}
          </h4>
          <ProjectStageQcRetainedFinding
            projectId={item.projectId}
            stageId={item.stageId}
            index={item.index}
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
          Review more saved QC findings
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
