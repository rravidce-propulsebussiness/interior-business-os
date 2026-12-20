type Input = Record<string, unknown>;
export type PhoneRow = {
  key: string;
  kind: 'boq' | 'quote' | 'sft' | 'bill';
  label: string;
  input: Input;
  state: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  error?: string;
  remote?: string;
  estimate?: Input;
  floors?: number;
};
type Store = { rows: PhoneRow[]; version: number };
type Bridge = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: string }) => void) | null;
};
type Device = Window & {
  BusinessEditorStore?: Bridge;
  businessPhoneOffline?: () => boolean;
};
export function phoneOffline() {
  return (
    typeof window !== 'undefined' &&
    (window as Device).businessPhoneOffline?.() === true
  );
}
export function hasPhone() {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as Device).BusinessEditorStore)
  );
}
function owner() {
  return document.querySelector<HTMLElement>('[data-editor-owner]')?.dataset
    .editorOwner;
}
const unavailable =
  'Phone storage unavailable. Connect once and reopen the dashboard.';
let transaction = Promise.resolve();
function access(update?: (rows: PhoneRow[]) => void): Promise<PhoneRow[]> {
  const account = owner();
  const run = transaction.then(async () => {
    const bridge = (window as Device).BusinessEditorStore;
    if (!bridge || !account || owner() !== account) throw Error(unavailable);
    const send = (change?: Store) =>
      new Promise<Store>((resolve, reject) => {
        const id = crypto.randomUUID();
        const timeout = window.setTimeout(
          () =>
            reject(Error('Save unconfirmed. Reopen to check before retrying.')),
          15000,
        );
        bridge.onmessage = (event) => {
          const result = JSON.parse(event.data);
          if (result.id !== id) return;
          window.clearTimeout(timeout);
          if (!result.ok || owner() !== account)
            reject(
              Error(
                'Could not confirm phone storage. Check available space and reopen the page.',
              ),
            );
          else resolve(result);
        };
        bridge.postMessage(JSON.stringify({ owner: account, id, ...change }));
      });
    const store = await send();
    if (update) {
      update(store.rows);
      await send({ version: store.version, rows: store.rows });
      window.dispatchEvent(new Event('phone-editor-updated'));
    }
    return store.rows;
  });
  transaction = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
export function phoneRows() {
  return hasPhone() ? access() : Promise.resolve([] as PhoneRow[]);
}
function writable(row: PhoneRow) {
  if (row.state === 'sending' || row.state === 'review')
    throw Error(
      row.error || 'Sync needs confirmation. Check the online record first.',
    );
}
export async function storeQuote(row: PhoneRow) {
  await access((rows) => {
    const old = rows.find((item) => item.key === row.key);
    if (old) {
      writable(old);
      if (old.state !== 'draft')
        throw Error('Already saved. Open Quotations to review this document.');
      Object.assign(old, row);
    } else rows.push(row);
  });
}
export async function storeEstimate(
  id: string,
  label: string,
  version: number,
  input: Input,
) {
  await access((rows) => {
    const old = rows.find((item) => item.key === id);
    if (old) writable(old);
    if (old?.kind === 'quote' && !old.remote) {
      old.estimate = input;
      old.state = 'pending';
      return;
    }
    const next: PhoneRow = {
      key: id,
      kind: 'sft',
      label,
      input: {
        id: old?.remote ?? id,
        version:
          old?.state === 'done'
            ? Math.max(version, Number(old.input.version))
            : (old?.input.version ?? version),
        input,
      },
      state: 'pending',
    };
    if (old) Object.assign(old, next);
    else rows.push(next);
  });
  if (!phoneOffline()) void syncEditors();
}
export async function storeBoq(input: Input) {
  const key = String(input.id || crypto.randomUUID());
  await access((rows) => {
    const old = rows.find((item) => item.key === key);
    if (old) writable(old);
    if (
      !old &&
      rows.some(
        (item) =>
          item.kind === 'boq' &&
          item.state !== 'done' &&
          item.input.projectId === input.projectId,
      )
    )
      throw Error('Open the pending BOQ for this project first.');
    const next: PhoneRow = {
      key,
      kind: 'boq',
      label: String(input.title),
      state: 'pending',
      input: {
        ...input,
        id: old ? old.input.id : input.id,
        version:
          old?.state === 'done' && old.remote === input.id
            ? Math.max(Number(input.version), Number(old.input.version))
            : old
              ? old.input.version
              : input.version,
      },
    };
    if (old) Object.assign(old, next);
    else rows.push(next);
  });
  if (!phoneOffline()) void syncEditors();
  return { ok: true, id: key, message: 'Saved on this phone. Pending sync.' };
}
export async function removeReviewed(key: string) {
  await access((rows) => {
    const index = rows.findIndex(
      (item) =>
        item.key === key && ['review', 'sending', 'draft'].includes(item.state),
    );
    if (index >= 0) rows.splice(index, 1);
  });
}
let running = false;
export async function syncEditors() {
  if (running || !hasPhone() || phoneOffline()) return;
  running = true;
  const account = owner();
  try {
    while (account && account === owner() && !phoneOffline()) {
      const item = (await access()).find((row) => row.state === 'pending');
      if (!item) break;
      // Persist the claim before transmitting. A lost response must never
      // replay a non-idempotent create on the next launch.
      const claimed = await access((rows) => {
        const current = rows.find((row) => row.key === item.key);
        if (current?.state !== 'pending') throw Error('Document changed');
        current.state = 'sending';
      });
      const row = claimed.find((r) => r.key === item.key)!;
      if (account !== owner()) break;
      let result: {
        ok?: boolean;
        id?: string;
        revisionId?: string;
        version?: number;
        message?: string;
      } = {};
      try {
        const response = await fetch('/api/mobile/editor', {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-Business-Editor': '1',
          },
          body: JSON.stringify({
            owner: account,
            kind: row.kind,
            input: row.input,
          }),
          signal: AbortSignal.timeout(45000),
        });
        if (response.ok || response.status === 422)
          result = await response.json();
        if ([401, 403].includes(response.status))
          result = {
            message:
              'Sign in with the original account and review this change.',
          };
      } catch {
        /* An interrupted reply leaves the durable copy for review. */
      }
      if (account !== owner()) break;
      await access((rows) => {
        const current = rows.find((r) => r.key === row.key);
        if (!current || current.state !== 'sending') return;
        const remote =
          row.kind === 'quote'
            ? result.revisionId
            : row.kind === 'boq'
              ? result.id
              : String(row.input.id);
        if (!result.ok || !remote) {
          current.state = 'review';
          current.error =
            result.message ||
            'Sync unconfirmed. Check the online record before retrying.';
          return;
        }
        current.remote = remote;
        if (row.kind === 'quote' && row.estimate) {
          current.kind = 'sft';
          current.input = { id: remote, version: 1, input: row.estimate };
          delete current.estimate;
          current.state = 'pending';
          return;
        }
        current.state = 'done';
        current.input = {
          id: remote,
          version: result.version ?? Number(row.input.version ?? 0) + 1,
        };
        const done = rows.filter((r) => r.state === 'done');
        for (const expired of done.slice(0, -10))
          rows.splice(rows.indexOf(expired), 1);
      });
    }
  } catch {
    /* The encrypted copy is retained for the next foreground check. */
  } finally {
    running = false;
  }
}

// Issuing a tax invoice is a separate, explicit online operation.
export async function storeBill(
  key: string,
  kind: 'sales_invoice' | 'purchase_bill',
  fields: Record<string, string>,
  state: Input,
) {
  await access((rows) => {
    const row: PhoneRow = {
      key,
      kind: 'bill',
      state: 'draft',
      label:
        (kind === 'sales_invoice' ? 'Sales invoice' : 'Supplier bill') +
        ' · ' +
        (fields.partyName || fields.date || 'Draft'),
      input: { kind, fields, state },
    };
    const old = rows.find((r) => r.key === key);
    if (!old) rows.push(row);
    else if (
      old.kind === 'bill' &&
      old.input.kind === kind &&
      old.state === 'draft'
    )
      Object.assign(old, row);
    else throw Error('Draft changed');
  });
}
