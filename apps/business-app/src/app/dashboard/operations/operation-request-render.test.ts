import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationForm } from './command-form';
import { OperationRequestFields } from './operation-request-fields';
import {
  OperationRequestWorkspace,
  OperationRequestTransitions,
} from './operation-request-workspace';
import {
  OperationRequestSavedCommands,
  LegacyOperationRequestRetainedRow,
} from './operation-request-saved';
import { WorkReview } from '../phone-sync';
import { OperationRequestProjectChooser } from './operation-request-project-chooser';
import {
  requestWorkspace,
  requestNativeView,
  requestCompleteValues,
  requestLegacyProtectedView,
} from './operation-request-ui.test-fixtures';
import { ProtectedOriginalPanel } from '../protected-original-reader';
import {
  requestId,
  requestProject,
  requestSubmission,
} from './operation-request.test-fixtures';
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  list: vi.fn(),
  submit: vi.fn(),
  lookup: vi.fn(),
  inspectionSubmit: vi.fn(),
  inspectionLookup: vi.fn(),
  phone: true,
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mocks.phone }));
vi.mock('./operation-request-session', async (original) => ({
  ...(await original<object>()),
  openOperationRequestSession: mocks.open,
  openOperationRequestSaved: mocks.list,
}));
vi.mock('./operation-request-actions', () => ({
  submitOperationRequest: mocks.submit,
  lookupOperationRequest: mocks.lookup,
}));
vi.mock('./operation-handover-actions', () => ({
  submitOperationHandover: vi.fn(),
  lookupOperationHandover: vi.fn(),
}));
vi.mock('./operation-plan-actions', () => ({
  submitOperationPlan: vi.fn(),
  lookupOperationPlan: vi.fn(),
}));
vi.mock('./operation-structure-actions', () => ({
  submitOperationStructure: vi.fn(),
  lookupOperationStructure: vi.fn(),
}));
const stockBoundary = vi.hoisted(() => ({
  submit: vi.fn(() => {
    throw Error('Unrelated render invoked stock submission');
  }),
  lookup: vi.fn(() => {
    throw Error('Unrelated render invoked stock lookup');
  }),
}));
vi.mock('./operation-stock-actions', () => ({
  submitOperationStock: stockBoundary.submit,
  lookupOperationStock: stockBoundary.lookup,
}));
const snagBoundary = vi.hoisted(() => ({
  submit: vi.fn(() => {
    throw Error('Unrelated render invoked snag submission');
  }),
  lookup: vi.fn(() => {
    throw Error('Unrelated render invoked snag lookup');
  }),
}));
vi.mock('./operation-snag-actions', () => ({
  submitOperationSnag: snagBoundary.submit,
  lookupOperationSnag: snagBoundary.lookup,
}));
vi.mock('./operation-work-order-actions', () => ({
  submitOperationWorkOrder: () => {
    throw Error('Unrelated render invoked work-order submission');
  },
  lookupOperationWorkOrder: () => {
    throw Error('Unrelated render invoked work-order lookup');
  },
}));
vi.mock('./operation-admin-actions', () => ({
  loadOperationAdmin: () => {
    throw Error('Unrelated render invoked administration load');
  },
  submitOperationAdmin: () => {
    throw Error('Unrelated render invoked administration submission');
  },
  lookupOperationAdmin: () => {
    throw Error('Unrelated render invoked administration lookup');
  },
}));
vi.mock('./operation-inspection-actions', () => ({
  submitOperationInspection: mocks.inspectionSubmit,
  lookupOperationInspection: mocks.inspectionLookup,
}));
vi.mock('./actions', () => ({
  operationCommand: vi.fn(),
  operationChoices: vi.fn(),
  saveSiteNote: vi.fn(),
  saveTaskProgress: vi.fn(),
  saveMilestoneProgress: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
afterEach(() => {
  expect(mocks.inspectionSubmit).not.toHaveBeenCalled();
  expect(mocks.inspectionLookup).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.phone = true;
});
describe('shared material request presentation', () => {
  it('navigates from a read-only current project directory without inheriting request write authority', () => {
    const html = renderToStaticMarkup(
      createElement(OperationRequestProjectChooser, {
        projects: [{ id: requestProject, label: 'Current project' }],
        local: true,
      }),
    );
    expect(html).toContain(
      '/dashboard/operations/command/request_create?project=' + requestProject,
    );
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Queue saved request');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(
      renderToStaticMarkup(
        createElement(OperationRequestProjectChooser, {
          projects: [{ id: 'https://foreign.example', label: 'Invalid' }],
          local: true,
        }),
      ),
    ).not.toContain('href=');
  });
  it('labels protected legacy evidence separately and exposes inspection without receipt or restore controls', () => {
    const html = renderToStaticMarkup(
      createElement(ProtectedOriginalPanel, {
        view: requestLegacyProtectedView(),
        copies: [],
        historyLoaded: false,
        next: null,
        busy: false,
        read: vi.fn(),
        history: vi.fn(),
        checkReceipt: vi.fn(),
      }),
    );
    expect(html).toContain('  Original legacy request input  ');
    expect(html).toContain('Stored legacy evidence');
    expect(html).not.toContain('Original acknowledgement');
    expect(html).not.toContain('Check original receipt');
    expect(html).not.toContain('Restore');
    expect(html).not.toContain('Requeue');
    expect(html).not.toContain('<input');
  });
  it('routes generic request creation to the dedicated source without generic phone preparation', () => {
    const html = renderToStaticMarkup(
      createElement(OperationForm, {
        action: 'request_create',
        initial: { project_id: requestProject },
        project: requestProject,
        phoneCreation: true,
        requestWorkspace: requestWorkspace(),
      }),
    );
    expect(html).toContain('Prepare another material request');
    expect(html).toContain('Find saved request preparations');
    expect(html).not.toContain('Saved on phone. Native Sync');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(
      renderToStaticMarkup(
        createElement(OperationForm, {
          action: 'request_create',
          phoneCreation: true,
        }),
      ),
    ).toContain('Open the complete current project request source');
  });
  it('keeps incomplete quantities and whitespace in accessible text fields', () => {
    const values = {
      source_location_id: 'unfinished choice',
      destination_location_id: '',
      reason: '  Original raw reason  ',
      items: [
        { variant_id: 'unfinished material', unit: ' sh', quantity: '1e' },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(OperationRequestFields, {
        operation: 'request_create',
        values,
        source: requestWorkspace().creation,
        choices: requestWorkspace().choices,
        disabled: false,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('value="1e"');
    expect(html).toContain('  Original raw reason  ');
    expect(html).toContain('Saved choice: unfinished choice');
    expect(html).toContain('aria-label="Quantity 1"');
    expect(html).not.toContain('type="number"');
  });
  it('shows every original approval total without add/remove/reorder controls', () => {
    const v = requestNativeView(
      'request_approve',
      requestCompleteValues('request_approve'),
    );
    const html = renderToStaticMarkup(
      createElement(OperationRequestFields, {
        operation: v.operation,
        values: v.values!,
        source: v.source,
        choices: v.choices,
        disabled: false,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('total approved quantity');
    expect(html).toContain('7.000000');
    expect(html).toContain('value="3.000000"');
    expect(html).not.toContain('Add request line');
    expect(html).not.toContain('Remove request line');
  });
  it('renders only canonically available request transitions and keeps source read-only', () => {
    const p = requestWorkspace();
    p.sources[0]!.actions = ['request_approve'];
    const html = renderToStaticMarkup(
      createElement(OperationRequestTransitions, {
        requestWorkspace: p,
        requestId,
      }),
    );
    expect(html).toContain('/command/request_approve?project=');
    expect(html).not.toContain('/command/request_submit?project=');
    expect(html).toContain('Original request');
    expect(html).toContain('7.000000');
    p.access.submit = false;
    p.creation!.actions = [];
    p.sources[0]!.actions = [];
    expect(
      renderToStaticMarkup(
        createElement(OperationRequestTransitions, {
          requestWorkspace: p,
          requestId,
        }),
      ),
    ).toContain('read-only with its current status');
  });
  it.each(['pending', 'sending', 'done'] as const)(
    'preserves legacy %s original without generic submission, discard or invented receipt',
    (state) => {
      const row = {
        key: requestSubmission,
        kind: 'record' as const,
        state,
        label: 'Legacy request',
        input: {
          section: 'operation_create',
          projectId: requestProject,
          values: {
            action: 'request_create',
            input: {
              reason: '  Original legacy reason  ',
              items: [{ quantity: '1e' }],
            },
          },
        },
      };
      vi.stubGlobal('window', { businessBundledWorkspace: true });
      const html =
        renderToStaticMarkup(
          createElement(LegacyOperationRequestRetainedRow, { row }),
        ) + renderToStaticMarkup(createElement(WorkReview, { row }));
      expect(html).toContain('  Original legacy reason  ');
      expect(html).toContain('1e');
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Discard phone copy');
      expect(html).not.toContain('Original acknowledgement');
    },
  );
  it('keeps discovery and receipt calls user initiated in both transports', () => {
    renderToStaticMarkup(createElement(OperationRequestSavedCommands));
    renderToStaticMarkup(
      createElement(OperationRequestWorkspace, {
        ...requestWorkspace(),
        action: 'request_approve',
        requestId,
      }),
    );
    mocks.phone = false;
    const web = renderToStaticMarkup(
      createElement(OperationRequestWorkspace, {
        ...requestWorkspace(),
        action: 'request_approve',
        requestId,
      }),
    );
    expect(web).toContain('Approve requested quantities');
    for (const fn of [mocks.open, mocks.list, mocks.submit, mocks.lookup])
      expect(fn).not.toHaveBeenCalled();
  });
});
