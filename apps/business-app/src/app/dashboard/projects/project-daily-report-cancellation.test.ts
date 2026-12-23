import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PhoneRow } from '../phone-editor';
import { form, target } from './project-daily-report.test-fixtures';
import {
  openProjectDailyReportCancellation,
  openProjectDailyReportCancellationHistory,
  projectDailyReportCancellationIdentity,
  type ProjectDailyReportCancellationReview,
} from './project-daily-report-cancellation';

vi.mock('../phone-editor', () => ({
  openProjectDailyReportCancellationChannel: () => {
    throw Error('Native cancellation capability missing');
  },
}));
afterEach(() => vi.unstubAllGlobals());

const identity = {
  projectId: '11111111-1111-4111-8111-111111111111',
  key: '33333333-3333-4333-8333-333333333333',
};
const other = '44444444-4444-4444-8444-444444444444';
const view = (): ProjectDailyReportCancellationReview => ({
  ...identity,
  supported: true,
  target: { ...target },
  values: form(),
  status: 'review',
  token: 'b'.repeat(64),
  canCancel: true,
  reason: 'This original report was never dispatched.',
});
const terminal = (
  cancellation = other,
): ProjectDailyReportCancellationReview => ({
  ...view(),
  status: 'cancelled',
  canCancel: false,
  archive: 'c'.repeat(64),
  cancellation,
});

function channel(initial: ProjectDailyReportCancellationReview = view()) {
  let current = structuredClone(initial);
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (request.action === 'cancel')
        current = {
          ...current,
          status: 'cancelled',
          canCancel: false,
          archive: 'c'.repeat(64),
          cancellation: String(request.cancellation),
        };
      return structuredClone(current);
    },
  );
  return {
    exchange,
    get current() {
      return current;
    },
    set current(next) {
      current = next;
    },
  };
}

