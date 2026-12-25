import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './project-marketplace-request-session';
import type * as Cancellations from './project-marketplace-request-cancellation';
import type { ProjectMarketplaceCancellationReview } from './project-marketplace-request-cancellation';
import { ProjectMarketplaceRequestProvider } from './project-marketplace-request-context';
import { ProjectMarketplaceRequestPanel } from './project-marketplace-request-editor';
import { MaterialMarketplaceOrder } from './project-material-marketplace-order';
import {
  ProjectMarketplaceCancellationControl,
  ProjectMarketplaceCancellationHistory,
  ProjectMarketplaceCancellationPanel,
} from './project-marketplace-request-cancellation-review';
import {
  ProjectMarketplaceRetainedRequest,
  ProjectMarketplaceSavedRequests,
} from './project-marketplace-request-saved';
import {
  projectMarketplaceRequestIndex,
  selectProjectMarketplaceRequest,
} from './project-marketplace-request-model';
import {
  doneView,
  nativeView,
  offer,
  offerB,
  other,
  projectId,
  provider,
  submissionId,
  target,
} from './project-marketplace-request.test-fixtures';

const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  history: vi.fn(),
  saved: vi.fn(),
  cancel: vi.fn(),
  cancelled: vi.fn(),
  server: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-marketplace-request-session', async (original) => ({
  ...(await original<typeof Sessions>()),
  openProjectMarketplaceRequestSession: mock.open,
  readProjectMarketplaceRequestHistory: mock.history,
  openProjectMarketplaceRequestSaved: mock.saved,
}));
vi.mock('./project-marketplace-request-cancellation', async (original) => ({
  ...(await original<typeof Cancellations>()),
  openProjectMarketplaceCancellation: mock.cancel,
  openProjectMarketplaceCancellationHistory: mock.cancelled,
}));
vi.mock('./[id]/site/stage-checklist-actions', () => ({
  requestMaterialFromMarketplace: mock.server,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => {
  mock.local = true;
  vi.clearAllMocks();
});

const panel = (): ComponentProps<typeof ProjectMarketplaceRequestPanel> => ({
  state: {
    view: nativeView(),
    form: { offer },
    busy: false,
    failed: false,
    changed: false,
    message: '',
    copies: [],
    historyLoaded: false,
    next: null,
  },
  selection: selectProjectMarketplaceRequest(
    projectMarketplaceRequestIndex(provider()),
    projectId,
    target.materialId,
  ),
  controls: {
    choose: vi.fn(),
    submit: vi.fn(),
    review: vi.fn(),
    start: vi.fn(),
    history: vi.fn(),
    checkReceipt: vi.fn(),
  },
});
const render = (props = panel()) =>
  renderToStaticMarkup(createElement(ProjectMarketplaceRequestPanel, props));
const order = () => ({
  projectId,
  material: {
    id: target.materialId,
    item: target.item,
    quantity: Number(target.quantity),
    unit: target.unit,
    status: 'approved',
    source: '',
    vendorReference: '',
    marketplaceStatus: '',
  },
  offers: [
    {
      id: offer.productId,
      name: offer.name,
      sku: offer.sku,
      unit: offer.unit,
      price: Number(offer.price),
      minQuantity: Number(offer.minQuantity),
      currency: offer.currency,
      seller: offer.sellerName,
    },
  ],
});
const cancellation = (): ProjectMarketplaceCancellationReview => ({
  supported: true,
  projectId,
  materialId: target.materialId,
  key: submissionId,
  target,
  values: { offer },
  status: 'review',
  canCancel: true,
  token: 'b'.repeat(64),
  reason: 'The original request has never been dispatched.',
});

describe('shared supplier form retained native UI', () => {
  it('mounts the native review without reading, writing, submitting or calling a server action during render', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectMarketplaceRequestProvider,
        provider(),
        createElement(MaterialMarketplaceOrder, order()),
      ),
    );
    expect(html).toContain('Review saved supplier request');
    expect(html).toContain('aria-label="Supplier product"');
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).not.toContain('Send order request to seller');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('preserves the website supplier form while missing phone grants remain visibly blocked', () => {
    mock.local = false;
    const html = renderToStaticMarkup(
      createElement(MaterialMarketplaceOrder, order()),
    );
    expect(html).toContain('Send order request to seller');
    expect(html).toContain('name="productId"');
    expect(html).not.toContain('Review saved supplier request');
    mock.local = true;
    const missing = renderToStaticMarkup(
      createElement(MaterialMarketplaceOrder, order()),
    );
    expect(missing).toContain('Sync and reopen this exact project');
    expect(missing).toMatch(/<select[^>]*disabled=""/);
    expect(mock.server).not.toHaveBeenCalled();
  });

  it('shows the exact saved seller, price, quantity and rounded total before explicit queueing', () => {
    const props = panel();
    const html = render(props);
    expect(html).toContain('Unsent supplier quote');
    expect(html).toContain('Original requirement: 12.345 bags');
    expect(html).toContain('Local supplier');
    expect(html).toContain('CEMENT-01');
    expect(html).toContain('299.95');
    expect(html).toContain('3702.88');
    expect(html).toContain('Queue saved supplier request');
    expect(html).not.toMatch(/disabled=""[^>]*>Queue saved supplier request/);
    expect(props.controls.submit).not.toHaveBeenCalled();
  });

  it('keeps the original selected quote separate when a new price arrives for the same product', () => {
    const props = panel();
    const newer = { ...offer, price: '400.00', version: offer.version + 1 };
    props.selection = {
      ...props.selection!,
      offers: [newer, offerB],
      scope: 'updated-catalogue',
    };
    props.state.changed = true;
    props.state.view!.offers = [newer, offerB];
    const html = render(props);
    expect(html).toContain('299.95');
    expect(html).toContain('400.00');
    expect(html).toMatch(/value="retained:[^"]+" selected=""/);
    expect(html).toContain('retained quote');
    expect(html).toContain('supplier terms changed');
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved supplier request/);
    expect(props.controls.choose).not.toHaveBeenCalled();
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps %s quote inputs immutable and distinguishes acknowledgment from supplier acceptance',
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
              canSubmit: false,
            };
      const html = render(props);
      expect(html).toMatch(/<select[^>]*disabled=""/);
      expect(html).not.toContain('Queue saved supplier request');
      expect(html).not.toContain(
        'Archive unsent copy and choose supplier again',
      );
      expect(html).toContain(
        'Supplier acceptance, payment and physical delivery are separate steps.',
      );
      if (status === 'sending' || status === 'review')
        expect(html).toContain('Check original supplier request receipt');
      if (status === 'done') {
        expect(html).toContain('Await the supplier’s decision');
        expect(html).toContain('There is no current eligible material source');
        expect(html).not.toContain('Start another supplier request');
      }
    },
  );

  it.each(['busy', 'failed', 'changed'] as const)(
    'does not queue when state is %s',
    (state) => {
      const props = panel();
      props.state[state] = true;
      const html = render(props);
      expect(html).toMatch(/<select[^>]*disabled=""/);
      expect(html).toMatch(/disabled=""[^>]*>Queue saved supplier request/);
    },
  );

  it('requires explicit blank restart after current source returns without replacing the original quote in the displayed copy', () => {
    const props = panel();
    const current = { ...target, version: target.version + 1 };
    props.selection = { ...props.selection!, target: current };
    props.state.view = {
      ...doneView(),
      currentTarget: current,
      canStartCurrent: true,
    };
    const html = render(props);
    expect(html).toContain('Start another supplier request');
    expect(html).toContain('299.95');
    expect(html).not.toContain('Queue saved supplier request');
    expect(props.controls.start).not.toHaveBeenCalled();
  });

  it('shows saved previous quotes and cancelled requests as read-only copies', () => {
    const props = panel();
    props.readOnly = true;
    props.selection = null;
    props.state.historyLoaded = true;
    props.state.copies = [
      { id: 'a'.repeat(64), status: 'cancelled', target, values: { offer } },
    ];
    const html = render(props);
    expect(html).toContain('Cancelled before dispatch');
    expect(html).toContain(offer.sellerName);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('Queue saved supplier request');
    expect(html).not.toContain('Start another supplier request');
  });

  it('keeps raw and archived quotes discoverable without any render-time native lookup or auto-seed', () => {
    const inventory = renderToStaticMarkup(
      createElement(ProjectMarketplaceSavedRequests),
    );
    const retained = renderToStaticMarkup(
      createElement(ProjectMarketplaceRetainedRequest, {
        projectId,
        materialId: target.materialId,
      }),
    );
    expect(inventory).toContain('Review saved supplier requests');
    expect(retained).toContain('Open saved supplier request');
    expect(retained).toContain('Review earlier supplier quotes');
    expect(mock.saved).not.toHaveBeenCalled();
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
  });
});

