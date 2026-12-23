'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useProjectStageQcIndex } from './project-stage-qc-context';
import { requestProjectStageQcReview } from './project-stage-qc-review';
import {
  canEditProjectStageQc,
  canSubmitProjectStageQc,
  currentProjectStageQcPhotos,
  projectStageQcPhotoKey,
  sameProjectStageQcEvidence,
  sameProjectStageQcForm,
  sameProjectStageQcTarget,
  selectProjectStageQc,
  type ProjectStageQcAttachment,
  type ProjectStageQcSelection,
  type ProjectStageQcView,
} from './project-stage-qc-model';
import {
  newProjectStageQcForm,
  openProjectStageQcSession,
  readProjectStageQcHistory,
  type ProjectStageQcHistory,
  type ProjectStageQcSession,
} from './project-stage-qc-session';
import type { ProjectStageQcForm } from './project-stage-qc-types';
import { projectStageQcFormSchema } from './project-stage-qc-schema';

export type ProjectStageQcPanelState = {
  view: ProjectStageQcView | null;
  form: ProjectStageQcForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectStageQcHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type ProjectStageQcControls = {
  change: (patch: Partial<ProjectStageQcForm>) => void;
  importPhoto: (file: File) => Promise<void>;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
  preview: (
    attachment: ProjectStageQcAttachment,
    archive?: string,
  ) => Promise<void>;
};
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'This QC finding needs review. Its original text and photograph remain retained.';
const decisionLabel = (decision: string) =>
  decision === 'passed'
    ? 'Pass this QC item'
    : 'Fail — corrective work required';

export function ProjectStageQcPanel({
  projectId,
  state,
  selection,
  controls,
  readOnly = false,
}: {
  projectId: string;
  state: ProjectStageQcPanelState;
  selection: ProjectStageQcSelection | null;
  controls: ProjectStageQcControls;
  readOnly?: boolean;
}) {
  const { view, form } = state;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectStageQc(view, selection);
  const waiting = state.busy || state.pendingWrites > 0;
  const photos = currentProjectStageQcPhotos(view, selection);
  const decisions =
    selection?.decisions.filter((decision) =>
      view?.decisions.includes(decision),
    ) ?? [];
  const selectedPhoto = form.photo?.kind === 'existing' ? form.photo : null;
  const availablePhoto =
    selectedPhoto &&
    photos.some((photo) =>
      sameProjectStageQcEvidence({ kind: 'existing', ...photo }, selectedPhoto),
    );
  const photoKey = selectedPhoto
    ? (availablePhoto ? '' : 'retained:') +
      projectStageQcPhotoKey(selectedPhoto)
    : '';
  const attachment =
    view?.attachment &&
    sameProjectStageQcEvidence(view.attachment.photo, form.photo)
      ? view.attachment
      : null;
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameProjectStageQcTarget(view.currentTarget, selection.target);
  return (
    <div className="pv2-qc-review-form" aria-label="Saved QC finding">
      {view && (
        <>
          <h4>
            {view.target.stageTitle} · {view.target.title}
          </h4>
          <p>
            Original field check: {view.target.fieldStatus}. Retained finding:{' '}
            <strong>
              {view.status === 'done'
                ? 'Original QC finding acknowledged'
                : view.status === 'sending'
                  ? 'Waiting for confirmation'
                  : view.status === 'review'
                    ? 'Held for review'
                    : view.status === 'pending'
                      ? 'Queued for Sync'
                      : 'Unsent inspection draft'}
            </strong>
            .
          </p>
          <p>
            Other inspections and final stage certification remain independent.
          </p>
          {view.receipt && (
            <p role="status">
              The original{' '}
              {view.receipt.values.decision === 'failed'
                ? 'failed QC finding was recorded; corrective work is required'
                : 'passed QC finding was recorded for this item only'}
              .
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable QC source is available. The original finding
              and evidence remain available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The field check, inspection order, access or photographs changed.
          Review the retained finding against the current source.
        </p>
      )}
      {selection?.blockers.map((blocker) => (
        <p key={blocker}>{blocker}</p>
      ))}
      {state.pendingWrites > 0 && (
        <p role="status">Saving inspection text on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      {!readOnly ? (
        <>
          <label>
            Site QC result
            <select
              aria-label="Site QC result"
              value={form.decision}
              disabled={!editable}
              onChange={(event) =>
                controls.change({
                  decision: event.target
                    .value as ProjectStageQcForm['decision'],
                })
              }
            >
              <option value="">Choose an inspection result</option>
              {form.decision && !decisions.includes(form.decision) && (
                <option value={form.decision}>
                  {decisionLabel(form.decision)} · retained choice
                </option>
              )}
              {decisions.map((decision) => (
                <option key={decision} value={decision}>
                  {decisionLabel(decision)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Inspection remarks (optional)
            <textarea
              aria-label="Inspection remarks"
              rows={3}
              maxLength={16000}
              value={form.notes}
              disabled={!editable}
              onChange={(event) =>
                controls.change({ notes: event.target.value })
              }
            />
          </label>
          {Array.from(form.notes.replace(/^ +| +$/g, '')).length > 2000 && (
            <p>
              All raw remarks remain saved. Keep submitted remarks within 2,000
              characters after trimming outside spaces.
            </p>
          )}
          <label>
            Inspection photograph
            <input
              type="file"
              aria-label="Inspection photograph"
              accept="image/jpeg,image/png,image/webp"
              disabled={
                !editable || waiting || !selection?.upload || !view?.canUpload
              }
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.currentTarget.value = '';
                if (file) void controls.importPhoto(file);
              }}
            />
          </label>
          <label>
            Or choose an existing project photograph
            <select
              aria-label="Existing project photograph"
              value={photoKey}
              disabled={!editable}
              onChange={(event) => {
                const value = event.target.value;
                const photo = value
                  ? photos.find(
                      (candidate) =>
                        projectStageQcPhotoKey(candidate) === value,
                    )
                  : null;
                if (photo !== undefined)
                  controls.change({
                    photo: photo ? { kind: 'existing', ...photo } : null,
                  });
              }}
            >
              <option value="">Select photo evidence</option>
              {selectedPhoto && !availablePhoto && (
                <option value={photoKey}>
                  {selectedPhoto.filename} · retained evidence
                </option>
              )}
              {photos.map((photo) => (
                <option
                  key={projectStageQcPhotoKey(photo)}
                  value={projectStageQcPhotoKey(photo)}
                >
                  {photo.filename}
                </option>
              ))}
            </select>
          </label>
          {form.photo && (
            <button
              type="button"
              className="pv2-button"
              disabled={!editable}
              onClick={() => controls.change({ photo: null })}
            >
              Clear selected photo
            </button>
          )}
          <label className="pv2-qc-visit-confirm">
            <input
              type="checkbox"
              aria-label="I personally visited the project site and inspected this item."
              checked={form.onsite}
              disabled={!editable}
              onChange={(event) =>
                controls.change({ onsite: event.target.checked })
              }
            />
            <span>
              I personally visited the project site and inspected this item.
            </span>
          </label>
        </>
      ) : (
        <>
          <p>
            Original result:{' '}
            {form.decision
              ? decisionLabel(form.decision)
              : 'No decision selected'}
            .
          </p>
          <p style={{ whiteSpace: 'pre-wrap' }}>
            {form.notes || 'No additional remarks'}
          </p>
          <p>
            {form.onsite
              ? 'The original on-site confirmation is retained.'
              : 'On-site inspection has not been confirmed.'}
          </p>
        </>
      )}
      {form.photo && (
        <section aria-label="Retained QC photograph">
          <p>
            {attachment?.name ?? form.photo.filename} · {form.photo.mime} ·{' '}
            {form.photo.byteSize} bytes
          </p>
          {form.photo.kind === 'existing' && view && (
            <a
              href={
                '/dashboard/projects/' +
                view.projectId +
                '/site/media/' +
                form.photo.mediaId
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              Open current project photograph
            </a>
          )}
          {attachment && (
            <>
              <p>
                {attachment.complete
                  ? 'Complete photograph saved on this phone.'
                  : 'Photograph partly saved: ' +
                    attachment.bytes +
                    ' of ' +
                    attachment.photo.byteSize +
                    ' bytes. Reselect the same photograph to resume its original copy.'}
              </p>
              <button
                type="button"
                className="pv2-button"
                disabled={waiting || !attachment.complete}
                onClick={() => {
                  void controls.preview(attachment);
                }}
              >
                View retained inspection photo
              </button>
            </>
          )}
        </section>
      )}
      {!readOnly && view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            waiting ||
            !canSubmitProjectStageQc(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved QC finding
        </button>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={waiting}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current QC source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent copy and inspect again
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
          Start another QC finding
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          className="pv2-button"
          disabled={waiting}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original QC receipt
        </button>
      )}
      <details>
        <summary>Earlier saved QC findings</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            className="pv2-button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier saved QC findings
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier QC copies are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h5>
              {copy.target.stageTitle} · {copy.target.title}
            </h5>
            <p>
              {copy.status === 'done'
                ? 'Original finding acknowledged'
                : copy.status === 'cancelled'
                  ? 'Cancelled before dispatch'
                  : 'Unsent saved inspection'}{' '}
              · {copy.values.decision || 'No decision selected'}
            </p>
            <p style={{ whiteSpace: 'pre-wrap' }}>
              {copy.values.notes || 'No additional remarks'}
            </p>
            {copy.values.photo?.kind === 'existing' && (
              <>
                <p>
                  Saved selection: {copy.values.photo.filename} ·{' '}
                  {copy.values.photo.mime} · {copy.values.photo.byteSize} bytes
                </p>
                <a
                  href={
                    '/dashboard/projects/' +
                    projectId +
                    '/site/media/' +
                    copy.values.photo.mediaId
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open current project photograph
                </a>
              </>
            )}
            {copy.attachment && (
              <>
                <p>
                  {copy.attachment.name} · {copy.attachment.bytes} retained
                  bytes
                </p>
                <button
                  type="button"
                  disabled={waiting || !copy.attachment.complete}
                  onClick={() => {
                    void controls.preview(copy.attachment!, copy.id);
                  }}
                >
                  View earlier inspection photo
                </button>
              </>
            )}
          </article>
        ))}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history(state.next!);
            }}
          >
            Review more saved QC findings
          </button>
        )}
      </details>
    </div>
  );
}

type Binding = {
  session: ProjectStageQcSession;
  scope: string | null;
  photoScope: string | null;
  current: ProjectStageQcForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: ProjectStageQcHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (): ProjectStageQcPanelState => ({
  view: null,
  form: newProjectStageQcForm(),
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});

export function ProjectStageQcEditor({
  projectId,
  stageId,
  index,
}: {
  projectId: string;
  stageId: string;
  index: number;
}) {
  const inventory = useProjectStageQcIndex();
  const latest = useRef(inventory);
  const live = useRef(false);
  const opening = useRef(false);
  const binding = useRef<Binding | null>(null);
  const [state, setState] = useState<ProjectStageQcPanelState>(empty);
  const [preview, setPreview] = useState<string | null>(null);
  useLayoutEffect(() => {
    latest.current = inventory;
  }, [inventory]);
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
  const selection = selectProjectStageQc(inventory, projectId, stageId, index);
  const [scope, setScope] = useState<string | null>(null);
  const [photoScope, setPhotoScope] = useState<string | null>(null);
  const selected = () =>
    selectProjectStageQc(latest.current, projectId, stageId, index);
  const publish = (entry: Binding) => {
    if (!live.current || binding.current !== entry) return;
    setState({
      view: entry.session.view,
      form: structuredClone(entry.current),
      busy: entry.busy,
      pendingWrites: entry.pendingWrites,
      failed: entry.failed,
      changed: false,
      message: entry.message,
      copies: entry.copies,
      historyLoaded: entry.historyLoaded,
      next: entry.next,
    });
  };
  const owned = () => {
    const entry = binding.current;
    const current = selected();
    if (
      !entry ||
      !current ||
      entry.failed ||
      entry.scope !== current.scope ||
      entry.photoScope !== current.photoScope
    )
      throw Error(
        'Review the saved inspection against the current field check, permission and photographs.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!latest.current || latest.current.projectId !== projectId)
      throw Error('Reopen this exact project to review saved QC findings.');
    const current = selected();
    const session = await openProjectStageQcSession(projectId, stageId, index);
    if (!live.current) return;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      photoScope: current?.photoScope ?? null,
      current: session.view.values ?? newProjectStageQcForm(),
      busy: false,
      pendingWrites: 0,
      failed: false,
      message:
        session.view.message ||
        'Review the retained inspection. Choosing a result or saving text does not submit QC.',
      serial: Promise.resolve(),
      copies: [],
      historyLoaded: false,
      next: null,
    };
    binding.current = entry;
    setScope(entry.scope);
    setPhotoScope(entry.photoScope);
    publish(entry);
  };
  const run = async (task: () => Promise<void>) => {
    const entry = binding.current;
    if (opening.current || entry?.busy || (entry?.pendingWrites ?? 0) > 0)
      return;
    opening.current = true;
    if (entry) {
      entry.busy = true;
      entry.message = '';
      publish(entry);
    } else setState((prior) => ({ ...prior, busy: true, message: '' }));
    try {
      await task();
    } catch (error) {
      if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry);
      } else if (live.current)
        setState((prior) => ({
          ...prior,
          failed: true,
          message: explain(error),
        }));
    } finally {
      opening.current = false;
      if (entry && binding.current === entry) {
        entry.busy = false;
        publish(entry);
      } else if (live.current) setState((prior) => ({ ...prior, busy: false }));
    }
  };
  const controls: ProjectStageQcControls = {
    change: (patch) => {
      let entry: Binding;
      try {
        const ownedState = owned();
        entry = ownedState.entry;
        if (
          entry.busy ||
          opening.current ||
          !canEditProjectStageQc(entry.session.view, ownedState.current)
        )
          return;
        const form = projectStageQcFormSchema.parse({
          ...entry.current,
          ...patch,
        });
        entry.current = form;
        entry.pendingWrites++;
        entry.message = '';
        publish(entry);
        const original = entry;
        const write = original.serial
          .then(async () => {
            const current = selected();
            if (
              original.failed ||
              !current ||
              original.scope !== current.scope ||
              original.photoScope !== current.photoScope
            )
              throw Error(
                'The QC source or evidence changed while text was saving. Keep the visible text and review its retained copy.',
              );
            // Compare only at the head of the serialized queue. An earlier A
            // acknowledgment cannot skip A when a later B is still in flight.
            if (!sameProjectStageQcForm(original.session.view.values, form))
              await original.session.save(form);
            original.message =
              'Inspection text saved on this phone. Queue the completed finding explicitly.';
          })
          .catch((error: unknown) => {
            original.failed = true;
            original.message = explain(error);
          })
          .finally(() => {
            original.pendingWrites--;
            publish(original);
          });
        original.serial = write;
      } catch (error) {
        if (live.current)
          setState((prior) => ({
            ...prior,
            failed: true,
            message: explain(error),
          }));
      }
    },
    submit: () =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !canSubmitProjectStageQc(entry.session.view, current, entry.current)
        )
          throw Error(
            'Save the explicit QC result, optional remarks, on-site confirmation and complete photo evidence before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'QC finding queued for Sync. The project is unchanged until its original server receipt is confirmed.';
        publish(entry);
      }),
    review: () =>
      run(async () => {
        const entry = binding.current;
        const current = selected();
        const target =
          current?.target ??
          entry?.session.view.currentTarget ??
          entry?.session.view.target;
        if (!latest.current || !target) {
          await load();
          return;
        }
        const unchanged = await requestProjectStageQcReview(
          projectId,
          latest.current.organizationId,
          target,
        );
        if (!live.current) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'The QC source or photographs changed. Review the retained inspection against the current project.';
            publish(entry);
          }
          return;
        }
        await load();
      }),
    start: (fresh) =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !current.submit ||
          !entry.session.view.currentTarget ||
          !sameProjectStageQcTarget(
            current.target,
            entry.session.view.currentTarget,
          )
        )
          throw Error(
            'Review the current field check before starting another finding.',
          );
        await (fresh
          ? entry.session.startFresh()
          : entry.session.startCurrent());
        entry.current = newProjectStageQcForm();
        entry.copies = [];
        entry.historyLoaded = false;
        entry.next = null;
        entry.message =
          'The earlier inspection is archived. Result, remarks, on-site confirmation and photo are blank; nothing has been queued.';
        publish(entry);
      }),
    importPhoto: (file) =>
      run(async () => {
        const { entry, current } = owned();
        if (!current.upload || !entry.session.view.canUpload)
          throw Error('Current inspection-photo upload access is required.');
        try {
          await entry.session.importPhoto(file, entry.current);
        } finally {
          entry.current = entry.session.view.values ?? entry.current;
          publish(entry);
        }
        entry.message =
          'The complete original inspection photograph is retained on this phone. Queue the finding explicitly when ready.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        const entry = binding.current;
        const page = entry
          ? await entry.session.history(cursor)
          : await readProjectStageQcHistory(projectId, stageId, index, cursor);
        if (entry) {
          entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
          entry.next = page.next;
          entry.historyLoaded = true;
          publish(entry);
        } else if (live.current)
          setState((prior) => ({
            ...prior,
            copies: cursor ? [...prior.copies, ...page.items] : page.items,
            next: page.next,
            historyLoaded: true,
          }));
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry) throw Error('Open the retained QC finding first.');
        await entry.session.checkReceipt();
        entry.message =
          'Original QC receipt check requested. Sync checks acknowledgment without submitting the finding or uploading its photograph again.';
        publish(entry);
      }),
    preview: (attachment, archive) =>
      run(async () => {
        const entry = binding.current;
        if (!entry)
          throw Error(
            'Open the original saved inspection before viewing its photograph.',
          );
        const file = await entry.session.readPhoto(attachment, archive);
        if (live.current) setPreview(URL.createObjectURL(file));
      }),
  };
  return (
    <div id={'project-stage-qc-' + stageId + '-' + index}>
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved QC finding
      </button>
      {!inventory && (
        <p role="status">
          Sync and reopen this exact project to review on-site QC.
        </p>
      )}
      {!state.view && inventory?.message && (
        <p role="status">{inventory.message}</p>
      )}
      <ProjectStageQcPanel
        projectId={projectId}
        state={{
          ...state,
          changed:
            !!state.view &&
            (scope !== (selection?.scope ?? null) ||
              photoScope !== (selection?.photoScope ?? null)),
        }}
        selection={selection}
        controls={controls}
      />
      {preview && (
        <section aria-label="Retained inspection photo preview">
          <Image
            src={preview}
            width={800}
            height={600}
            unoptimized
            alt="Original retained inspection photograph"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
          <button type="button" onClick={() => setPreview(null)}>
            Close inspection photo preview
          </button>
        </section>
      )}
    </div>
  );
}
