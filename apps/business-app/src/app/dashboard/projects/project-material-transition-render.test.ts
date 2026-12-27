import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { ProjectMaterialTransitionProvider } from './project-material-transition-context';
import { ProjectMaterialTransitionPanel } from './project-material-transition-editor';
import { ProjectMaterialTransitionEntry } from './project-material-transition-entry';
import { ProjectMaterialTransitionCancellationPanel } from './project-material-transition-cancellation-review';
import { ProjectMaterialTransitionFields } from './project-material-transition-fields';
import {
  ProjectMaterialTransitionSavedCommands,
  ProjectMaterialTransitionRetainedCommand,
} from './project-material-transition-saved';
import {
  projectMaterialTransitionIndex,
  selectProjectMaterialTransition,
} from './project-material-transition-model';
import { newProjectMaterialTransitionForm } from './project-material-transition-schema';
import {
  provider,
  nativeView,
  doneView,
  form,
  projectId,
  materialId,
  target,
  submissionId,
} from './project-material-transition.test-fixtures';
const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  saved: vi.fn(),
  history: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-material-transition-session', async (original) => ({
  ...(await original<object>()),
  openProjectMaterialTransitionSession: mock.open,
  openProjectMaterialTransitionSaved: mock.saved,
  readProjectMaterialTransitionHistory: mock.history,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mock.local = true;
});
const panel = (): ComponentProps<typeof ProjectMaterialTransitionPanel> => ({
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
  selection: selectProjectMaterialTransition(
    projectMaterialTransitionIndex(provider()),
    projectId,
    materialId,
  ),
  controls: {
    change: vi.fn(),
    submit: vi.fn(),
    review: vi.fn(),
    start: vi.fn(),
    history: vi.fn(),
    checkReceipt: vi.fn(),
  },
});
const render = (p = panel()) =>
  renderToStaticMarkup(createElement(ProjectMaterialTransitionPanel, p));
describe('shared material command controls and retained review', () => {
  it('mounts exactly the dedicated retained entry without making storage calls on render', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectMaterialTransitionProvider,
        { ...provider() },
        createElement(ProjectMaterialTransitionEntry, {
          projectId,
          materialId,
        }),
      ),
    );
    expect(html).toContain('Review saved material command');
    expect(mock.open).not.toHaveBeenCalled();
    mock.local = false;
    expect(
      renderToStaticMarkup(
        createElement(ProjectMaterialTransitionEntry, {
          projectId,
          materialId,
        }),
      ),
    ).toBe('');
  });
  it('keeps original reference amount date and delivery-window labels accessible', () => {
    const html = render();
    for (const label of [
      'Material action',
      'Outside supplier / order reference',
      'Order amount (₹)',
      'Expected delivery date',
      'Delivery time window',
    ])
      expect(html).toContain('aria-label="' + label + '"');
    expect(html).toContain('value=" 00123.40 "');
    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="number"');
  });
  it.each(['pendingWrites', 'busy', 'failed', 'changed'])(
    'does not queue before %s clears',
    (field) => {
      const p = panel();
      Object.assign(p.state, { [field]: field === 'pendingWrites' ? 1 : true });
      expect(render(p)).toMatch(
        /disabled=""[^>]*>Queue saved material command/,
      );
    },
  );
  it('does not infer any fresh action from material status or blank defaults', () => {
    const p = panel();
    p.state.form = newProjectMaterialTransitionForm(target);
    p.state.view = { ...nativeView(), values: null, canSubmit: false };
    expect(render(p)).toContain('Choose a current action');
    expect(render(p)).toMatch(/disabled=""[^>]*>Queue saved material command/);
  });
  it('invalid numeric text remains visible and queue stays disabled', () => {
    const p = panel();
    p.state.form = { ...form(), order_amount: '1e+' };
    p.state.view = { ...nativeView(), values: p.state.form, canSubmit: false };
    expect(render(p)).toContain('value="1e+"');
    expect(render(p)).toMatch(/disabled=""[^>]*>Queue saved material command/);
  });
  it('shows immutable original receipt separately from supplier acceptance and payment', () => {
    const p = panel();
    p.state.view = doneView();
    const html = render(p);
    expect(html).toContain('Original material action acknowledged: ordered');
    expect(html).toContain(
      'Supplier acceptance and cash settlement remain separate',
    );
    expect(html).not.toContain('Queue saved material command');
  });
  it('exposes all seven original values in read-only history including irrelevant raw fields', () => {
    const values = {
      ...form(),
      decision_note: '  Original reason  ',
      received_quantity: 'unfinished.',
    };
    const html = renderToStaticMarkup(
      createElement(ProjectMaterialTransitionFields, {
        values,
        readOnly: true,
      }),
    );
    expect(html).toContain('  Original reason  ');
    expect(html).toContain('unfinished.');
    expect(html).toContain(' 00123.40 ');
    expect(html).not.toContain('<input');
  });
  it('cancel button requires native proof and a saved history list never writes on render', () => {
    const base = {
      supported: true as const,
      projectId,
      materialId,
      key: submissionId,
      target,
      values: form(),
      status: 'review' as const,
      token: 'a'.repeat(64),
      canCancel: false,
      reason: 'Delivery may have started',
    };
    const html = renderToStaticMarkup(
      createElement(ProjectMaterialTransitionCancellationPanel, {
        review: base,
        busy: false,
        unconfirmed: false,
        cancel: vi.fn(),
      }),
    );
    expect(html).toContain('Delivery may have started');
    expect(html).not.toContain('Cancel unsent material command');
    renderToStaticMarkup(createElement(ProjectMaterialTransitionSavedCommands));
    renderToStaticMarkup(
      createElement(ProjectMaterialTransitionRetainedCommand, {
        projectId,
        materialId,
      }),
    );
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.saved).not.toHaveBeenCalled();
  });
});
