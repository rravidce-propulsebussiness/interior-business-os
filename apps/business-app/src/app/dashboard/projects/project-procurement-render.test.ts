import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { ProjectProcurementProvider } from './project-procurement-context';
import { ProjectProcurementEntry } from './project-procurement-entry';
import { ProjectProcurementPanel } from './project-procurement-editor';
import { ProjectProcurementFields } from './project-procurement-fields';
import {
  ProjectProcurementSavedCommands,
  ProjectProcurementRetainedRow,
} from './project-procurement-saved';
import { ProjectProcurementCancellationPanel } from './project-procurement-cancellation-review';
import {
  projectProcurementIndex,
  selectProjectProcurement,
} from './project-procurement-model';
import {
  identity,
  nativeView,
  doneView,
  provider,
  input,
  cashInput,
  submissionId,
  projectId,
} from './project-procurement.test-fixtures';
const mock = vi.hoisted(() => ({ local: true, open: vi.fn(), saved: vi.fn() }));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-procurement-session', async (original) => ({
  ...(await original<object>()),
  openProjectProcurementSession: mock.open,
  openProjectProcurementSaved: mock.saved,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mock.local = true;
});
function panel(): ComponentProps<typeof ProjectProcurementPanel> {
  const id = identity('material_homeowner_cash'),
    view = nativeView(id.operation);
  return {
    identity: id,
    state: {
      view,
      form: view.values!,
      busy: false,
      pendingWrites: 0,
      failed: false,
      changed: false,
      message: '',
      copies: [],
      historyLoaded: false,
      next: null,
    },
    selection: selectProjectProcurement(
      projectProcurementIndex(provider()),
      id,
    ),
    controls: {
      change: vi.fn(),
      submit: vi.fn(),
      review: vi.fn(),
      start: vi.fn(),
      checkReceipt: vi.fn(),
      history: vi.fn(),
    },
  };
}
const render = (props = panel()) =>
  renderToStaticMarkup(createElement(ProjectProcurementPanel, props));
describe('shared retained procurement rendering', () => {
  it.each(['material_order_permission', 'material_homeowner_cash'] as const)(
    'routes %s to a dedicated phone entry without reading or writing on mount',
    (operation) => {
      const html = renderToStaticMarkup(
        createElement(
          ProjectProcurementProvider,
          provider(),
          createElement(ProjectProcurementEntry, identity(operation)),
        ),
      );
      expect(html).toContain('Review saved procurement command');
      expect(mock.open).not.toHaveBeenCalled();
      mock.local = false;
      expect(
        renderToStaticMarkup(
          createElement(ProjectProcurementEntry, identity(operation)),
        ),
      ).toBe('');
    },
  );
  it('retains unfinished amount and date with accessible text controls', () => {
    const p = panel();
    p.state.form = { ...cashInput.values, amount: '1e', paid_date: '2026-12-' };
    p.state.view = { ...p.state.view!, values: p.state.form, canSubmit: false };
    const html = render(p);
    expect(html).toContain('value="1e"');
    expect(html).toContain('value="2026-12-"');
    expect(html).toContain('aria-label="Amount paid (₹)"');
    expect(html).not.toContain('type="number"');
    expect(html).not.toContain('type="date"');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved procurement command/);
  });
  it.each(['busy', 'pendingWrites', 'failed', 'changed'] as const)(
    'holds queue while %s is unresolved',
    (key) => {
      const p = panel();
      Object.assign(p.state, { [key]: key === 'pendingWrites' ? 1 : true });
      expect(render(p)).toMatch(
        /disabled=""[^>]*>Queue saved procurement command/,
      );
    },
  );
  it('does not substitute a departed saved team member with a current employee', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectProcurementFields, {
        operation: 'material_order_permission',
        values: input.values,
        members: [],
        disabled: true,
      }),
    );
    expect(html).toContain(input.values.user_id);
    expect(html).toContain('Saved member is unavailable');
    expect(html).toContain('value="false" selected=""');
  });
  it('shows original cash acknowledgement as a direct payment record independently from current source', () => {
    const p = panel();
    p.state.view = {
      ...doneView('material_homeowner_cash'),
      currentTarget: null,
      canStartCurrent: false,
    };
    const html = render(p);
    expect(html).toContain('Original direct cash record acknowledged: ₹123.40');
    expect(html).toContain('does not create a company ledger payment');
    expect(html).not.toContain('Queue saved procurement command');
    expect(html).not.toContain('<input');
  });
  it('shows complete raw legacy preparation read-only instead of generic submission controls', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectProcurementRetainedRow, {
        row: {
          key: submissionId,
          kind: 'site',
          label: 'Old cash',
          state: 'draft',
          input: {
            operation: 'cash',
            projectId,
            values: { ...cashInput.values, amount: '1e' },
          },
        },
      }),
    );
    expect(html).toContain('Earlier procurement preparation');
    expect(html).toContain('1e');
    expect(html).toContain('  Original supplier  ');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('Queue');
    renderToStaticMarkup(createElement(ProjectProcurementSavedCommands));
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.saved).not.toHaveBeenCalled();
  });
  it('only offers cancellation with native never-dispatched proof and keeps raw values visible', () => {
    const view = nativeView('material_homeowner_cash'),
      props: ComponentProps<typeof ProjectProcurementCancellationPanel> = {
        review: {
          supported: true,
          ...identity(view.operation),
          key: submissionId,
          target: view.target,
          values: view.values!,
          status: 'review',
          token: 'a'.repeat(64),
          canCancel: false,
          reason: 'May already have been sent',
        },
        busy: false,
        unconfirmed: false,
        cancel: vi.fn(),
      };
    const html = renderToStaticMarkup(
      createElement(ProjectProcurementCancellationPanel, props),
    );
    expect(html).toContain(' 00123.40 ');
    expect(html).not.toContain('Cancel unsent');
    props.review.canCancel = true;
    props.unconfirmed = true;
    expect(
      renderToStaticMarkup(
        createElement(ProjectProcurementCancellationPanel, props),
      ),
    ).toContain('Retry same cancellation');
    expect(props.cancel).not.toHaveBeenCalled();
  });
});
