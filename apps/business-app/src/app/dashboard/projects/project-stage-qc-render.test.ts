import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './project-stage-qc-session';
import type * as Cancellations from './project-stage-qc-cancellation';
import type * as Attachments from './project-stage-qc-attachment';
import type { ProjectStageQcCancellationReview } from './project-stage-qc-cancellation';
import { ProjectStageQcProvider } from './project-stage-qc-context';
import { ProjectStageQcPanel } from './project-stage-qc-editor';
import { StageOnsiteQcReview } from './project-onsite-qc-review';
import {
  ProjectStageQcCancellationControl,
  ProjectStageQcCancellationHistory,
  ProjectStageQcCancellationPanel,
} from './project-stage-qc-cancellation-review';
import {
  ProjectStageQcRetainedFinding,
  ProjectStageQcSavedFindings,
} from './project-stage-qc-saved';
import { ProjectStageQcPhotoReview } from './project-stage-qc-photo-review';
import {
  projectStageQcIndex,
  selectProjectStageQc,
} from './project-stage-qc-model';
import { newProjectStageQcForm } from './project-stage-qc-session';
import {
  doneView,
  form,
  nativeView,
  other,
  photo,
  projectId,
  provider,
  submissionId,
  target,
  upload,
} from './project-stage-qc.test-fixtures';

