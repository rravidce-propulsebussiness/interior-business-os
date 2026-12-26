import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProjectStageLifecyclePanel,
  ProjectStageLifecycleProvider,
  ProjectStageLifecycleReview,
} from './project-stage-lifecycle-context';
import { StageButton } from './project-flow-controls';
import {
  projectStageLifecycleIndex,
  selectProjectStageLifecycle,
} from './project-stage-lifecycle-model';
import type { ProjectStageLifecycleSource } from './project-stage-lifecycle-types';

const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  server: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-stage-lifecycle-session', () => ({
  openProjectStageLifecycleSession: mock.open,
}));
vi.mock('./[id]/site/stage-execution-actions', () => ({
  saveConstructionStageExecution: mock.server,
}));
vi.mock('./[id]/site/work-item-actions', () => ({
  recordDesignClientDecision: mock.server,
  setAdvanceBeforeDesign: mock.server,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const projectId = '33333333-3333-4333-8333-333333333333';
const organizationId = '22222222-2222-4222-8222-222222222222';
const stageId = '44444444-4444-4444-8444-444444444444';
const source = (): ProjectStageLifecycleSource => ({
  stageId,
  title: 'Foundation',
  context: '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32),
  version: 8,
  status: 'in_progress',
  actions: ['pause', 'submit_for_qc'],
  blockers: [],
});
const provider = () => ({
  projectId,
  organizationId,
  access: { schemaVersion: 1 as const, complete: true, submit: true },
  sources: [source()],
});
const panelProps = (): ComponentProps<typeof ProjectStageLifecyclePanel> => {
  const selection = selectProjectStageLifecycle(
    projectStageLifecycleIndex(provider()),
    projectId,
    stageId,
  )!;
  return {
    selection,
    entry: {
      selection,
      session: null,
      form: { action: 'pause' },
      busy: false,
      failed: false,
      message: '',
      copies: [],
      historyLoaded: false,
      next: null,
      view: {
        supported: true,
        projectId,
        token: 'token',
        target: selection.target,
        currentTarget: selection.target,
        values: { action: 'pause' },
        currentValues: { action: '' },
        status: 'draft',
        conflict: false,
        message: '',
        actions: ['pause', 'submit_for_qc'],
        canStartCurrent: false,
        canStartFresh: false,
      },
    },
    controls: {
      choose: vi.fn(),
      submit: vi.fn(),
      review: vi.fn(),
      restart: vi.fn(),
      history: vi.fn(),
      checkReceipt: vi.fn(),
      close: vi.fn(),
    },
  };
};
const render = (props = panelProps()) =>
  renderToStaticMarkup(createElement(ProjectStageLifecyclePanel, props));

beforeEach(() => {
  mock.local = true;
});

describe('Retained stage lifecycle controls', () => {
  it('keeps read and raw storage inert until an explicit click', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectStageLifecycleProvider,
        provider(),
        createElement(StageButton, {
          key: 'action',
          projectId,
          stageId,
          action: 'pause',
          label: 'Pause stage',
        }),
        createElement(ProjectStageLifecycleReview, {
          key: 'review',
          projectId,
          stageId,
        }),
      ),
    );
    expect(html).toContain('Pause stage');
    expect(html).toContain('Review saved stage command');
    expect(html).not.toContain('disabled');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('shows missing and revoked phone grants visibly without exposing a callable server fallback', () => {
    const missing = renderToStaticMarkup(
      createElement(StageButton, {
        projectId,
        stageId,
        action: 'pause',
        label: 'Pause stage',
      }),
    );
    expect(missing).toContain('disabled');
    expect(missing).toContain('Sync and reopen this project');
    const props = provider();
    props.access.submit = false;
    const revoked = renderToStaticMarkup(
      createElement(
        ProjectStageLifecycleProvider,
        props,
        createElement(StageButton, {
          projectId,
          stageId,
          action: 'pause',
          label: 'Pause stage',
        }),
      ),
    );
    expect(revoked).toContain('disabled');
    expect(revoked).toContain(
      'Current stage access does not allow this action',
    );
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('preserves the current website button without requiring a native capability', () => {
    mock.local = false;
    const html = renderToStaticMarkup(
      createElement(StageButton, {
        projectId,
        stageId,
        action: 'pause',
        label: 'Pause stage',
      }),
    );
    expect(html).toContain('Pause stage');
    expect(html).not.toContain('disabled');
    expect(html).not.toContain('Sync and reopen');
    expect(mock.open).not.toHaveBeenCalled();
  });

  it('shows an explicit queue control only for the acknowledged current raw selection', () => {
    const props = panelProps();
    const html = render(props);
    expect(html).toContain('Unsent draft');
    expect(html).toContain('Queue saved stage command');
    expect(html).toContain('aria-label="Stage action"');
    expect(html).toContain('value="pause" selected');
    expect(html).not.toContain('value="resume"');
    expect(html).not.toContain('Check original server receipt');
    expect(props.controls.submit).not.toHaveBeenCalled();
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'renders a %s command as immutable, including misleading restart flags',
    (status) => {
      const props = panelProps();
      Object.assign(props.entry.view!, {
        status,
        canStartFresh: true,
        canStartCurrent: status !== 'done',
      });
      const html = render(props);
      expect(html).toMatch(/<select[^>]*disabled=""/);
      expect(html).not.toContain('Queue saved stage command');
      expect(html).not.toContain('Archive unsent copy and start fresh');
      expect(html).not.toContain('Start another stage command');
      if (status === 'sending' || status === 'review')
        expect(html).toContain('Check original server receipt');
      else expect(html).not.toContain('Check original server receipt');
    },
  );

  it('holds changed scope and preserves the original raw selection for review', () => {
    const props = panelProps();
    props.selection = {
      ...props.selection,
      scope: 'new-grant',
      actions: ['resume'],
      target: {
        ...props.selection.target,
        context: props.selection.target.context.replace(/a/g, 'b'),
        status: 'on_hold',
      },
    };
    const html = render(props);
    expect(html).toContain('The stage or its access changed');
    expect(html).toContain('Pause stage · retained copy');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved stage command/);
    expect(html).toContain('Review current saved command');
  });

  it('offers blank restart only after an explicit acknowledged-copy review', () => {
    const props = panelProps();
    props.entry.view!.status = 'done';
    props.entry.view!.canStartCurrent = true;
    const html = render(props);
    expect(html).toContain('Server acknowledged');
    expect(html).toContain('Start another stage command');
    expect(html).not.toContain('Queue saved stage command');
    expect(props.controls.restart).not.toHaveBeenCalled();
  });

  it('keeps controls disabled while a save awaits its exact acknowledgment', () => {
    const props = panelProps();
    props.entry.busy = true;
    const html = render(props);
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved stage command/);
    expect(props.controls.choose).not.toHaveBeenCalled();
    expect(props.controls.submit).not.toHaveBeenCalled();
  });

  it('labels a retained cancellation independently of server acknowledgment', () => {
    const props = panelProps();
    props.entry.historyLoaded = true;
    props.entry.copies = [
      {
        id: 'cancelled-copy',
        target: props.selection.target,
        status: 'cancelled',
        values: { action: 'pause' },
      },
    ];
    const html = render(props);
    expect(html).toContain('Cancelled before dispatch');
    expect(html).not.toContain('Server acknowledged');
    expect(props.controls.restart).not.toHaveBeenCalled();
  });

  it('keeps earlier actions and states inspectable without submission controls', () => {
    const props = panelProps();
    props.entry.historyLoaded = true;
    props.entry.copies = [
      {
        id: 'old',
        target: {
          ...props.selection.target,
          title: 'Earlier foundation',
          version: 6,
        },
        status: 'draft',
        values: { action: 'submit_for_qc' },
      },
    ];
    const html = render(props);
    expect(html).toContain('Earlier foundation');
    expect(html).toContain('Unsent saved copy');
    expect(html).toContain('Version 6');
    expect(html).toContain('Submit stage for QC');
    expect(props.controls.submit).not.toHaveBeenCalled();
  });
});
