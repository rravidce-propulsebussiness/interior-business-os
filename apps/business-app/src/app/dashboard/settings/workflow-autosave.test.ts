import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkflowAutosave } from './workflow-autosave';

describe('workflow autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = (localPreparation = false) => {
    const statuses: string[] = [];
    const commits: { key: string; value: number }[] = [];
    const persist = vi.fn(
      async (
        _key: string,
        rows: { value: number },
      ): Promise<{
        ok: boolean;
        rows?: { value: number };
        message?: string;
      }> => ({ ok: true, rows }),
    );
    const controller = createWorkflowAutosave({
      initial: { construction: { value: 0 }, interior: { value: 0 } },
      localPreparation,
      validate: (rows) => (rows.value < 0 ? 'Invalid value' : null),
      persist,
      onStatus: (key, state) => statuses.push(key + ':' + state.phase),
      onCommitted: (key, rows) => commits.push({ key, value: rows.value }),
      delayMs: 700,
    });
    return { controller, persist, statuses, commits };
  };

  it('debounces typing and confirms only a completed save', async () => {
    const { controller, persist, statuses } = setup();
    controller.change('construction', { value: 1 });
    await vi.advanceTimersByTimeAsync(450);
    controller.change('construction', { value: 2 });
    await vi.advanceTimersByTimeAsync(699);
    expect(persist).not.toHaveBeenCalled();
    expect(controller.hasPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(persist).toHaveBeenCalledExactlyOnceWith('construction', {
      value: 2,
    });
    expect(controller.hasPending()).toBe(false);
    expect(statuses.at(-1)).toBe('construction:saved');
    controller.dispose();
  });

  it('saves Add item immediately when flushed', async () => {
    const { controller, persist } = setup();
    controller.change('construction', { value: 1 }, 0);
    await controller.flush('construction');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('keeps edits in separate industries when switching before save', async () => {
    const { controller, persist } = setup();
    controller.change('construction', { value: 3 });
    await controller.flush('construction');
    controller.change('interior', { value: 4 }, 0);
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenNthCalledWith(1, 'construction', { value: 3 });
    expect(persist).toHaveBeenNthCalledWith(2, 'interior', { value: 4 });
    expect(controller.getDraft('construction')).toEqual({ value: 3 });
    expect(controller.getDraft('interior')).toEqual({ value: 4 });
    controller.dispose();
  });

  it('serializes requests and never overwrites edits made during a save', async () => {
    let release!: (result: { ok: true; rows: { value: number } }) => void;
    const persist = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ ok: true; rows: { value: number } }>((resolve) => {
            release = resolve;
          }),
      )
      .mockImplementationOnce(
        async (_key: string, rows: { value: number }) => ({
          ok: true,
          rows,
        }),
      );
    const commits: number[] = [];
    const controller = createWorkflowAutosave({
      initial: { construction: { value: 0 } },
      validate: () => null,
      persist,
      onStatus: () => undefined,
      onCommitted: (_key, rows) => commits.push(rows.value),
      delayMs: 700,
    });
    controller.change('construction', { value: 1 }, 0);
    await vi.runOnlyPendingTimersAsync();
    controller.change('construction', { value: 2 }, 0);
    await vi.runOnlyPendingTimersAsync();
    expect(persist).toHaveBeenCalledTimes(1);
    release({ ok: true, rows: { value: 1 } });
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenNthCalledWith(2, 'construction', {
      value: 2,
    });
    expect(commits).toEqual([2]);
    expect(controller.getDraft('construction')).toEqual({ value: 2 });
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('preserves failed and invalid drafts for repair and retry', async () => {
    const { controller, persist, statuses } = setup();
    controller.change('construction', { value: -1 }, 0);
    await vi.runAllTimersAsync();
    expect(persist).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toBe('construction:error');
    expect(controller.hasPending()).toBe(true);

    persist.mockResolvedValueOnce({ ok: false, message: 'Rejected' });
    controller.change('construction', { value: 7 }, 0);
    await vi.runAllTimersAsync();
    expect(controller.hasPending()).toBe(true);
    expect(statuses.at(-1)).toBe('construction:error');
    await controller.flush('construction');
    expect(statuses.at(-1)).toBe('construction:saved');
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('clears scheduled work on unmount and can activate after strict-effect replay', async () => {
    const { controller, persist } = setup();
    controller.change('interior', { value: 5 });
    controller.dispose();
    await vi.runAllTimersAsync();
    expect(persist).not.toHaveBeenCalled();
    controller.activate();
    await vi.advanceTimersByTimeAsync(700);
    expect(persist).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  function deferredSave() {
    let resolve!: (value: { ok: boolean; rows?: { value: number } }) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<{ ok: boolean; rows?: { value: number } }>(
      (accept, fail) => {
        resolve = accept;
        reject = fail;
      },
    );
    return { promise, resolve, reject };
  }

  it('retains a successful acknowledgment while hidden without resending', async () => {
    const { controller, persist, statuses, commits } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    controller.dispose();
    pending.resolve({ ok: true, rows: { value: 10 } });
    await save;
    expect(controller.hasPending()).toBe(false);
    expect(commits).toEqual([]);
    controller.activate();
    expect(commits).toEqual([{ key: 'construction', value: 10 }]);
    expect(statuses.at(-1)).toBe('construction:saved');
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('retains newer edits across a hidden acknowledgment', async () => {
    const { controller, persist, commits } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    controller.change('construction', { value: 2 });
    controller.dispose();
    pending.resolve({ ok: true, rows: { value: 1 } });
    await save;
    expect(controller.getDraft('construction')).toEqual({ value: 2 });
    expect(commits).toEqual([]);
    controller.activate();
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith('construction', { value: 2 });
    expect(commits).toEqual([{ key: 'construction', value: 2 }]);
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('does not report a reverted value as saved while an older write is pending', async () => {
    const { controller, persist, statuses } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    controller.change('construction', { value: 0 });
    expect(statuses.at(-1)).toBe('construction:pending');
    pending.resolve({ ok: true, rows: { value: 1 } });
    await save;
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith('construction', { value: 0 });
    expect(statuses.at(-1)).toBe('construction:saved');
    controller.dispose();
  });

  it('recognizes an acknowledgment matching the latest edited value', async () => {
    const { controller, persist, statuses } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    controller.change('construction', { value: 2 });
    controller.change('construction', { value: 1 });
    pending.resolve({ ok: true, rows: { value: 1 } });
    await save;
    await vi.runAllTimersAsync();
    expect(statuses.at(-1)).toBe('construction:saved');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('does not automatically replay a failed hidden write on reactivation', async () => {
    const { controller, persist, statuses } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    controller.dispose();
    pending.reject(new Error('Lost response'));
    await save;
    controller.activate();
    expect(statuses.at(-1)).toBe('construction:error');
    controller.dispose();
    controller.activate();
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(controller.hasPending()).toBe(true);
    await controller.flush('construction');
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('keeps a previous baseline unconfirmed after an uncertain write', async () => {
    const { controller, persist, statuses } = setup();
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    const save = controller.flush('construction');
    pending.reject(new Error('Lost response'));
    await save;
    controller.change('construction', { value: 0 });
    expect(statuses.at(-1)).toBe('construction:pending');
    expect(controller.hasPending()).toBe(true);
    await controller.flush('construction');
    expect(persist).toHaveBeenLastCalledWith('construction', { value: 0 });
    expect(controller.hasPending()).toBe(false);
    controller.dispose();
  });

  it('retains invalid intermediate values locally without a debounce', async () => {
    const { controller, persist, statuses } = setup(true);
    controller.change('construction', { value: -1 });
    expect(persist).toHaveBeenCalledExactlyOnceWith('construction', {
      value: -1,
    });
    controller.dispose();
    await vi.runAllTimersAsync();
    expect(controller.hasPending()).toBe(false);
    controller.activate();
    expect(statuses.at(-1)).toBe('construction:error');
    expect(controller.getDraft('construction')).toEqual({ value: -1 });
    controller.dispose();
  });

  it('finishes the latest local write after its screen becomes hidden', async () => {
    const { controller, persist, commits } = setup(true);
    const pending = deferredSave();
    persist.mockReturnValueOnce(pending.promise);
    controller.change('construction', { value: 1 });
    controller.change('construction', { value: 2 });
    controller.dispose();
    pending.resolve({ ok: true, rows: { value: 1 } });
    await vi.runAllTimersAsync();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith('construction', { value: 2 });
    expect(commits).toEqual([]);
    expect(controller.hasPending()).toBe(false);
    controller.activate();
    expect(commits).toEqual([{ key: 'construction', value: 2 }]);
    controller.dispose();
  });

  it('restores a structurally valid unfinished local draft without a write', () => {
    const { controller, persist, statuses } = setup(true);
    controller.restore('construction', { value: -2 });
    expect(controller.getDraft('construction')).toEqual({ value: -2 });
    expect(statuses.at(-1)).toBe('construction:error');
    expect(controller.hasPending()).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    controller.dispose();
  });
});
