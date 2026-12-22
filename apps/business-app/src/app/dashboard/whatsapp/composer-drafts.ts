export type ComposerQuote = {
  id: string;
  direction: 'inbound' | 'outbound';
  type: string;
  body: string;
};
export type ComposerAttachment = { name: string; type: string; size: number };
export type ComposerDraft = {
  text: string;
  quote: ComposerQuote | null;
  attachment: ComposerAttachment | null;
  /** A transport was about to start. Reopening requires checking its outcome. */
  submission: string | null;
};
export type ComposerSnapshot = {
  selected: string;
  rows: Array<ComposerDraft & { number: string }>;
};
type Command = (
  action: 'composer_read' | 'composer_save',
  payload: Record<string, unknown>,
) => Promise<Record<string, unknown>>;
const number = /^[1-9][0-9]{7,14}$/;
const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const unavailable =
  'Draft storage was not confirmed. Keep this chat open and check phone storage before leaving.';

export function emptyComposerDraft(): ComposerDraft {
  return { text: '', quote: null, attachment: null, submission: null };
}
export function hasComposerDraft(value: ComposerDraft) {
  return Boolean(
    value.text || value.quote || value.attachment || value.submission,
  );
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error(unavailable);
  return value as Record<string, unknown>;
}
export function composerDraft(value: unknown): ComposerDraft {
  const source = object(value);
  if (typeof source.text !== 'string' || source.text.length > 4096)
    throw Error(unavailable);
  let quote: ComposerQuote | null = null;
  if (source.quote != null) {
    const row = object(source.quote);
    if (
      typeof row.id !== 'string' ||
      !id.test(row.id) ||
      !['inbound', 'outbound'].includes(String(row.direction)) ||
      typeof row.type !== 'string' ||
      !row.type ||
      row.type.length > 40 ||
      typeof row.body !== 'string'
    )
      throw Error(unavailable);
    quote = {
      id: row.id,
      direction: row.direction as ComposerQuote['direction'],
      type: row.type,
      body: row.body.slice(0, 4096),
    };
  }
  let attachment: ComposerAttachment | null = null;
  if (source.attachment != null) {
    const file = object(source.attachment);
    if (
      typeof file.name !== 'string' ||
      !file.name ||
      file.name.length > 255 ||
      typeof file.type !== 'string' ||
      file.type.length > 128 ||
      !Number.isSafeInteger(file.size) ||
      Number(file.size) < 0 ||
      Number(file.size) > 536870912
    )
      throw Error(unavailable);
    attachment = { name: file.name, type: file.type, size: Number(file.size) };
  }
  if (
    source.submission != null &&
    (typeof source.submission !== 'string' || !id.test(source.submission))
  )
    throw Error(unavailable);
  return {
    text: source.text,
    quote,
    attachment,
    submission: (source.submission as string | null | undefined) ?? null,
  };
}

/** Only native encrypted storage is used. Nothing is written to browser storage or sent to a provider. */
export function createComposerDraftStore(scope: string, command: Command) {
  let version = 0;
  let loading: Promise<ComposerSnapshot> | undefined;
  let serial = Promise.resolve();
  let failure: Error | undefined;
  function read() {
    return (loading ??= command('composer_read', { scope }).then((response) => {
      if (response.ok !== true) throw Error(unavailable);
      const state = object(response.state);
      if (
        !Number.isSafeInteger(state.version) ||
        Number(state.version) < 0 ||
        typeof state.selected !== 'string' ||
        (state.selected && !number.test(state.selected)) ||
        !Array.isArray(state.rows) ||
        state.rows.length > 80
      )
        throw Error(unavailable);
      const seen = new Set<string>();
      const rows = state.rows.map((value) => {
        const row = object(value);
        if (
          typeof row.number !== 'string' ||
          !number.test(row.number) ||
          seen.has(row.number)
        )
          throw Error(unavailable);
        seen.add(row.number);
        return { ...composerDraft(row), number: row.number };
      });
      version = Number(state.version);
      return { selected: state.selected, rows };
    }));
  }
  function write(change: Record<string, unknown>) {
    // Capture now, before any await: a later edit cannot change an earlier save.
    const patch = JSON.parse(JSON.stringify(change)) as Record<string, unknown>;
    const operation = crypto.randomUUID();
    const task = serial.then(async () => {
      if (failure) throw failure;
      await read();
      const response = await command('composer_save', {
        scope,
        version,
        operation,
        ...patch,
      });
      if (response.ok !== true || response.version !== version + 1)
        throw Error(unavailable);
      version += 1;
    });
    serial = task.catch((cause: unknown) => {
      // An uncertain native acknowledgement needs a fresh reader, never an overwrite.
      failure = cause instanceof Error ? cause : Error(unavailable);
    });
    return task;
  }
  return {
    read,
    save(recipient: string, draft: ComposerDraft) {
      if (!number.test(recipient)) return Promise.reject(Error(unavailable));
      try {
        return write({ number: recipient, draft: composerDraft(draft) });
      } catch (error) {
        return Promise.reject(error);
      }
    },
    select(selected: string) {
      if (selected && !number.test(selected))
        return Promise.reject(Error(unavailable));
      return write({ selected });
    },
  };
}

/** A slow native restore must never replace text entered since opening the page. */
export function recoverComposers(
  saved: ComposerSnapshot,
  touched: ReadonlySet<string>,
) {
  return saved.rows.filter((row) => !touched.has(row.number));
}
