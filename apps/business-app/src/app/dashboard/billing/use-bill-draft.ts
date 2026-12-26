'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  hasPhone,
  billRevision,
  phoneOffline,
  phoneRows,
  storeBill,
  readAttachment,
} from '../phone-editor';

const fields = [
  'partyName',
  'partyGstin',
  'partyAddress',
  'deliveryAddress',
  'number',
  'date',
  'dueDate',
  'notes',
];
export function useBillDraft<T extends Record<string, unknown>>(
  kind: 'sales_invoice' | 'purchase_bill',
  available: boolean,
  state: T,
  restore: (value: T) => void,
  bundledDraft?: string,
) {
  const key = useRef('');
  const revision = useRef<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const apply = useRef(restore);
  const bundled = bundledDraft !== undefined;
  const [offline, setOffline] = useState(bundled);
  const [blocked, setBlocked] = useState(Boolean(bundledDraft));
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    apply.current = restore;
  });
  useEffect(() => {
    if (!hasPhone()) return;
    let active = true;
    const update = () => setOffline(bundled || phoneOffline());
    update();
    window.addEventListener('business-network-changed', update);
    window.addEventListener('offline', update);
    window.addEventListener('online', update);
    const id =
      bundledDraft ?? location.hash.match(/^#bill-([a-f0-9-]{36})$/)?.[1];
    if (id && available && (!bundled || key.current !== id)) {
      queueMicrotask(() => {
        if (active) setLoading(true);
      });
      void phoneRows()
        .then(async (rows) => {
          if (!active) return;
          const row = rows.find(
            (r) => r.kind === 'bill' && r.key === id && r.input.kind === kind,
          );
          if (!row || row.state !== 'draft' || row.recovery) throw Error();
          if (row.file) {
            const blob = await readAttachment(row);
            if (!active) return;
            const input = form.current?.elements.namedItem('supplierBillFile');
            if (!(input instanceof HTMLInputElement)) throw Error();
            const transfer = new DataTransfer();
            transfer.items.add(blob);
            input.files = transfer.files;
          }
          const values = row.input.fields as Record<string, string>;
          apply.current(row.input.state as T);
          for (const name of fields) {
            const el = form.current?.elements.namedItem(name);
            if (
              (el instanceof HTMLInputElement ||
                el instanceof HTMLTextAreaElement) &&
              typeof values[name] === 'string'
            )
              el.value = values[name];
          }
          revision.current = billRevision(row);
          key.current = id;
          setBlocked(false);
          setMessage(
            'Phone draft. Check all details and any attachments before submitting online. Discard the phone copy after confirming the cloud save.',
          );
        })
        .catch(() => {
          if (active) setMessage('Could not open this phone draft.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
      window.removeEventListener('business-network-changed', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('online', update);
    };
  }, [kind, available, bundled, bundledDraft]);
  function submit(event: FormEvent<HTMLFormElement>) {
    if (bundled) {
      event.preventDefault();
      if (blocked || !hasPhone() || !phoneOffline()) return;
    }
    if (!hasPhone()) return;
    if (!phoneOffline()) {
      if (
        loading ||
        offline ||
        (key.current &&
          !window.confirm(
            'Submit this phone draft online? Check that it has not already been saved.',
          ))
      )
        event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!available || loading) {
      window.alert(
        'Open a new invoice or supplier bill to save a phone draft.',
      );
      return;
    }
    const originUrl = location.href;
    const data = new FormData(event.currentTarget);
    const file = data.get('supplierBillFile');
    if (file instanceof File && file.size > 8 * 1024 * 1024) {
      window.alert('Choose an attachment of up to 8 MB.');
      return;
    }
    const values = Object.fromEntries(
      fields.map((name) => [name, String(data.get(name) ?? '')]),
    );
    const id = (key.current ||= crypto.randomUUID());
    setLoading(true);
    void storeBill(
      id,
      kind,
      values,
      state,
      file instanceof File && file.size ? file : undefined,
      revision.current,
    )
      .then((nextVersion) => {
        revision.current = nextVersion;
        const text =
          'Draft saved on this phone. Review in Finance before issuing or posting online.';
        setMessage(text);
        if (bundled && !bundledDraft && location.href === originUrl) {
          window.dispatchEvent(
            new CustomEvent('business-route', {
              cancelable: true,
              detail: { replace: true, url: originUrl + '#bill-' + id },
            }),
          );
        } else if (!bundled) window.alert(text);
      })
      .catch((error: unknown) => {
        const text =
          error instanceof Error &&
          error.message.startsWith('This bill changed')
            ? error.message
            : 'Draft could not be saved. Keep this form open and check phone storage.';
        setMessage(text);
        if (!bundled) window.alert(text);
      })
      .finally(() => setLoading(false));
  }
  return {
    form: (node: HTMLFormElement | null) => {
      form.current = node;
    },
    submit,
    offline: offline && available,
    message,
    loading: loading || blocked,
  };
}
