'use client';
import {
  canEditProjectStageField,
  canSubmitProjectStageField,
  currentProjectStageFieldPhotos,
  projectStageFieldPhotoKey,
  sameProjectStageFieldEvidence,
  sameProjectStageFieldTarget,
  type ProjectStageFieldAttachment,
  type ProjectStageFieldSelection,
  type ProjectStageFieldView,
} from './project-stage-field-model';
import type { ProjectStageFieldForm } from './project-stage-field-types';
import type { ProjectStageFieldHistory } from './project-stage-field-session';
import {
  projectStageFieldActionLabel,
  ProjectStageFieldRawValues,
  ProjectStageFieldExtraFields,
} from './project-stage-field-values';
export type ProjectStageFieldPanelState = {
  view: ProjectStageFieldView | null;
  form: ProjectStageFieldForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectStageFieldHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type ProjectStageFieldControls = {
  change: (patch: Partial<ProjectStageFieldForm>) => void;
  importPhoto: (file: File) => Promise<void>;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
  preview: (
    attachment: ProjectStageFieldAttachment,
    archive?: string,
  ) => Promise<void>;
};
export function ProjectStageFieldPanel({
  projectId,
  state,
  selection,
  controls,
  readOnly = false,
  engineers = [],
  prompts = [],
}: {
  projectId: string;
  state: ProjectStageFieldPanelState;
  selection: ProjectStageFieldSelection | null;
  controls: ProjectStageFieldControls;
  readOnly?: boolean;
  engineers?: readonly { id: string; label: string }[];
  prompts?: readonly { label: string; unit: string }[];
}) {
  const { view, form } = state;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectStageField(view, selection);
  const waiting = state.busy || state.pendingWrites > 0;
  const photos = currentProjectStageFieldPhotos(view, selection);
  const actions =
    selection?.actions.filter((action) => view?.actions.includes(action)) ?? [];
  const selectedPhoto = form.photo?.kind === 'existing' ? form.photo : null;
  const availablePhoto =
    selectedPhoto &&
    photos.some((photo) =>
      sameProjectStageFieldEvidence(
        { kind: 'existing', ...photo },
        selectedPhoto,
      ),
    );
  const photoKey = selectedPhoto
    ? (availablePhoto ? '' : 'retained:') +
      projectStageFieldPhotoKey(selectedPhoto)
    : '';
  const attachment =
    view?.attachment &&
    sameProjectStageFieldEvidence(view.attachment.photo, form.photo)
      ? view.attachment
      : null;
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameProjectStageFieldTarget(view.currentTarget, selection.target);
  return (
    <div className="pv2-qc-review-form" aria-label="Saved field command">
      {view && (
        <>
          <h4>
            {view.target.stageTitle} · {view.target.title}
          </h4>
          <p>
            Original item state: {view.target.status}. Retained command:{' '}
            <strong>
              {view.status === 'done'
                ? 'Original field command acknowledged'
                : view.status === 'sending'
                  ? 'Waiting for confirmation'
                  : view.status === 'review'
                    ? 'Held for review'
                    : view.status === 'pending'
                      ? 'Queued for Sync'
                      : 'Unsent field draft'}
            </strong>
            .
          </p>
          <p>
            Field work, quality review and final stage certification require
            their own approvals.
          </p>
          {view.receipt && (
            <p role="status">
              The original field command was acknowledged with state{' '}
              {view.receipt.status}.
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable field source is available. The original
              command and evidence remain available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The field item, work order, access or photographs changed. Review the
          retained command against the current source.
        </p>
      )}
      {selection?.blockers.map((blocker) => (
        <p key={blocker}>{blocker}</p>
      ))}
      {state.pendingWrites > 0 && (
        <p role="status">Saving field text on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      {!readOnly ? (
        <>
          <label>
            Field action
            <select
              aria-label="Field action"
              value={form.action}
              disabled={!editable}
              onChange={(event) =>
                controls.change({
                  action: event.target.value as ProjectStageFieldForm['action'],
                })
              }
            >
              <option value="">Choose a current field action</option>
              {form.action && !actions.includes(form.action) && (
                <option value={form.action}>
                  {projectStageFieldActionLabel(form.action)} · retained choice
                </option>
              )}
              {actions.map((action) => (
                <option key={action} value={action}>
                  {projectStageFieldActionLabel(action)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Work note
            <textarea
              aria-label="Work note"
              rows={3}
              maxLength={16000}
              value={form.note}
              disabled={!editable}
              onChange={(event) =>
                controls.change({ note: event.target.value })
              }
            />
          </label>
          {form.note.length > 2000 && (
            <p>
              All raw remarks remain saved. Keep submitted remarks within 2,000
              characters for actions that use them.
            </p>
          )}
          <ProjectStageFieldExtraFields
            engineers={engineers}
            prompts={prompts}
            form={form}
            editable={editable}
            change={controls.change}
          />
          <label>
            Field photograph
            <input
              type="file"
              aria-label="Field photograph"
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
              aria-label="Existing field photograph"
              value={photoKey}
              disabled={!editable}
              onChange={(event) => {
                const value = event.target.value;
                const photo = value
                  ? photos.find(
                      (candidate) =>
                        projectStageFieldPhotoKey(candidate) === value,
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
                  key={projectStageFieldPhotoKey(photo)}
                  value={projectStageFieldPhotoKey(photo)}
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
        </>
      ) : (
        <ProjectStageFieldRawValues values={form} />
      )}
      {form.photo && (
        <section aria-label="Retained field photograph">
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
                View retained field photo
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
            !canSubmitProjectStageField(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved field command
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
        Review current field source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent copy and review current field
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
          Start another field command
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
          Check original field receipt
        </button>
      )}
      <details>
        <summary>Earlier saved field commands</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            className="pv2-button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier saved field commands
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier field copies are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h5>
              {copy.target.stageTitle} · {copy.target.title}
            </h5>
            <p>
              {copy.status === 'done'
                ? 'Original command acknowledged'
                : copy.status === 'cancelled'
                  ? 'Cancelled before dispatch'
                  : 'Unsent saved field work'}{' '}
              · {copy.values.action || 'No action selected'}
            </p>
            <ProjectStageFieldRawValues values={copy.values} />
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
                  View earlier field photo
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
            Review more saved field commands
          </button>
        )}
      </details>
    </div>
  );
}
