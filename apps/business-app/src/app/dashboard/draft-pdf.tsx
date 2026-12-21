'use client';
import { useSyncExternalStore } from 'react';
type Row = [string, string];
function bridge() {
  return (
    window as Window & {
      BusinessSyncSettings?: { postMessage: (data: string) => void };
    }
  ).BusinessSyncSettings;
}
const subscribe = () => () => {};
export function DraftPdf({
  title,
  rows,
}: {
  title: string;
  rows: () => Row[];
}) {
  const available = useSyncExternalStore(
    subscribe,
    () => Boolean(bridge()),
    () => false,
  );
  if (!available) return null;
  return (
    <button
      type="button"
      className="erp-button"
      onClick={() =>
        bridge()?.postMessage(JSON.stringify({ title, rows: rows() }))
      }
    >
      Save draft PDF
    </button>
  );
}
