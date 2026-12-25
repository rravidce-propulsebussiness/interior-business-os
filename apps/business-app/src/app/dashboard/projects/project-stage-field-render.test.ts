import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { ProjectStageFieldProvider } from './project-stage-field-context';
import { ProjectStageFieldPanel } from './project-stage-field-panel';
import { ProjectStageFieldCancellationPanel } from './project-stage-field-cancellation-review';
import { WorkItemCard, type WorkItemView } from './project-work-item-card';
import { StageChecklistItem } from './project-stage-checklist-item';
import {
  projectStageFieldIndex,
  selectProjectStageField,
} from './project-stage-field-model';
import {
  form,
  nativeView,
  doneView,
  provider,
  projectId,
  target,
  photo,
  source,
  submissionId,
  upload,
  other,
} from './project-stage-field.test-fixtures';
const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  server: vi.fn(),
  site: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('../phone-site', () => ({ phoneSite: mock.site }));
vi.mock('./[id]/site/work-item-actions', () => ({
  updateWorkItem: mock.server,
}));
vi.mock('./[id]/site/stage-checklist-actions', () => ({
  saveProjectStageItem: mock.server,
}));
vi.mock('./project-material-request-sheet', () => ({
  MaterialRequestSheet: () => null,
}));
vi.mock('./project-item-schedule', () => ({ ProjectItemSchedule: () => null }));
vi.mock('./project-stage-field-session', async (original) => ({
  ...(await original<object>()),
  openProjectStageFieldSession: mock.open,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => {
  vi.clearAllMocks();
  mock.local = true;
});
const props = (): ComponentProps<typeof ProjectStageFieldPanel> => ({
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
  selection: selectProjectStageField(
    projectStageFieldIndex(provider()),
    projectId,
    target.stageId,
    target.kind,
    target.index,
  ),
  controls: {
    change: vi.fn(),
    importPhoto: vi.fn(),
    submit: vi.fn(),
    review: vi.fn(),
    start: vi.fn(),
    checkReceipt: vi.fn(),
    history: vi.fn(),
    preview: vi.fn(),
  },
});
const render = (p = props()) =>
  renderToStaticMarkup(createElement(ProjectStageFieldPanel, p));
const work: WorkItemView = {
  key: 'work:0',
  stageId: target.stageId,
  index: 0,
  title: target.title,
  stageLabel: target.stageTitle,
  status: 'in_progress',
  stageStatus: 'in_progress',
  blockers: [],
  optional: false,
  assigneeId: null,
  assigneeLabel: '',
  crew: 'Current crew',
  skipReason: '',
  measurements: [],
  prompts: [],
  planned: '',
  hasPhoto: false,
  openMaterials: 0,
};
const card = () =>
  createElement(WorkItemCard, {
    projectId,
    item: work,
    canWork: true,
    canOwn: true,
    canRequest: false,
    engineers: [],
    boq: [],
    tomorrow: '2026-12-24',
  });
describe('shared field work controls and exact retained state', () => {
  it('mounts the shared work card with explicit review and no native or hosted mutation on render', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectStageFieldProvider, provider(), card()),
    );
    expect(html).toContain('Review saved field command');
    expect(html).toContain('aria-label="Field action"');
    expect(html).toContain('aria-label="Work note"');
    expect(html).toContain('Choose a current field action');
    expect(html).not.toContain('name="action"');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
    expect(mock.site).not.toHaveBeenCalled();
  });
  it('keeps the website work buttons reachable without native state', () => {
    mock.local = false;
    const html = renderToStaticMarkup(card());
    expect(html).not.toContain('Review saved field command');
    expect(html).toContain('Pause');
    expect(html).toContain('Mark work complete');
    expect(mock.server).not.toHaveBeenCalled();
  });
  it.each(['work', 'check'] as const)(
    'mounts legacy %s checklist via its distinct retained identity',
    (kind) => {
      const item = createElement(StageChecklistItem, {
        projectId,
        stageId: target.stageId,
        kind,
        index: 0,
        title: target.title,
        status: 'pending',
        photos: [],
        canEdit: true,
      });
      const html = renderToStaticMarkup(
        createElement(
          ProjectStageFieldProvider,
          {
            ...provider(),
            sources: [
              {
                ...source(),
                kind: kind === 'work' ? 'activity' : 'check',
                status: 'pending',
                recordId: null,
                actorId: null,
                assigneeId: null,
                actions:
                  kind === 'work'
                    ? ['done', 'reopen']
                    : ['done', 'failed', 'reopen'],
              },
            ],
          },
          item,
        ),
      );
      expect(html).toContain('Review saved field command');
      expect(html).toContain('Field action');
      expect(mock.open).not.toHaveBeenCalled();
      expect(mock.server).not.toHaveBeenCalled();
    },
  );
  it('holds absent native capability visibly instead of falling through to a hosted writer', () => {
    const html = renderToStaticMarkup(card());
    expect(html).toContain('Sync and reopen this exact project');
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(mock.server).not.toHaveBeenCalled();
  });
  it('keeps the full raw invalid and irrelevant original fields visible', () => {
    const html = render();
    for (const raw of [
      'Original work note',
      'raw label',
      'invalid decimal',
      'unfinished unit',
      'unfinished engineer',
      'exact crew',
      'incomplete',
      'Original optional title',
    ])
      expect(html).toContain(raw);
    expect(html).toContain('Original item state: in_progress');
    expect(html).toContain('Retained command:');
    expect(html).not.toContain('Retained finding');
    expect(html).not.toContain('Field work, field work');
  });
  it.each(['busy', 'failed', 'changed'] as const)(
    'holds queue admission while %s',
    (flag) => {
      const p = props();
      p.state[flag] = true;
      const html = render(p);
      expect(html).toMatch(
        /<button[^>]*disabled=""[^>]*>Queue saved field command/,
      );
    },
  );
  it('holds queue admission until every pending raw write is acknowledged', () => {
    const p = props();
    p.state.pendingWrites = 1;
    const html = render(p);
    expect(html).toContain('Saving field text on this phone');
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>Queue saved field command/,
    );
  });
  it('does not replace permission from current sources with a stale native grant', () => {
    const p = props();
    p.selection = { ...p.selection!, actions: ['measure'] };
    const html = render(p);
    expect(html).toContain('Pause work · retained choice');
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>Queue saved field command/,
    );
  });
  it('keeps an acknowledged source absent and the exact receipt distinct from final certification', () => {
    const p = props();
    p.state.view = doneView();
    p.readOnly = true;
    const html = render(p);
    expect(html).toContain('Original field command acknowledged');
    expect(html).toContain('on_hold');
    expect(html).toContain('No current editable field source');
    expect(html).toContain('quality review and final stage certification');
    expect(html).not.toContain('Queue saved field command');
    expect(html).not.toContain('Start another field command');
  });
  it('requires explicit native restart permission even after an accepted original', () => {
    const p = props();
    p.state.view = {
      ...doneView(),
      currentTarget: target,
      canStartCurrent: false,
    };
    expect(render(p)).not.toContain('Start another field command');
    p.state.view.canStartCurrent = true;
    expect(render(p)).toContain('Start another field command');
  });
  it('labels a mutable existing-photo link as the current project photograph', () => {
    const p = props();
    p.state.form = { ...form(), photo: { kind: 'existing', ...photo } };
    p.state.view = { ...nativeView(), values: p.state.form };
    const html = render(p);
    expect(html).toContain('Open current project photograph');
    expect(html).not.toContain('View original evidence');
  });
  it('keeps partial unused evidence and disables preview without pretending it was sent', () => {
    const p = props();
    p.state.form = { ...form(), photo: upload };
    p.state.view = {
      ...nativeView(),
      values: p.state.form,
      attachment: {
        key: other,
        name: 'Original 📷 field.png',
        photo: upload,
        bytes: 0,
        complete: false,
      },
    };
    const html = render(p);
    expect(html).toContain('Original 📷 field.png');
    expect(html).toContain('Photograph partly saved: 0');
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>View retained field photo/,
    );
  });
  it.each([false, true])(
    'shows cancellation only under exact native canCancel=%s',
    (canCancel) => {
      const html = renderToStaticMarkup(
        createElement(ProjectStageFieldCancellationPanel, {
          review: {
            supported: true,
            projectId,
            stageId: target.stageId,
            kind: target.kind,
            index: target.index,
            key: submissionId,
            target,
            values: form(),
            attachment: null,
            status: 'review',
            token: 'a'.repeat(64),
            canCancel,
            reason: '',
          },
          busy: false,
          unconfirmed: false,
          cancel: vi.fn(),
        }),
      );
      expect(html.includes('Cancel unsent field command and keep copy')).toBe(
        canCancel,
      );
      expect(html).toContain('invalid decimal');
    },
  );
});