describe('native-proven unsent daily report cancellation', () => {
  it('uses a row only to identify the original report for read-only inspection', async () => {
    const row: PhoneRow = {
      key: identity.key,
      kind: 'site',
      label: 'A stale display label',
      state: 'review',
      error: 'Never sent, according to an untrusted display message',
      input: {
        projectId: identity.projectId,
        operation: 'site_report',
        target: view().target,
        values: form(),
      },
    };
    expect(projectDailyReportCancellationIdentity(row)).toEqual(identity);
    expect(
      projectDailyReportCancellationIdentity({ ...row, kind: 'record' }),
    ).toBeNull();
    expect(
      projectDailyReportCancellationIdentity({ ...row, key: 'wrong' }),
    ).toBeNull();
    expect(
      projectDailyReportCancellationIdentity({
        ...row,
        input: { ...row.input, operation: 'check_update' },
      }),
    ).toBeNull();
    expect(
      projectDailyReportCancellationIdentity({
        ...row,
        input: { ...row.input, target: {} },
      }),
    ).toBeNull();
    const native = channel({ ...view(), canCancel: false });
    const session = await openProjectDailyReportCancellation(identity, native);
    expect(native.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'inspect',
      ...identity,
    });
    await expect(session.cancel()).rejects.toThrow(/never dispatched/);
    expect(native.exchange).toHaveBeenCalledTimes(1);
  });

  it('archives only after explicit cancellation and collapses repeated clicks to one request', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const native = channel();
    const requested = { ...identity };
    const session = await openProjectDailyReportCancellation(requested, native);
    requested.key = other;
    session.view.values.worker_count = '9999';
    await Promise.all([session.cancel(), session.cancel(), session.cancel()]);
    const requests = native.exchange.mock.calls.map(([request]) => request);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      action: 'cancel',
      ...identity,
      token: view().token,
      cancellation: expect.stringMatching(/^[a-f0-9-]{36}$/),
      confirm: 'cancel_without_dispatch',
    });
    expect(session.view).toMatchObject({
      status: 'cancelled',
      canCancel: false,
      target: view().target,
      values: view().values,
      archive: 'c'.repeat(64),
    });
    expect(session.unconfirmed).toBe(false);
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(
      requests.some(
        (request) =>
          'rows' in request || 'result' in request || 'values' in request,
      ),
    ).toBe(false);
  });

  it.each(['pending', 'review', 'sending', 'done'] as const)(
    'does not infer cancellation permission from phase %s',
    async (status) => {
      const native = channel({ ...view(), status, canCancel: false });
      const session = await openProjectDailyReportCancellation(
        identity,
        native,
      );
      await expect(session.cancel()).rejects.toThrow();
      expect(native.exchange).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { supported: false },
    { token: '' },
    { token: 'B'.repeat(64) },
    { canCancel: undefined },
    { projectId: other },
    { key: other },
    { values: { ...form(), worker_count: '' } },
    { status: 'sending', canCancel: true },
    { status: 'done', canCancel: true },
    { status: 'cancelled', canCancel: false },
  ])(
    'fails closed on malformed or unrelated native proof %#',
    async (patch) => {
      const native = {
        exchange: vi.fn().mockResolvedValue({ ...view(), ...patch }),
      };
      await expect(
        openProjectDailyReportCancellation(identity, native),
      ).rejects.toThrow(/could not be verified/);
      expect(native.exchange).toHaveBeenCalledTimes(1);
    },
  );

  it('retries a lost cancellation acknowledgment with the same original token and UUID', async () => {
    const native = channel();
    const base = native.exchange.getMockImplementation()!;
    let lost = true;
    native.exchange.mockImplementation(async (request) => {
      const reply = await base(request);
      if (request.action === 'cancel' && lost) {
        lost = false;
        throw Error('Archive committed but response lost');
      }
      return reply;
    });
    const session = await openProjectDailyReportCancellation(identity, native);
    await expect(session.cancel()).rejects.toThrow(/response lost/);
    expect(session.view.status).toBe('review');
    expect(session.unconfirmed).toBe(true);
    await session.cancel();
    const requests = native.exchange.mock.calls.map(([request]) => request);
    expect(requests.map((request) => request.action)).toEqual([
      'inspect',
      'cancel',
      'cancel',
    ]);
    expect(requests[2]).toEqual(requests[1]);
    expect(session.view.status).toBe('cancelled');
    expect(session.unconfirmed).toBe(false);
  });

  it.each([
    { key: other },
    { token: 'd'.repeat(64) },
    { cancellation: identity.projectId },
    { archive: undefined },
    { canCancel: true },
    { target: { context: other } },
    { values: { ...form(), worker_count: '5' } },
    { status: 'done' },
  ])(
    'retains the original report after an invalid cancellation acknowledgment %#',
    async (patch) => {
      const native = channel();
      const base = native.exchange.getMockImplementation()!;
      native.exchange.mockImplementation(async (request) => {
        const reply = await base(request);
        return request.action === 'cancel'
          ? { ...(reply as Record<string, unknown>), ...patch }
          : reply;
      });
      const session = await openProjectDailyReportCancellation(
        identity,
        native,
      );
      await expect(session.cancel()).rejects.toThrow();
      expect(session.view).toEqual(view());
      expect(session.unconfirmed).toBe(true);
    },
  );

  it('can explicitly inspect a committed cancellation without issuing another cancel', async () => {
    const native = channel();
    const base = native.exchange.getMockImplementation()!;
    native.exchange.mockImplementation(async (request) => {
      const result = await base(request);
      if (request.action === 'cancel') throw Error('Lost acknowledgment');
      return result;
    });
    const session = await openProjectDailyReportCancellation(identity, native);
    await expect(session.cancel()).rejects.toThrow();
    await session.reinspect();
    expect(session.view.status).toBe('cancelled');
    expect(session.unconfirmed).toBe(false);
    expect(
      native.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['inspect', 'cancel', 'inspect']);
    await session.cancel();
    expect(native.exchange).toHaveBeenCalledTimes(3);
  });

  it('requires a fresh explicit native proof and another user action after a cancellation race', async () => {
    const native = channel();
    const base = native.exchange.getMockImplementation()!;
    native.exchange.mockImplementation(async (request) => {
      if (request.action === 'cancel' && request.token !== native.current.token)
        throw Error('Saved copy changed before cancellation');
      return base(request);
    });
    const session = await openProjectDailyReportCancellation(identity, native);
    native.current = { ...native.current, token: 'd'.repeat(64) };
    await expect(session.cancel()).rejects.toThrow(/changed/);
    await expect(session.cancel()).rejects.toThrow(/changed/);
    expect(native.exchange.mock.calls[2]![0]).toEqual(
      native.exchange.mock.calls[1]![0],
    );
    await session.reinspect();
    expect(native.exchange.mock.calls.at(-1)?.[0]).toEqual({
      action: 'inspect',
      ...identity,
    });
    expect(session.view.status).toBe('review');
    await session.cancel();
    const last = native.exchange.mock.calls.at(-1)![0];
    expect(last.token).toBe('d'.repeat(64));
    expect(last.cancellation).not.toBe(
      native.exchange.mock.calls[1]![0].cancellation,
    );
    expect(session.view.status).toBe('cancelled');
  });

  it('never adopts a changed original raw report or target during reinspection', async () => {
    const native = channel();
    const session = await openProjectDailyReportCancellation(identity, native);
    native.current = { ...view(), values: { ...form(), worker_count: '5' } };
    await expect(session.reinspect()).rejects.toThrow(/could not be verified/);
    expect(session.view).toEqual(view());
  });

  it('keeps a missing native capability visibly unsupported', async () => {
    await expect(openProjectDailyReportCancellation(identity)).rejects.toThrow(
      /capability missing/,
    );
  });
});

describe('cancelled daily report history', () => {
  it('reads verified terminal archives without a live reporting phase or queue row', async () => {
    const item = terminal();
    const exchange = vi.fn().mockResolvedValue({
      supported: true,
      history: { items: [item], next: '4' },
    });
    const reader = openProjectDailyReportCancellationHistory({ exchange });
    expect(await reader.read()).toEqual({ items: [item], next: '4' });
    await reader.read('4');
    expect(exchange.mock.calls).toEqual([
      [{ action: 'list' }],
      [{ action: 'list', cursor: '4' }],
    ]);
  });

  it.each([
    { items: [view()], next: null },
    { items: [terminal(), terminal()], next: null },
    { items: [{ ...terminal(), archive: undefined }], next: null },
    { items: [{ ...terminal(), canCancel: true }], next: null },
    { items: [], next: '../another-project' },
  ])(
    'does not invent readable history from invalid native archives %#',
    async (history) => {
      const exchange = vi.fn().mockResolvedValue({ supported: true, history });
      await expect(
        openProjectDailyReportCancellationHistory({ exchange }).read(),
      ).rejects.toThrow(/could not be verified/);
      expect(exchange).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['other:scope', '01', '10000', '-1'])(
    'rejects noncanonical cursor %s before accessing native storage',
    async (cursor) => {
      const exchange = vi.fn();
      await expect(
        openProjectDailyReportCancellationHistory({ exchange }).read(cursor),
      ).rejects.toThrow();
      expect(exchange).not.toHaveBeenCalled();
    },
  );
});
