import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openProjectDailyReportEntry,
  openProjectDailyReportSaved,
  openProjectDailyReportSession,
  readProjectDailyReportHistory,
} from './project-daily-report-session';
import {
  newProjectDailyReportForm,
  validateProjectDailyReportSubmission,
} from './project-daily-report-schema';
import type { ProjectDailyReportView } from './project-daily-report-model';
import type { ProjectDailyReportEntry } from './project-daily-report-native';
import type { ProjectDailyReportForm } from './project-daily-report-types';
import {
  doneView,
  form,
  nativeView,
  other,
  policy,
  projectId,
  receipt,
  submissionId,
  target,
} from './project-daily-report.test-fixtures';
vi.mock('../phone-editor', () => ({
  openProjectDailyReportChannel: () => {
    throw Error('Daily native capability missing');
  },
}));
afterEach(() => vi.unstubAllGlobals());

function native(initial = nativeView()) {
  let current = structuredClone(initial);
  let generation = 1;
  const entries = new Map<string, ProjectDailyReportEntry>();
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        if (request.token !== current.token)
          throw Error('Current source changed');
        current.token = (++generation).toString(16).padStart(64, '0');
      }
      if (request.action === 'save') {
        current.values = structuredClone(
          request.values,
        ) as ProjectDailyReportForm;
        try {
          validateProjectDailyReportSubmission(current.values, current.policy);
          current.canSubmit = true;
        } catch {
          current.canSubmit = false;
        }
      }
      if (request.action === 'submit') {
        const key = String(request.submission);
        Object.assign(current, {
          status: 'pending',
          submissionId: key,
          canSave: false,
          canSubmit: false,
          canStartCurrent: true,
        });
        entries.set(key, {
          key,
          target: structuredClone(current.target),
          values: structuredClone(current.values!),
          status: 'pending',
          receipt: null,
          token: current.token,
        });
      }
      if (['start', 'startFresh'].includes(String(request.action)))
        Object.assign(current, {
          target: current.currentTarget,
          values: newProjectDailyReportForm(current.policy),
          currentValues: newProjectDailyReportForm(current.policy),
          status: 'draft',
          conflict: false,
          canSave: true,
          canSubmit: false,
          canStartCurrent: false,
          canStartFresh: false,
          submissionId: null,
          receipt: null,
        });
      if (request.action === 'history')
        return {
          supported: true,
          projectId,
          history: {
            items: [...entries.values()]
              .filter((entry) => entry.key !== current.submissionId)
              .map((entry, i) => ({
                id: (i + 1).toString(16).padStart(64, '0'),
                status: entry.status,
                target: entry.target,
                values: entry.values,
                submissionId: entry.key,
                receipt: entry.receipt,
              })),
            next: null,
          },
        };
      if (request.action === 'inspectEntry' || request.key) {
        const entry = entries.get(String(request.key));
        if (!entry) throw Error('Original entry unavailable');
        if (request.action === 'checkReceipt' && request.token !== entry.token)
          throw Error('Original receipt proof changed');
        return {
          supported: true,
          projectId,
          entry: structuredClone(entry),
          ...(request.action === 'checkReceipt'
            ? { receiptRequested: true }
            : {}),
        };
      }
      return {
        ...structuredClone(current),
        ...(request.action === 'checkReceipt'
          ? { receiptRequested: true }
          : {}),
      };
    },
  );
  return {
    exchange,
    entries,
    get current() {
      return current;
    },
    set current(value: ProjectDailyReportView) {
      current = value;
    },
  };
}
const open = (n: ReturnType<typeof native>) =>
  openProjectDailyReportSession(projectId, n);