describe('explicit supplier request cancellation controls', () => {
  it('shows current inspection only and never infers eligibility from the queue display', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectMarketplaceCancellationControl, {
        row: {
          kind: 'site',
          key: submissionId,
          state: 'review',
          label: 'Never sent display text',
          input: {
            operation: 'marketplace_request',
            projectId,
            target,
            values: { offer },
          },
        },
      }),
    );
    expect(html).toContain('Review supplier request cancellation');
    expect(html).not.toContain('Cancel unsent supplier request and keep copy');
    expect(mock.cancel).not.toHaveBeenCalled();
  });
  it('shows original seller and price before cancellation backed by native no-dispatch proof', () => {
    const cancel = vi.fn();
    const html = renderToStaticMarkup(
      createElement(ProjectMarketplaceCancellationPanel, {
        review: cancellation(),
        busy: false,
        unconfirmed: false,
        cancel,
      }),
    );
    expect(html).toContain(offer.sellerName);
    expect(html).toContain(offer.price);
    expect(html).toContain(offer.sku);
    expect(html).toContain('Cancel unsent supplier request and keep copy');
    expect(cancel).not.toHaveBeenCalled();
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'does not grant cancellation from status %s',
    (status) => {
      const html = renderToStaticMarkup(
        createElement(ProjectMarketplaceCancellationPanel, {
          review: { ...cancellation(), status, canCancel: false },
          busy: false,
          unconfirmed: false,
          cancel: vi.fn(),
        }),
      );
      expect(html).not.toContain('Cancel unsent supplier request');
      expect(html).not.toContain('Retry same cancellation');
    },
  );
  it('retains the terminal full quote without labeling it as a supplier/server success', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectMarketplaceCancellationPanel, {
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
    expect(html).toContain('Cancelled before dispatch');
    expect(html).toContain('this supplier request was not sent');
    expect(html).not.toContain('server acknowledgment');
    expect(html).not.toContain('<button');
  });
  it('makes cancelled deleted-material requests discoverable without automatically reading their archives', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectMarketplaceCancellationHistory),
    );
    expect(html).toContain('Cancelled supplier requests');
    expect(html).toContain('materials that were removed');
    expect(mock.cancelled).not.toHaveBeenCalled();
  });
});
