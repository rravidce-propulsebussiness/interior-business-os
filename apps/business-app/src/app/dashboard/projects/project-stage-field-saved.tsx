'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectStageFieldKind } from './project-stage-field-types';
import type { PhoneRow } from '../phone-editor';
import { projectStageFieldCancellationIdentity } from './project-stage-field-cancellation';
import {
  ProjectStageFieldPanel,
  type ProjectStageFieldControls,
} from './project-stage-field-editor';
import { readProjectStageFieldAttachment } from './project-stage-field-attachment';
import type { ProjectStageFieldView } from './project-stage-field-model';
import {
  newProjectStageFieldForm,
  openProjectStageFieldSaved,
  openProjectStageFieldSession,
  readProjectStageFieldHistory,
  type ProjectStageFieldHistory,
  type ProjectStageFieldSaved,
  type ProjectStageFieldSession,
} from './project-stage-field-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved field command could not be reviewed. Its text and photograph remain retained.';
export function ProjectStageFieldRetainedFinding({
  projectId,
  stageId,
  kind,
  index,
  label = 'Open saved field command',
}: {
  projectId: string;
  stageId: string;
  kind: ProjectStageFieldKind;
  index: number;
  label?: string;
}) {
  const session = useRef<ProjectStageFieldSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectStageFieldView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<ProjectStageFieldHistory['items']>([]);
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
      const opened = await openProjectStageFieldSession(
        projectId,
        stageId,
        kind,
        index,
      );
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls: ProjectStageFieldControls = {
    review,
    change: () => {
      throw Error('Open the current project before editing field evidence.');
    },
    importPhoto: async () => {
      throw Error(
        'Open the current project before importing an field photograph.',
      );
    },
    submit: async () => {
      throw Error('Open the current project before queueing a field command.');
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another field command.',
      );
    },
    history: (cursor = '') =>
      run(async () => {
        const page = await readProjectStageFieldHistory(
          projectId,
          stageId,
          kind,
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
          throw Error('Open the retained original command first.');
        await session.current.checkReceipt();
        setView(session.current.view);
        setMessage(
          'Original field receipt check requested. Sync checks the command without submitting or uploading it again.',
        );
      }),
    preview: (attachment, archive) =>
      run(async () => {
        const file = await readProjectStageFieldAttachment(
          { projectId, stageId, kind, index },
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
          '/timeline#project-stage-field-' +
          stageId +
          '-' +
          kind +
          '-' +
          index
        }
      >
        Open current project field form
      </a>
      {loaded ? (
        <ProjectStageFieldPanel
          projectId={projectId}
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? newProjectStageFieldForm(),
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
          Review earlier saved field commands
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
            alt="Original retained field photograph"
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
export function ProjectStageFieldRetainedRow({ row }: { row: PhoneRow }) {
  const identity = projectStageFieldCancellationIdentity(row);
  return identity ? (
    <ProjectStageFieldRetainedFinding
      projectId={identity.projectId}
      stageId={identity.stageId}
      kind={identity.kind}
      index={identity.index}
      label="Review retained field command"
    />
  ) : (
    <p>
      Reopen the exact project to review its retained field command and
      evidence.
    </p>
  );
}
export function ProjectStageFieldSavedFindings() {
  const reader = useRef<ReturnType<typeof openProjectStageFieldSaved> | null>(
    null,
  );
  const working = useRef(false);
  const [items, setItems] = useState<ProjectStageFieldSaved['items']>([]);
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
      reader.current ??= openProjectStageFieldSaved();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [
                  item.projectId +
                    ':' +
                    item.stageId +
                    ':' +
                    item.kind +
                    ':' +
                    item.index,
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
      <summary>Saved field commands</summary>
      <p>
        Original raw commands, photographs and earlier acknowledgments remain
        reviewable after a field item disappears from the current project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review saved field commands
      </button>
      {loaded && !items.length && (
        <p>
          No saved field commands are available with current project access.
        </p>
      )}
      {items.map((item) => (
        <article
          key={
            item.projectId +
            ':' +
            item.stageId +
            ':' +
            item.kind +
            ':' +
            item.index
          }
        >
          <h4>
            {item.stageTitle} · {item.title}
          </h4>
          <ProjectStageFieldRetainedFinding
            projectId={item.projectId}
            stageId={item.stageId}
            kind={item.kind}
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
          Review more saved field commands
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