describe('daily reports retain raw forms and independent immutable entries', () => {
  it('reads without storing or queueing and uses server defaults only for a genuinely new form', async () => {
    const n = native({ ...nativeView(), values: null, canSubmit: false });
    const session = await open(n);
    expect(n.exchange.mock.calls).toEqual([[{ action: 'read', projectId }]]);
    expect(session.view.values).toBeNull();
    expect(session.view.currentValues).toEqual(
      newProjectDailyReportForm(policy),
    );
  });
  it('saves and restores all invalid intermediate text exactly without prematurely validating submission', async () => {
    const n = native();
    const session = await open(n);
    const raw = {
      report_date: '2026-13-',
      worker_count: '1e+',
      completed_work: 'x'.repeat(5001) + '\u0000',
      tomorrow_plan: '  ',
      tomorrow_workers: ' ',
      blockers: 'b'.repeat(2001),
      checks_done: '\t Keep\n',
      checks_required: 'Awaiting',
    };
    await session.save(raw);
    expect((await open(n)).view.values).toEqual(raw);
    await expect(session.submit()).rejects.toThrow(/Save a valid/);
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(0);
  });
  it('serializes A→B→A while B acknowledgment is held and persists final A', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    n.exchange.mockImplementation(async (r) => {
      if (
        r.action === 'save' &&
        (r.values as ProjectDailyReportForm).completed_work === 'Report B work'
      )
        await wait;
      return base(r);
    });
    const session = await open(n);
    const b = session.save({ ...form(), completed_work: 'Report B work' });
    const a = session.save(form());
    await Promise.resolve();
    release();
    await Promise.all([b, a]);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
      'save',
    ]);
    expect(session.view.values).toEqual(form());
    expect(n.current.values).toEqual(form());
  });
  it('queues one original UUID despite repeated clicks', async () => {
    const n = native();
    const session = await open(n);
    const results = await Promise.allSettled([
      session.submit(),
      session.submit(),
      session.submit(),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'rejected',
    ]);
    expect(n.entries.size).toBe(1);
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('holds a failed raw save instead of queueing an earlier acknowledged report', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      if (r.action === 'save') throw Error('Storage full');
      return base(r);
    });
    const session = await open(n);
    await expect(
      session.save({ ...form(), completed_work: 'Latest actual work' }),
    ).rejects.toThrow(/Storage full/);
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(n.entries.size).toBe(0);
  });
  it('requires explicit reread after an uncertain queue save and never resubmits the original', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      const result = await base(r);
      if (r.action === 'submit') throw Error('Queue committed but reply lost');
      return result;
    });
    const session = await open(n);
    await expect(session.submit()).rejects.toThrow(/reply lost/);
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect((await open(n)).view.status).toBe('pending');
    expect(n.entries.size).toBe(1);
  });
  it('queues two independent reports before either acknowledgment and keeps the first original unchanged', async () => {
    const n = native();
    const session = await open(n);
    await session.submit();
    const first = structuredClone([...n.entries.values()][0]!);
    await session.startCurrent();
    expect(session.view.values).toEqual(newProjectDailyReportForm(policy));
    expect(session.view.submissionId).toBeNull();
    const next = {
      ...form(),
      completed_work: '  Installed second floor formwork  ',
      tomorrow_workers: '0',
    };
    await session.save(next);
    await session.submit();
    expect(n.entries.size).toBe(2);
    expect(n.entries.get(first.key)).toEqual(first);
    expect(session.view.submissionId).not.toBe(first.key);
    expect(session.view.values).toEqual(next);
    const history = await session.history();
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({
      submissionId: first.key,
      status: 'pending',
      values: form(),
      receipt: null,
    });
    expect(
      (await openProjectDailyReportEntry(projectId, first.key, n)).view,
    ).toEqual(first);
  });
  it('does not blank the visible original until the retained-child plus new-draft acknowledgment arrives', async () => {
    const n = native();
    const session = await open(n);
    await session.submit();
    const original = session.view;
    const base = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    n.exchange.mockImplementation(async (r) => {
      const result = await base(r);
      if (r.action === 'start') await wait;
      return result;
    });
    const starting = session.startCurrent();
    await Promise.resolve();
    await Promise.resolve();
    expect(session.view).toEqual(original);
    release();
    await starting;
    expect(session.view.values).toEqual(newProjectDailyReportForm(policy));
    expect(n.entries.size).toBe(1);
  });
  it('preserves both original and new draft through a lost start acknowledgment', async () => {
    const n = native();
    const session = await open(n);
    await session.submit();
    const original = session.view;
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      const result = await base(r);
      if (r.action === 'start') throw Error('New draft saved but reply lost');
      return result;
    });
    await expect(session.startCurrent()).rejects.toThrow(/reply lost/);
    expect(session.view).toEqual(original);
    await expect(session.startCurrent()).rejects.toThrow(/Review/);
    const reopened = await open(n);
    expect(reopened.view.values).toEqual(newProjectDailyReportForm(policy));
    expect((await reopened.history()).items[0]?.submissionId).toBe(
      original.submissionId,
    );
    expect(n.entries.size).toBe(1);
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'can explicitly start another report from %s on unchanged current context',
    async (status) => {
      const source =
        status === 'done'
          ? doneView()
          : {
              ...nativeView(),
              status,
              submissionId,
              canSave: false,
              canSubmit: false,
              canStartCurrent: true,
            };
      const n = native(source);
      const session = await open(n);
      await session.startCurrent();
      expect(session.view.target).toEqual(target);
      expect(session.view.values).toEqual(newProjectDailyReportForm(policy));
      expect(session.view.status).toBe('draft');
    },
  );
  it('does not require a fresh write grant or current date window to read a previously acknowledged report', async () => {
    const old = { ...form(), report_date: '2025-01-01' };
    const view = {
      ...doneView(),
      currentTarget: null,
      canStartCurrent: false,
      values: old,
      receipt: receipt(old),
    };
    const session = await open(native(view));
    expect(session.view.receipt?.values).toEqual(old);
    await expect(session.save(form())).rejects.toThrow(/retained/);
  });
  it('lets aged raw dates be corrected without automatically retargeting or blanking the report', async () => {
    const old = { ...form(), report_date: '2026-12-15' };
    const n = native({ ...nativeView(), values: old, canSubmit: false });
    const session = await open(n);
    await expect(session.submit()).rejects.toThrow(/Save a valid/);
    expect(session.view.values).toEqual(old);
    await session.save(form());
    await session.submit();
    expect(n.entries.size).toBe(1);
  });
  it('starts a new raw context only through explicit native archive permission', async () => {
    const currentTarget = { context: other };
    const n = native({
      ...nativeView(),
      currentTarget,
      conflict: true,
      canSave: false,
      canSubmit: false,
      canStartFresh: true,
    });
    const session = await open(n);
    await expect(session.save(form())).rejects.toThrow(/retained/);
    await session.startFresh();
    expect(session.view.target).toEqual(currentTarget);
    expect(session.view.values).toEqual(newProjectDailyReportForm(policy));
  });
  it.each([
    { projectId: other },
    { submissionId: other },
    { target: { context: other } },
    { values: { ...form(), worker_count: '5' } },
    { values: { ...form(), tomorrow_workers: '0' } },
    { values: { ...form(), completed_work: form().completed_work.trim() } },
  ])('refuses a mismatched original receipt %#', async (patch) => {
    const n = native();
    n.exchange.mockResolvedValue({
      ...doneView(),
      receipt: { ...receipt(), ...patch },
    });
    await expect(open(n)).rejects.toThrow(/could not be confirmed/);
  });
  it('reads an older immutable entry and requests only its exact receipt while a separate raw form is open', async () => {
    const n = native();
    const session = await open(n);
    await session.submit();
    const key = session.view.submissionId!;
    await session.startCurrent();
    await session.save({
      ...form(),
      completed_work: 'Unsent later work update',
    });
    n.entries.get(key)!.status = 'review';
    const raw = session.view;
    const entry = await openProjectDailyReportEntry(projectId, key, n);
    await entry.checkReceipt();
    expect(n.exchange.mock.calls.at(-1)?.[0]).toEqual({
      action: 'checkReceipt',
      projectId,
      key,
      token: n.entries.get(key)!.token,
    });
    expect(session.view).toEqual(raw);
    expect(entry.view.status).toBe('review');
    expect(n.current.values).toEqual(raw.values);
    expect(n.entries.size).toBe(1);
  });
  it('immediately adopts a verified older-entry lookup receipt without replacing the current raw draft', async () => {
    const n = native();
    const session = await open(n);
    await session.submit();
    const key = session.view.submissionId!;
    await session.startCurrent();
    await session.save({ ...form(), worker_count: '12' });
    n.entries.get(key)!.status = 'review';
    const old = await openProjectDailyReportEntry(projectId, key, n);
    expect(old.view.receipt).toBeNull();
    const original = n.entries.get(key)!;
    n.entries.set(key, {
      ...original,
      status: 'done',
      receipt: { ...receipt(original.values), submissionId: key },
    });
    await old.checkReceipt();
    expect(old.view.status).toBe('done');
    expect(old.view.receipt?.values.worker_count).toBe('  +005 ');
    expect(session.view.values?.worker_count).toBe('12');
    expect(session.view.receipt).toBeNull();
  });
  it('adopts an exact current-entry receipt without rewriting its original raw strings', async () => {
    const n = native({
      ...nativeView(),
      status: 'review',
      submissionId,
      canSave: false,
      canSubmit: false,
    });
    const session = await open(n);
    n.current = doneView();
    await session.checkReceipt();
    expect(session.view.status).toBe('done');
    expect(session.view.receipt).toEqual(receipt());
    expect(session.view.values).toEqual(form());
    await expect(session.checkReceipt()).rejects.toThrow(/not waiting/);
    expect(n.exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'checkReceipt',
    ]);
  });
  it('keeps a missing native capability visibly unsupported', async () => {
    await expect(openProjectDailyReportSession(projectId)).rejects.toThrow(
      /capability missing/,
    );
  });

  it.each([
    { key: other },
    { target: { context: other } },
    { values: { ...form(), worker_count: '5' } },
    { token: '' },
  ])(
    'rejects an unrelated older-entry lookup reply %# without replacing current raw text',
    async (patch) => {
      const n = native();
      const session = await open(n);
      await session.submit();
      const key = session.view.submissionId!;
      await session.startCurrent();
      await session.save({
        ...form(),
        completed_work: 'Current independent raw report',
      });
      n.entries.get(key)!.status = 'review';
      const old = await openProjectDailyReportEntry(projectId, key, n);
      const original = session.view;
      const base = n.exchange.getMockImplementation()!;
      n.exchange.mockImplementation(async (request) => {
        const reply = await base(request);
        return request.action === 'checkReceipt'
          ? {
              ...(reply as Record<string, unknown>),
              entry: { ...n.entries.get(key), ...patch },
            }
          : reply;
      });
      await expect(old.checkReceipt()).rejects.toThrow();
      expect(session.view).toEqual(original);
      expect(n.current.values).toEqual(original.values);
    },
  );
});

