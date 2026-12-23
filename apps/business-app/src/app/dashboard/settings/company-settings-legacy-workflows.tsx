'use client';

import { useEffect, useRef, useState } from 'react';
import { phoneRows, type PhoneRow } from '../phone-editor';
import { ConstructionPaymentDefaults } from './construction-payment-defaults';
import { workflowPreparationRows } from './workflow-preparation';

/** Legacy raw drafts remain separate from versioned settings commands. Reading
 * never discards, normalizes or submits their original saved inputs. */
export function retainedSettingsWorkflow(row: PhoneRow) {
  if (
    row.kind !== 'workflow' ||
    row.state !== 'draft' ||
    row.input.localPreparation !== true ||
    typeof row.input.industry !== 'string' ||
    !/^[a-z][a-z0-9-]{0,59}$/.test(row.input.industry) ||
    ['constructor', 'prototype'].includes(row.input.industry)
  )
    return null;
  const parsed = workflowPreparationRows.safeParse(row.input.rows);
  return parsed.success
    ? { key: row.key, industry: row.input.industry, rows: parsed.data }
    : null;
}
export function CompanySettingsLegacyWorkflows() {
  const [rows, setRows] = useState<
    NonNullable<ReturnType<typeof retainedSettingsWorkflow>>[]
  >([]);
  const [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [message, setMessage] = useState('');
  const live = useRef(true),
    working = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = async () => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const saved = await phoneRows();
      const original = saved.filter(
        (row) =>
          row.kind === 'workflow' &&
          row.state === 'draft' &&
          row.input.localPreparation === true,
      );
      const parsed = original.map(retainedSettingsWorkflow);
      if (parsed.some((row) => row === null))
        throw Error(
          'An earlier workflow could not be displayed safely. Its original copy remains retained in phone saves.',
        );
      if (live.current) {
        setRows(parsed as NonNullable<(typeof parsed)[number]>[]);
        setLoaded(true);
      }
    } catch (error) {
      if (live.current) {
        setRows([]);
        setLoaded(false);
        setMessage(
          error instanceof Error
            ? error.message
            : 'Earlier workflow copies remain retained.',
        );
      }
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <details>
      <summary>Earlier workflow preparation</summary>
      <p>
        Review unfinished preparation from earlier app versions here. Keep this
        original copy while preparing any new change against the current
        settings source.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Find earlier workflow preparation
      </button>
      {loaded && !rows.length && (
        <p>
          No earlier workflow preparation is available under current access.
        </p>
      )}
      {rows.map((row) => (
        <article key={row.key}>
          <h4>Saved {row.industry} preparation</h4>
          <ConstructionPaymentDefaults
            canEdit={false}
            initial={{ [row.industry]: row.rows }}
            industries={[{ key: row.industry, name: row.industry }]}
          />
        </article>
      ))}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
