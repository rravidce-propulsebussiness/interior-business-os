'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  RECYCLED_CUTLISTS_KEY,
  SAVED_CUTLISTS_KEY,
  type SavedCutlistRecord,
} from './interior-cutlist-storage';

function readRecords(key: string): SavedCutlistRecord[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function InteriorSavedCutlists({
  recycle = false,
  viewMode = false,
}: {
  recycle?: boolean;
  viewMode?: boolean;
}) {
  const [records, setRecords] = useState<SavedCutlistRecord[]>([]);
  const storageKey = recycle ? RECYCLED_CUTLISTS_KEY : SAVED_CUTLISTS_KEY;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate browser-local cutlist records after SSR.
    setRecords(readRecords(storageKey));
  }, [storageKey]);

  const moveToRecycle = (record: SavedCutlistRecord) => {
    const active = readRecords(SAVED_CUTLISTS_KEY).filter(
      (entry) => entry.key !== record.key,
    );
    const recycled = readRecords(RECYCLED_CUTLISTS_KEY).filter(
      (entry) => entry.key !== record.key,
    );
    const next = { ...record, deletedAt: new Date().toISOString() };
    window.localStorage.setItem(SAVED_CUTLISTS_KEY, JSON.stringify(active));
    window.localStorage.setItem(
      RECYCLED_CUTLISTS_KEY,
      JSON.stringify([next, ...recycled]),
    );
    setRecords(active.filter(() => !recycle));
  };

  const restore = (record: SavedCutlistRecord) => {
    const recycled = readRecords(RECYCLED_CUTLISTS_KEY).filter(
      (entry) => entry.key !== record.key,
    );
    const active = readRecords(SAVED_CUTLISTS_KEY).filter(
      (entry) => entry.key !== record.key,
    );
    const restored = { ...record };
    delete restored.deletedAt;
    window.localStorage.setItem(
      RECYCLED_CUTLISTS_KEY,
      JSON.stringify(recycled),
    );
    window.localStorage.setItem(
      SAVED_CUTLISTS_KEY,
      JSON.stringify([restored, ...active]),
    );
    setRecords(recycled);
  };

  const permanentlyDelete = (record: SavedCutlistRecord) => {
    window.localStorage.removeItem(
      `business-os-interior-cutlist-v1:${record.key}`,
    );
    const next = readRecords(RECYCLED_CUTLISTS_KEY).filter(
      (entry) => entry.key !== record.key,
    );
    window.localStorage.setItem(RECYCLED_CUTLISTS_KEY, JSON.stringify(next));
    setRecords(next);
  };

  return (
    <main className="erp-page interior-saved-cutlists">
      <header className="interior-saved-cutlists-heading">
        <div>
          <p className="boq-register-eyebrow">
            Interior BOQ /{' '}
            {recycle
              ? 'Recycle bin'
              : viewMode
                ? 'View & download'
                : 'Saved projects'}
          </p>
          <h1>
            {recycle
              ? 'Recycle Bin'
              : viewMode
                ? 'View / Download'
                : 'Prepared Cutlists'}
          </h1>
          <p>
            {recycle
              ? 'Restore a prepared cutlist or permanently remove it from this browser.'
              : 'Open the prepared factory cutlist directly. Construction projects stay outside this list.'}
          </p>
        </div>
        <Link className="erp-button" href="/dashboard/execution/interior">
          ← Interior BOQ home
        </Link>
      </header>
      <section
        className="interior-saved-cutlists-list"
        aria-label={recycle ? 'Recycled cutlists' : 'Prepared cutlists'}
      >
        {records.length ? (
          records.map((record) => (
            <article className="interior-saved-cutlist-card" key={record.key}>
              <div>
                <span>INTERIOR CUTLIST</span>
                <h2>{record.projectName || 'Interior project'}</h2>
                <p>{record.customerName || 'Customer not linked'}</p>
                <small>
                  {record.panelCount} panels ·{' '}
                  {new Date(record.updatedAt).toLocaleDateString('en-IN')}
                </small>
              </div>
              <div className="interior-saved-cutlist-actions">
                {!recycle && (
                  <Link
                    className="boq-guided-primary"
                    href={`/dashboard/execution/cutlist?project=${encodeURIComponent(record.projectId)}&saved=${encodeURIComponent(record.key)}#interior-step-cutlist`}
                  >
                    {viewMode ? 'Open & print →' : 'Open cutlist →'}
                  </Link>
                )}
                {recycle ? (
                  <>
                    <button
                      className="boq-stage-outline"
                      type="button"
                      onClick={() => restore(record)}
                    >
                      Restore
                    </button>
                    <button
                      className="boq-stage-outline danger"
                      type="button"
                      onClick={() => permanentlyDelete(record)}
                    >
                      Delete permanently
                    </button>
                  </>
                ) : (
                  <button
                    className="boq-stage-outline danger"
                    type="button"
                    onClick={() => moveToRecycle(record)}
                  >
                    Move to recycle bin
                  </button>
                )}
              </div>
            </article>
          ))
        ) : (
          <div className="interior-saved-cutlists-empty">
            {recycle
              ? 'Recycle Bin is empty.'
              : 'No prepared cutlists saved yet.'}
          </div>
        )}
      </section>
    </main>
  );
}
