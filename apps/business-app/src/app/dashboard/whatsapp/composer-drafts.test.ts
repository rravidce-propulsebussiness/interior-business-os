import { describe, expect, it } from 'vitest';
import {
  composerDraft,
  createComposerDraftStore,
  emptyComposerDraft,
  recoverComposers,
  type ComposerDraft,
} from './composer-drafts';

const scope = '["company","member"]line';
const number = '919876543210';
const quote = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'text',
  direction: 'inbound' as const,
  body: 'Please confirm the first floor',
};
function fixture() {
  const state = {
    version: 0,
    selected: '',
    rows: [] as Array<ComposerDraft & { number: string }>,
  };
  const calls: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const command = async (
    action: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    calls.push({ action, payload });
    expect(payload.scope).toBe(scope);
    if (action === 'composer_read')
      return { ok: true, state: structuredClone(state) };
    expect(action).toBe('composer_save');
    expect(payload.version).toBe(state.version);
    if (typeof payload.selected === 'string') state.selected = payload.selected;
    if (typeof payload.number === 'string') {
      state.rows = state.rows.filter((row) => row.number !== payload.number);
      const draft = composerDraft(payload.draft);
      if (draft.text || draft.quote || draft.attachment || draft.submission)
        state.rows.push({ ...draft, number: payload.number });
    }
    state.version += 1;
    return { ok: true, version: state.version };
  };
  return { state, calls, command };
}

describe('encrypted native composer protocol', () => {
  it('restores text, reply context and selected chat through a new store', async () => {
    const native = fixture();
    const first = createComposerDraftStore(scope, native.command);
    await first.save(number, {
      ...emptyComposerDraft(),
      text: 'Please use the revised plan',
      quote,
    });
    await first.select(number);
    const reopened = await createComposerDraftStore(
      scope,
      native.command,
    ).read();
    expect(reopened.selected).toBe(number);
    expect(reopened.rows).toEqual([
      {
        number,
        text: 'Please use the revised plan',
        quote,
        attachment: null,
        submission: null,
      },
    ]);
    expect(
      native.calls.every((call) => call.action.startsWith('composer_')),
    ).toBe(true);
  });

  it('orders rapid edits and navigation after the initial read', async () => {
    const native = fixture();
    const store = createComposerDraftStore(scope, native.command);
    await Promise.all([
      store.save(number, { ...emptyComposerDraft(), text: 'One' }),
      store.save(number, { ...emptyComposerDraft(), text: 'One two' }),
      store.select(number),
    ]);
    expect(native.state.rows[0]?.text).toBe('One two');
    expect(native.calls.map((call) => call.action)).toEqual([
      'composer_read',
      'composer_save',
      'composer_save',
      'composer_save',
    ]);
    expect(native.calls.slice(1).map((call) => call.payload.version)).toEqual([
      0, 1, 2,
    ]);
    expect(
      new Set(native.calls.slice(1).map((call) => call.payload.operation)).size,
    ).toBe(3);
  });

  it('captures each draft before awaiting native storage', async () => {
    const native = fixture();
    const store = createComposerDraftStore(scope, native.command);
    const draft = {
      ...emptyComposerDraft(),
      text: 'First text',
      quote: { ...quote },
    };
    const writing = store.save(number, draft);
    draft.text = 'Changed outside this save';
    draft.quote.body = 'Changed reply';
    await writing;
    expect(native.state.rows[0]?.text).toBe('First text');
    expect(native.state.rows[0]?.quote?.body).toBe(quote.body);
  });

  it('does not overwrite a draft after an unconfirmed acknowledgement', async () => {
    const native = fixture();
    const store = createComposerDraftStore(scope, async (action, payload) => {
      const response = await native.command(action, payload);
      if (action === 'composer_save') throw Error('Acknowledgement lost');
      return response;
    });
    await expect(
      store.save(number, { ...emptyComposerDraft(), text: 'Keep me' }),
    ).rejects.toThrow('Acknowledgement lost');
    await expect(store.save(number, emptyComposerDraft())).rejects.toThrow(
      'Acknowledgement lost',
    );
    expect(native.state.rows[0]?.text).toBe('Keep me');
    expect(
      native.calls.filter((call) => call.action === 'composer_save'),
    ).toHaveLength(1);
  });

  it('requires confirmed native protocol support instead of using browser storage', async () => {
    const store = createComposerDraftStore(scope, async () => ({}));
    await expect(store.read()).rejects.toThrow(
      'Draft storage was not confirmed',
    );
  });

  it('does not replace newly typed or intentionally cleared text during a late restore', () => {
    const rows = [number, '919123456789'].map((recipient) => ({
      ...emptyComposerDraft(),
      number: recipient,
      text: 'Earlier draft',
    }));
    expect(
      recoverComposers({ selected: number, rows }, new Set([number])),
    ).toEqual([rows[1]]);
  });

  it('preserves attachment reminders and attempted-send review markers across reopening', async () => {
    const native = fixture();
    const store = createComposerDraftStore(scope, native.command);
    const attachment = {
      name: 'floor-plan.pdf',
      type: 'application/pdf',
      size: 2048,
    };
    await store.save(number, {
      text: 'See attached plan',
      quote: null,
      attachment,
      submission: quote.id,
    });
    const recovered = await createComposerDraftStore(
      scope,
      native.command,
    ).read();
    expect(recovered.rows[0]?.attachment).toEqual(attachment);
    expect(recovered.rows[0]?.submission).toBe(quote.id);
    expect(
      native.calls.some((call) => /send|message|queue/.test(call.action)),
    ).toBe(false);
    await store.save(number, emptyComposerDraft());
    expect(native.state.rows).toEqual([]);
  });

  it('rejects malformed native snapshots and duplicate recipient records', async () => {
    const draft = { ...emptyComposerDraft(), number, text: 'Old draft' };
    for (const state of [
      { version: -1, selected: '', rows: [] },
      { version: 1, selected: '../other', rows: [] },
      { version: 1, selected: '', rows: [draft, draft] },
    ]) {
      const store = createComposerDraftStore(scope, async () => ({
        ok: true,
        state,
      }));
      await expect(store.read()).rejects.toThrow(
        'Draft storage was not confirmed',
      );
    }
  });

  it('retains the reply identifier while bounding its display preview', () => {
    expect(
      composerDraft({
        ...emptyComposerDraft(),
        quote: { ...quote, body: 'a'.repeat(9000) },
      }).quote,
    ).toEqual({ ...quote, body: 'a'.repeat(4096) });
    expect(() =>
      composerDraft({ ...emptyComposerDraft(), text: 'a'.repeat(4097) }),
    ).toThrow();
    expect(() =>
      composerDraft({ ...emptyComposerDraft(), submission: 'invalid' }),
    ).toThrow();
  });
});
