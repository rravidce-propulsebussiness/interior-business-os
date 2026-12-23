import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  requestProjectProcurementReview,
  projectProcurementAnchor,
  projectProcurementLink,
} from './project-procurement-review';
import {
  identity,
  nativeView,
  org,
  other,
} from './project-procurement.test-fixtures';
function page(
  operation: 'material_order_permission' | 'material_homeowner_cash',
  path: string,
  suffix = '',
) {
  const id = identity(operation),
    events = new EventTarget(),
    location = {
      href:
        'https://local.test/dashboard/projects/' +
        id.projectId +
        '/' +
        path +
        suffix,
    };
  const dispatch = vi.fn((event: Event) => events.dispatchEvent(event)),
    fetch = vi.fn();
  vi.stubGlobal('window', {
    location,
    setTimeout,
    clearTimeout,
    dispatchEvent: dispatch,
  });
  vi.stubGlobal('fetch', fetch);
  return {
    id,
    location,
    dispatch,
    fetch,
    listen: (
      handler: (detail: {
        url: string;
        operation: string;
        recordId: string;
        target: unknown;
        complete: (ok: boolean) => void;
      }) => void,
    ) =>
      events.addEventListener(
        'business-project-procurement-review',
        (event) => {
          event.preventDefault();
          handler((event as CustomEvent).detail);
        },
      ),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('exact procurement review routes', () => {
  it.each([
    ['material_order_permission', 'team'],
    ['material_order_permission', 'procurement'],
    ['material_homeowner_cash', 'procurement'],
  ] as const)(
    'reviews %s from %s without any network writer',
    async (operation, path) => {
      const p = page(operation, path),
        target = nativeView(operation).target;
      p.listen((detail) => {
        expect(detail.operation).toBe(operation);
        expect(detail.recordId).toBe(p.id.recordId);
        expect(detail.target).toEqual(target);
        expect(detail.target).not.toBe(target);
        detail.complete(true);
      });
      await expect(
        requestProjectProcurementReview(p.id, org, target),
      ).resolves.toBe(true);
      expect(p.fetch).not.toHaveBeenCalled();
    },
  );
  it('accepts only its exact anchor and stable page acknowledgement', async () => {
    const operation = 'material_homeowner_cash',
      id = identity(operation),
      p = page(operation, 'procurement', '#' + projectProcurementAnchor(id));
    p.listen((detail) => detail.complete(true));
    await expect(
      requestProjectProcurementReview(id, org, nativeView(operation).target),
    ).resolves.toBe(true);
    p.location.href += '-other';
    await expect(
      requestProjectProcurementReview(id, org, nativeView(operation).target),
    ).resolves.toBe(false);
    expect(
      projectProcurementLink(identity('material_order_permission')),
    ).toContain('/team#');
  });
  it.each([
    'team',
    'payments',
    'procurement?other=1',
    'procurement#another-copy',
  ])('holds cash source review from %s', async (path) => {
    const p = page('material_homeowner_cash', path);
    await expect(
      requestProjectProcurementReview(
        p.id,
        org,
        nativeView(p.id.operation).target,
      ),
    ).resolves.toBe(false);
    expect(p.dispatch).not.toHaveBeenCalled();
  });
  it('does not accept a different material source or navigation during acknowledgement', async () => {
    const p = page('material_homeowner_cash', 'procurement'),
      target = nativeView(p.id.operation).target;
    await expect(
      requestProjectProcurementReview(
        { ...p.id, recordId: other },
        org,
        target,
      ),
    ).resolves.toBe(false);
    p.listen((detail) => {
      p.location.href += '?changed=1';
      detail.complete(true);
    });
    await expect(
      requestProjectProcurementReview(p.id, org, target),
    ).resolves.toBe(false);
  });
  it('bounds a lost review acknowledgement without creating a mutation', async () => {
    vi.useFakeTimers();
    const p = page('material_order_permission', 'team');
    let complete: ((ok: boolean) => void) | undefined;
    p.listen((detail) => {
      complete = detail.complete;
    });
    const pending = requestProjectProcurementReview(
      p.id,
      org,
      nativeView(p.id.operation).target,
    );
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toBe(false);
    complete?.(true);
    await expect(pending).resolves.toBe(false);
    expect(p.fetch).not.toHaveBeenCalled();
  });
});