describe('report history and project discovery validate retained identity', () => {
  it('lists saved projects without reading or replacing their active raw editor', async () => {
    const saved = {
      items: [{ projectId, projectTitle: 'Residence extension' }],
      next: '4',
    };
    const exchange = vi.fn().mockResolvedValue({ supported: true, saved });
    const reader = openProjectDailyReportSaved({ exchange });
    expect(await reader.read()).toEqual(saved);
    await reader.read('4');
    expect(exchange.mock.calls).toEqual([
      [{ action: 'list' }],
      [{ action: 'list', cursor: '4' }],
    ]);
  });
  it.each(['01', '10000', '../other', '-1'])(
    'rejects noncanonical cursor %s before storage access',
    async (cursor) => {
      const exchange = vi.fn();
      await expect(
        readProjectDailyReportHistory(projectId, cursor, { exchange }),
      ).rejects.toThrow();
      expect(exchange).not.toHaveBeenCalled();
    },
  );
  it.each(['pending', 'sending', 'review', 'done', 'cancelled'] as const)(
    'does not trust an incomplete raw copy as a %s original',
    async (status) => {
      const exchange = vi.fn().mockResolvedValue({
        supported: true,
        projectId,
        history: {
          items: [
            {
              id: 'c'.repeat(64),
              status,
              target,
              values: newProjectDailyReportForm(policy),
              submissionId,
              receipt: status === 'done' ? receipt() : null,
            },
          ],
          next: null,
        },
      });
      await expect(
        readProjectDailyReportHistory(projectId, '', { exchange }),
      ).rejects.toThrow(/could not be confirmed/);
    },
  );
});
