import { preferenceDraft } from './preference-draft';
import { preferenceSchema } from '@business-os/core/automation';
import { phoneDraftWriter, phoneState, type PhoneRow } from '../phone-editor';

export type Snapshot = {
  owner: string;
  version: number;
  configuration: ReturnType<typeof preferenceSchema.parse>;
};
const section = 'notification_preferences';
const stale = 'Saved preferences changed. Reopen Settings before editing.';
function currentOwner() {
  return document.querySelector<HTMLElement>('[data-editor-owner]')?.dataset
    .editorOwner;
}
function draft(rows: PhoneRow[]) {
  const matches = rows.filter(
    (r) => r.kind === 'record' && r.input.section === section,
  );
  if (matches.length > 1 || matches.some((r) => r.state !== 'draft' || r.file))
    throw Error(stale);
  return matches[0];
}
function same(a: unknown, b: unknown) {
  return (
    JSON.stringify(preferenceDraft.parse(a)) ===
    JSON.stringify(preferenceDraft.parse(b))
  );
}
export async function openPreferences(source: Snapshot) {
  const { owner } = source;
  const write = phoneDraftWriter();
  const { generation, rows } = await phoneState();
  if (!generation || currentOwner() !== owner) throw Error(stale);
  const previous = draft(rows);
  if (previous && previous.input.owner !== owner) throw Error(stale);
  const key = previous?.key ?? crypto.randomUUID();
  let expected: string | undefined = JSON.stringify(previous);
  let version = source.version;
  let initial = source.configuration;
  let conflict = false;
  if (previous) {
    const base = previous.input.version;
    if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0)
      throw Error(stale);
    const confirmed = previous.input.confirmed === true;
    if (!confirmed || base > version) {
      initial = preferenceDraft.parse(previous.input.configuration);
      conflict =
        base < version &&
        !(version === base + 1 && same(initial, source.configuration));
      version = Math.max(base, version);
    }
  }
  let tail = Promise.resolve();
  function persist(
    configuration: Snapshot['configuration'],
    confirmed = false,
    discard = false,
  ) {
    const task = tail.then(async () => {
      if (currentOwner() !== owner) throw Error(stale);
      let next: string | undefined;
      await write((all, store) => {
        const old = draft(all);
        if (
          currentOwner() !== owner ||
          generation !== store.generation ||
          JSON.stringify(old) !== expected
        )
          throw Error(stale);
        if (discard) {
          if (old) all.splice(all.indexOf(old), 1);
          return;
        }
        if (conflict) throw Error(stale);
        const row: PhoneRow = {
          kind: 'record',
          state: 'draft',
          key,
          label: 'Notification preferences',
          input: { section, owner, version, configuration, confirmed },
        };
        if (old) all[all.indexOf(old)] = row;
        else all.push(row);
        next = JSON.stringify(row);
      });
      expected = next;
    });
    tail = task.catch(() => {});
    return task;
  }
  async function submit(raw: unknown, base: number) {
    const failed = {
      message:
        'Save unconfirmed. Refresh Settings to check the current version.',
    };
    try {
      const parsed = preferenceSchema.safeParse(raw);
      if (!parsed.success)
        return { message: 'Check your timezone and notification settings.' };
      const configuration = parsed.data;
      const { quietStart, quietEnd } = configuration;
      if (
        (quietStart === null) !== (quietEnd === null) ||
        (quietStart !== null && quietStart === quietEnd)
      )
        return {
          message: 'Choose two different quiet hours or turn both off.',
        };
      if (base !== version || conflict) return { message: stale };
      await persist(configuration);
      const state = await phoneState();
      if (
        currentOwner() !== owner ||
        state.generation !== generation ||
        JSON.stringify(draft(state.rows)) !== expected
      )
        return { message: stale };
      if (!state.syncConnected)
        return {
          message:
            'Saved on this phone. Turn on Sync and connect, then save again.',
        };
      const submissionId = crypto.randomUUID();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch('/api/mobile/editor', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Business-Editor': '1',
          },
          body: JSON.stringify({
            owner,
            kind: 'notification-preferences',
            submissionId,
            input: { configuration, version: base },
          }),
        });
        if (!response.ok) return failed;
        const reply = await response.json();
        if (
          currentOwner() !== owner ||
          reply?.ok !== true ||
          reply.owner !== owner ||
          reply.submissionId !== submissionId ||
          reply.version !== base + 1 ||
          !reply.configuration ||
          !same(configuration, reply.configuration)
        )
          return failed;
        version = base + 1;
        await persist(configuration, true);
        return { version, message: 'Preferences saved.' };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return failed;
    }
  }
  return {
    initial,
    version,
    conflict,
    submit,
    retain: (value: Snapshot['configuration']) => persist(value),
    discard: () => persist(initial, false, true),
  };
}