const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  history: vi.fn(),
  saved: vi.fn(),
  cancel: vi.fn(),
  cancelled: vi.fn(),
  attachment: vi.fn(),
  server: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-stage-qc-session', async (original) => ({
  ...(await original<typeof Sessions>()),
  openProjectStageQcSession: mock.open,
  readProjectStageQcHistory: mock.history,
  openProjectStageQcSaved: mock.saved,
}));
vi.mock('./project-stage-qc-cancellation', async (original) => ({
  ...(await original<typeof Cancellations>()),
  openProjectStageQcCancellation: mock.cancel,
  openProjectStageQcCancellationHistory: mock.cancelled,
}));
vi.mock('./project-stage-qc-attachment', async (original) => ({
  ...(await original<typeof Attachments>()),
  readProjectStageQcAttachment: mock.attachment,
}));
vi.mock('./[id]/site/onsite-qc-actions', () => ({
  recordOnsiteStageQcItem: mock.server,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => {
  mock.local = true;
  vi.clearAllMocks();
});

const panel = (): ComponentProps<typeof ProjectStageQcPanel> => ({
  projectId,
  state: {
    view: nativeView(),
    form: form(),
    busy: false,
    pendingWrites: 0,
    failed: false,
    changed: false,
    message: '',
    copies: [],
    historyLoaded: false,
    next: null,
  },
  selection: selectProjectStageQc(
    projectStageQcIndex(provider()),
    projectId,
    target.stageId,
    target.index,
  ),
  controls: {
    change: vi.fn(),
    importPhoto: vi.fn(),
    submit: vi.fn(),
    review: vi.fn(),
    start: vi.fn(),
    history: vi.fn(),
    checkReceipt: vi.fn(),
    preview: vi.fn(),
  },
});
const render = (props = panel()) =>
  renderToStaticMarkup(createElement(ProjectStageQcPanel, props));
const reviewProps = (): ComponentProps<typeof StageOnsiteQcReview> => ({
  projectId,
  stageId: target.stageId,
  stageName: target.stageTitle,
  topics: [target.title],
  stageStatus: 'ready_for_qc',
  canReview: true,
  canManage: true,
  inspectorAssigned: true,
  isOwner: true,
  records: [],
  photos: [{ id: photo.mediaId, filename: photo.filename }],
  existingChecks: [
    { title: target.title, photoId: photo.mediaId, status: 'passed' },
  ],
});
const cancellation = (): ProjectStageQcCancellationReview => ({
  supported: true,
  projectId,
  stageId: target.stageId,
  index: target.index,
  key: submissionId,
  target,
  values: form(),
  attachment: null,
  status: 'review',
  canCancel: true,
  token: 'b'.repeat(64),
  reason: 'This original finding has never been dispatched.',
});
const attachment = () => ({
  key: other,
  name: 'Site 📷 original.png',
  photo: upload,
  bytes: upload.byteSize,
  complete: true,
});

describe('shared QC inspection retained native UI', () => {
  it('mounts blank explicit native controls without reading storage or invoking the website action during render', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectStageQcProvider,
        provider(),
        createElement(StageOnsiteQcReview, reviewProps()),
      ),
    );
    expect(html).toContain('Review saved QC finding');
    expect(html).toContain('aria-label="Site QC result"');
    expect(html).toContain('aria-label="Inspection remarks"');
    expect(html).toContain('aria-label="Inspection photograph"');
    expect(html).toContain(
      '<option value="" selected="">Choose an inspection result',
    );
    expect(html).not.toMatch(/type="checkbox"[^>]*checked=""/);
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
    expect(mock.attachment).not.toHaveBeenCalled();
  });

  it('keeps the website action reachable and a missing native capability visibly held', () => {
    mock.local = false;
    const website = renderToStaticMarkup(
      createElement(StageOnsiteQcReview, reviewProps()),
    );
    expect(website).toContain('name="decision"');
    expect(website).toContain('name="photo_id"');
    expect(website).not.toContain('Review saved QC finding');
    mock.local = true;
    const missing = renderToStaticMarkup(
      createElement(StageOnsiteQcReview, reviewProps()),
    );
    expect(missing).toContain('Sync and reopen this exact project');
    expect(missing).toMatch(/<select[^>]*disabled=""/);
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('preserves saved-review access when legacy editing grants or stage readiness disappear', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectStageQcProvider,
        {
          ...provider(),
          access: {
            schemaVersion: 1,
            complete: true,
            submit: false,
            upload: false,
          },
          sources: [],
          photos: [],
        },
        createElement(StageOnsiteQcReview, {
          ...reviewProps(),
          canReview: false,
          canManage: false,
          isOwner: false,
          stageStatus: 'completed',
        }),
      ),
    );
    expect(html).toContain('Review saved QC finding');
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('requires an explicit result, evidence and on-site confirmation without seeding the field-check photo', () => {
    const props = panel();
    props.state.form = newProjectStageQcForm();
    props.state.view = { ...nativeView(), values: null, canSubmit: false };
    const html = render(props);
    expect(html).toContain(
      '<option value="" selected="">Choose an inspection result',
    );
    expect(html).toContain(
      '<option value="" selected="">Select photo evidence',
    );
    expect(html).not.toMatch(/type="checkbox"[^>]*checked=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(props.controls.change).not.toHaveBeenCalled();
  });

  it('shows exact raw remarks and explicit onsite confirmation before queueing', () => {
    const props = panel();
    const html = render(props);
    expect(html).toContain('>  Exact original remarks  </textarea>');
    expect(html).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(html).toContain('Open current project photograph');
    expect(html).not.toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(props.controls.submit).not.toHaveBeenCalled();
  });

  it('keeps raw text editable while earlier writes settle and blocks queueing, photo replacement and review until all are acknowledged', () => {
    const props = panel();
    props.state.pendingWrites = 2;
    const html = render(props);
    expect(html).toContain('Saving inspection text on this phone');
    expect(html).not.toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/type="file"[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(html).toMatch(/disabled=""[^>]*>Review current QC source/);
  });

  it('keeps the latest visible raw finding after storage failure without presenting the previous save as ready', () => {
    const props = panel();
    props.state.form = {
      ...form(),
      notes: 'New observed defect, unsaved on this phone',
    };
    props.state.failed = true;
    props.state.message = 'Storage full';
    const html = render(props);
    expect(html).toContain('New observed defect, unsaved on this phone');
    expect(html).toContain('Storage full');
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(html).not.toMatch(/disabled=""[^>]*>Review current QC source/);
  });

  it('retains oversized notes for correction and counts Unicode characters consistently with canonical submission', () => {
    const props = panel();
    props.state.form = { ...form(), notes: 'x'.repeat(2001) };
    props.state.view!.values = props.state.form;
    props.state.view!.canSubmit = false;
    const html = render(props);
    expect(html).toContain('All raw remarks remain saved');
    expect(html).toContain('x'.repeat(2001));
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    props.state.form.notes = '📷'.repeat(1500);
    props.state.view!.canSubmit = true;
    expect(render(props)).not.toContain('All raw remarks remain saved');
  });

  it('holds changed field-check authority and keeps a stale photo snapshot distinct from a current project link', () => {
    const props = panel();
    props.state.changed = true;
    props.selection = {
      ...props.selection!,
      photos: [{ ...photo, generation: other, filename: 'New photograph.png' }],
    };
    props.state.view!.photos = [...props.selection.photos];
    const html = render(props);
    expect(html).toContain(
      'field check, inspection order, access or photographs changed',
    );
    expect(html).toMatch(/value="retained:[^"]+" selected=""/);
    expect(html).toContain(photo.filename);
    expect(html).toContain('New photograph.png');
    expect(html).toContain('Open current project photograph');
    expect(html).not.toContain('View original project evidence');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(props.controls.change).not.toHaveBeenCalled();
  });

  it('uses independent photo upload permission while allowing currently authorized existing evidence', () => {
    const props = panel();
    props.selection!.upload = false;
    props.state.view!.canUpload = false;
    const html = render(props);
    expect(html).toMatch(/type="file"[^>]*disabled=""/);
    expect(html).not.toMatch(
      /aria-label="Existing project photograph"[^>]*disabled=""/,
    );
    expect(html).not.toMatch(/disabled=""[^>]*>Queue saved QC finding/);
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps %s finding immutable and never labels it stage certification',
    (status) => {
      const props = panel();
      props.state.view =
        status === 'done'
          ? doneView()
          : {
              ...nativeView(),
              status,
              submissionId,
              canSave: false,
              canUpload: false,
              canSubmit: false,
            };
      const html = render(props);
      expect(html).toMatch(/<textarea[^>]*disabled=""/);
      expect(html).toMatch(/<select[^>]*disabled=""/);
      expect(html).not.toContain('Queue saved QC finding');
      expect(html).not.toContain('Archive unsent copy and inspect again');
      expect(html).toContain(
        'Other inspections and final stage certification remain independent.',
      );
      if (status === 'sending' || status === 'review')
        expect(html).toContain('Check original QC receipt');
      if (status === 'done') {
        expect(html).toContain('Original QC finding acknowledged');
        expect(html).toContain(
          'passed QC finding was recorded for this item only',
        );
      }
    },
  );

  it('shows an original failed receipt with its rework meaning and unchanged raw remarks', () => {
    const props = panel();
    const view = doneView();
    view.values!.decision = 'failed';
    view.receipt!.values.decision = 'failed';
    view.receipt!.reworkRequired = true;
    props.state.view = view;
    props.state.form.decision = 'failed';
    const html = render(props);
    expect(html).toContain(
      'failed QC finding was recorded; corrective work is required',
    );
    expect(html).toContain('  Exact original remarks  ');
    expect(html).not.toContain('Start another QC finding');
  });

  it('offers a blank new inspection only for an explicit advanced-source native restart grant', () => {
    const props = panel();
    const current = { ...target, version: target.version + 1 };
    props.state.view = {
      ...doneView(),
      currentTarget: current,
      canStartCurrent: true,
    };
    props.selection!.target = current;
    expect(render(props)).toContain('Start another QC finding');
    expect(props.controls.start).not.toHaveBeenCalled();
    props.state.pendingWrites = 1;
    expect(render(props)).not.toContain('Start another QC finding');
  });

  it('retains partial upload identity and disables both preview and queue until complete bytes are verified', () => {
    const props = panel();
    props.state.form.photo = upload;
    props.state.view!.values = props.state.form;
    props.state.view!.canSubmit = false;
    props.state.view!.attachment = {
      ...attachment(),
      bytes: 0,
      complete: false,
    };
    const html = render(props);
    expect(html).toContain('Site 📷 original.png');
    expect(html).toContain('Photograph partly saved: 0 of');
    expect(html).toContain(
      'Reselect the same photograph to resume its original copy.',
    );
    expect(html).toMatch(/disabled=""[^>]*>View retained inspection photo/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved QC finding/);
    expect(props.controls.preview).not.toHaveBeenCalled();
  });

  it('keeps deleted-source archives readable without supplying editable controls or reading bytes on render', () => {
    const props = panel();
    props.readOnly = true;
    props.selection = null;
    props.state.view = null;
    props.state.form = newProjectStageQcForm();
    props.state.historyLoaded = true;
    props.state.copies = [
      {
        id: 'c'.repeat(64),
        status: 'cancelled',
        target,
        values: { ...form(), photo: upload },
        attachment: attachment(),
      },
      {
        id: 'd'.repeat(64),
        status: 'draft',
        target,
        values: form(),
        attachment: null,
      },
    ];
    const html = render(props);
    expect(html).toContain('Cancelled before dispatch');
    expect(html).toContain('Site 📷 original.png');
    expect(html).toContain('Saved selection: ' + photo.filename);
    expect(html).toContain(
      '/dashboard/projects/' + projectId + '/site/media/' + photo.mediaId,
    );
    expect(html).toContain('Open current project photograph');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('Queue saved QC finding');
    expect(props.controls.preview).not.toHaveBeenCalled();
  });
});

describe('independent retained QC discovery and cancellation controls', () => {
  it('mounts saved and cancelled inventories without requiring a live source or eagerly reading private storage', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(ProjectStageQcSavedFindings),
        createElement(ProjectStageQcCancellationHistory),
        createElement(ProjectStageQcRetainedFinding, {
          projectId,
          stageId: target.stageId,
          index: target.index,
        }),
      ),
    );
    expect(html).toContain('Saved QC findings');
    expect(html).toContain('Cancelled QC findings');
    expect(html).toContain('Open saved QC finding');
    expect(html).toContain('Review earlier saved QC findings');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.saved).not.toHaveBeenCalled();
    expect(mock.cancelled).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
  });

  it('only identifies a queue entry during render and never infers cancellation from its display error', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageQcCancellationControl, {
        row: {
          key: submissionId,
          kind: 'site',
          state: 'review',
          label: 'Stale item',
          error: 'Never sent',
          input: { operation: 'stage_qc', projectId, target, values: form() },
        },
      }),
    );
    expect(html).toContain('Review QC cancellation');
    expect(html).not.toContain('Cancel unsent QC finding and keep copy');
    expect(mock.cancel).not.toHaveBeenCalled();
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'requires native proof rather than %s phase before showing cancellation',
    (status) => {
      const cancel = vi.fn();
      const html = renderToStaticMarkup(
        createElement(ProjectStageQcCancellationPanel, {
          review: { ...cancellation(), status, canCancel: false },
          busy: false,
          unconfirmed: false,
          cancel,
        }),
      );
      expect(html).toContain('  Exact original remarks  ');
      expect(html).not.toContain('Cancel unsent QC finding and keep copy');
      expect(cancel).not.toHaveBeenCalled();
    },
  );

  it('preserves the original upload on unconfirmed cancellation and exposes only an exact same-cancellation retry', () => {
    const cancel = vi.fn();
    const html = renderToStaticMarkup(
      createElement(ProjectStageQcCancellationPanel, {
        review: {
          ...cancellation(),
          values: { ...form(), photo: upload },
          attachment: attachment(),
        },
        busy: false,
        unconfirmed: true,
        cancel,
      }),
    );
    expect(html).toContain('Retry same cancellation');
    expect(html).toContain('Site 📷 original.png');
    expect(html).toContain('View retained inspection photo');
    expect(mock.attachment).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('distinguishes terminal local cancellation from server acknowledgment and retains evidence review', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageQcCancellationPanel, {
        review: {
          ...cancellation(),
          status: 'cancelled',
          canCancel: false,
          archive: 'c'.repeat(64),
          cancellation: other,
        },
        busy: false,
        unconfirmed: false,
        cancel: vi.fn(),
      }),
    );
    expect(html).toContain(
      'Cancelled before dispatch. The full original copy remains on this phone',
    );
    expect(html).not.toContain('already has a server acknowledgment');
    expect(html).toContain('Open current project photograph');
    expect(html).not.toContain('Retry same cancellation');
  });

  it('does not read a retained attachment until explicitly opened and keeps partial files held', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageQcPhotoReview, {
        identity: { projectId, stageId: target.stageId, index: target.index },
        attachment: { ...attachment(), bytes: 0, complete: false },
        archive: 'c'.repeat(64),
      }),
    );
    expect(html).toContain('partial original photograph remains saved');
    expect(html).toMatch(/disabled=""[^>]*>View retained inspection photo/);
    expect(mock.attachment).not.toHaveBeenCalled();
  });
});
