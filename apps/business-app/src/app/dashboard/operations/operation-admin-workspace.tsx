'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { operationDefinitions } from '@business-os/core/operations-command';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  submitOperationAdmin,
  lookupOperationAdmin,
} from './operation-admin-actions';
import {
  operationAdminSession,
  type OperationAdminView,
  type OperationAdminHistory,
} from './operation-admin-native';
import {
  operationAdminContextSchema,
  operationAdminUuid,
  operationAdminSeed,
  operationAdminInput,
  operationAdminReferences,
  operationAdminReceiptMatches,
  operationAdminLink,
  parseOperationAdminRaw,
  type OperationAdminContext,
  type OperationAdminScope,
  type OperationAdminRaw,
  type OperationAdminCommand,
  type OperationAdminReceipt,
} from './operation-admin-model';
const statusLabel = {
  draft: 'Saved on this phone',
  pending: 'Saved on this phone · waiting for sync',
  sending: 'Delivery started · checking the original receipt',
  review: 'Original submission held for review',
  done: 'Confirmed by the exact original receipt',
  cancelled: 'Cancelled before delivery · original retained',
};
export function OperationAdminWorkspace({
  context,
  draftId = null,
}: {
  context: OperationAdminContext;
  draftId?: string | null;
}) {
  const checked = operationAdminContextSchema.safeParse(context);
  if (
    !checked.success ||
    (draftId !== null && !operationAdminUuid.safeParse(draftId).success)
  )
    return (
      <p role="alert">
        The complete administration source is unavailable. Reopen this form with
        current access.
      </p>
    );
  const scope = {
    operation: context.operation,
    recordId: context.target.recordId,
    projectId: context.projectId,
  };
  return (
    <section className="bos-stack" data-operation-admin={context.operation}>
      <header>
        <h1>{operationDefinitions[context.operation]!.label}</h1>
        <p>
          {context.target.recordId
            ? 'Review and update the selected record.'
            : 'Prepare a new administration record.'}
        </p>
      </header>
      {usesPhoneDraft() ? (
        <PhoneAdministration
          key={`${context.actorId}:${context.organizationId}:${context.operation}:${context.target.recordId}:${context.projectId}:${draftId}`}
          scope={scope}
          context={context}
          draftId={draftId}
        />
      ) : (
        <HostedAdministration
          key={`${context.actorId}:${context.organizationId}:${context.operation}:${context.target.source}`}
          context={context}
        />
      )}
      <Link
        className="bos-btn bos-btn-secondary"
        href="/dashboard/operations/administration-saved"
      >
        All saved administration originals
      </Link>
      <Link
        className="bos-btn bos-btn-secondary"
        href={
          '/dashboard/operations/' +
          operationDefinitions[context.operation]!.entity +
          (context.projectId ? '?project=' + context.projectId : '')
        }
      >
        Back to records
      </Link>
    </section>
  );
}
export function OperationAdminFields({
  context,
  values,
  disabled,
  onChange,
}: {
  context: OperationAdminContext;
  values: OperationAdminRaw;
  disabled: boolean;
  onChange: (v: OperationAdminRaw) => void;
}) {
  const fields = operationDefinitions[context.operation]!.fields;
  const change = (key: string, value: OperationAdminRaw[string]) =>
    onChange({ ...values, [key]: value });
  return (
    <fieldset disabled={disabled} className="bos-form-grid">
      {fields.map((f) => {
        const value = values[f.key];
        if (f.children) {
          const rows = value as {
            key: string;
            label: string;
            required: boolean;
          }[];
          return (
            <fieldset key={f.key} className="bos-stack">
              <legend>{f.label} *</legend>
              <p>
                Keys stay with each check. Use a unique lowercase key, for
                example site_ready.
              </p>
              {rows.map((row, i) => (
                <div
                  key={i}
                  className="bos-form-grid"
                  aria-label={`Checklist item ${i + 1}`}
                >
                  <label>
                    Key *
                    <input
                      value={row.key}
                      onChange={(e) =>
                        change(
                          f.key,
                          rows.map((x, n) =>
                            n === i ? { ...x, key: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    Check *
                    <input
                      value={row.label}
                      onChange={(e) =>
                        change(
                          f.key,
                          rows.map((x, n) =>
                            n === i ? { ...x, label: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={row.required}
                      onChange={(e) =>
                        change(
                          f.key,
                          rows.map((x, n) =>
                            n === i ? { ...x, required: e.target.checked } : x,
                          ),
                        )
                      }
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    className="bos-btn bos-btn-secondary"
                    onClick={() =>
                      change(
                        f.key,
                        rows.filter((_, n) => n !== i),
                      )
                    }
                  >
                    Remove item {i + 1}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="bos-btn bos-btn-secondary"
                disabled={rows.length >= 100}
                onClick={() =>
                  change(f.key, [
                    ...rows,
                    { key: '', label: '', required: false },
                  ])
                }
              >
                Add checklist item
              </button>
            </fieldset>
          );
        }
        if (f.type === 'boolean')
          return (
            <label key={f.key}>
              <input
                type="checkbox"
                checked={value === true}
                onChange={(e) => change(f.key, e.target.checked)}
              />
              {f.label}
            </label>
          );
        const options = f.reference
          ? context.choices[f.reference as keyof typeof context.choices]
          : null;
        if (options || f.options)
          return (
            <label key={f.key}>
              {f.label}
              {f.required ? ' *' : ''}
              <select
                value={String(value)}
                disabled={
                  (f.key === 'project_id' && context.projectId !== null) ||
                  (context.operation === 'save_inventory_locations' &&
                    context.record !== null &&
                    context.access.locationIdentityEditable !== true &&
                    ['kind', 'site_project_id'].includes(f.key))
                }
                onChange={(e) => change(f.key, e.target.value)}
              >
                <option value="">
                  {f.required
                    ? 'Choose ' + f.label.toLowerCase()
                    : 'No selection'}
                </option>
                {options?.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
                {f.options?.map((q) => (
                  <option key={q} value={q}>
                    {q.replaceAll('_', ' ')}
                  </option>
                ))}
                {value !== '' &&
                  !(
                    options?.some((q) => q.id === value) ||
                    f.options?.includes(String(value))
                  ) && (
                    <option value={String(value)}>
                      Saved selection currently unavailable
                    </option>
                  )}
              </select>
            </label>
          );
        return (
          <label key={f.key}>
            {f.label}
            {f.required ? ' *' : ''}
            {f.type === 'textarea' ? (
              <textarea
                value={String(value)}
                onChange={(e) => change(f.key, e.target.value)}
              />
            ) : (
              <input
                value={String(value)}
                onChange={(e) => change(f.key, e.target.value)}
              />
            )}
          </label>
        );
      })}
    </fieldset>
  );
}
function RawRecord({ value, label }: { value: unknown; label: string }) {
  return (
    <details>
      <summary>{label}</summary>
      <pre className="whitespace-pre-wrap break-words">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
function PhoneAdministration({
  scope,
  context,
  draftId,
}: {
  scope: OperationAdminScope;
  context: OperationAdminContext;
  draftId: string | null;
}) {
  const router = useRouter(),
    [history, setHistory] = useState<OperationAdminHistory | null>(null),
    [error, setError] = useState('');
  const [view, setView] = useState<OperationAdminView | null>(null),
    [raw, setRaw] = useState<OperationAdminRaw | null>(null),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(0);
  const session = useRef<ReturnType<typeof operationAdminSession> | null>(null),
    alive = useRef(true),
    rawRef = useRef<OperationAdminRaw | null>(null);
  useEffect(() => {
    alive.current = true;
    let active = true;
    const s = operationAdminSession(
      scope,
      draftId ?? crypto.randomUUID(),
      `${context.actorId}:${context.organizationId}`,
    );
    session.current = s;
    const load = async () => {
      try {
        if (draftId) {
          let v = await s.read();
          if (v.original === null)
            v = await s.save(operationAdminSeed(v.current));
          if (!active) return;
          setView(v);
          rawRef.current = v.original!.values;
          setRaw(v.original!.values);
        }
        const h = await s.history();
        if (active) setHistory(h);
      } catch (e) {
        if (active) setError(message(e));
      }
    };
    void load();
    return () => {
      active = false;
      alive.current = false;
    };
    // The identity stays pinned until navigation selects another original.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const receive = (v: OperationAdminView) => {
    if (alive.current) setView(v);
  };
  const change = (values: OperationAdminRaw) => {
    rawRef.current = values;
    setRaw(values);
    setSaving((n) => n + 1);
    setError('');
    const s = session.current;
    if (!s) {
      setError('Reopen the saved preparation.');
      setSaving((n) => n - 1);
      return;
    }
    try {
      void s
        .save(values)
        .then(receive)
        .catch((e) => {
          if (alive.current) setError(message(e));
        })
        .finally(() => {
          if (alive.current) setSaving((n) => n - 1);
        });
    } catch (e) {
      setError(message(e));
      setSaving((n) => n - 1);
    }
  };
  const action = async (
    kind: 'read' | 'review' | 'cancel' | 'submit' | 'checkReceipt',
  ) => {
    const s = session.current;
    if (!s) return;
    setBusy(true);
    setError('');
    try {
      if (kind === 'submit' && rawRef.current)
        receive(await s.save(rawRef.current));
      const v = await s[kind]();
      receive(v);
      if (kind === 'read') {
        rawRef.current = v.original?.values ?? operationAdminSeed(v.current);
        setRaw(rawRef.current);
      }
      setHistory(await s.history());
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const more = async () => {
    if (!session.current || !history?.next) return;
    try {
      const p = await session.current.history(history.next);
      setHistory({ items: [...history.items, ...p.items], next: p.next });
    } catch (e) {
      setError(message(e));
    }
  };
  const original = view?.original,
    status = original?.status;
  return (
    <div className="bos-stack">
      {error && (
        <p role="alert">
          {error} Your last confirmed saved original remains on this phone.
        </p>
      )}
      {!draftId && (
        <>
          <p>
            Each preparation keeps its own raw fields, reviewed source and
            submission history on this phone.
          </p>
          <button
            type="button"
            className="bos-btn bos-btn-primary"
            onClick={() =>
              router.push(operationAdminLink(scope, crypto.randomUUID()))
            }
          >
            Prepare new form
          </button>
        </>
      )}
      {draftId && !view && <p role="status">Opening the saved preparation…</p>}
      {view && raw && (
        <>
          <p role="status">
            {saving
              ? 'Saving raw fields on this phone…'
              : status
                ? statusLabel[status]
                : 'Preparing the form…'}
          </p>
          {original?.message && <p role="status">{original.message}</p>}
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void action('submit');
            }}
          >
            <OperationAdminFields
              context={view.current}
              values={raw}
              disabled={busy || !view.canSave}
              onChange={change}
            />
            {view.canSave && (
              <p>
                Incomplete fields are retained. Submission requires a complete
                form and the reviewed current source. Empty optional text clears
                that text. An empty site-project selection clears the site link;
                used location identities stay fixed.
              </p>
            )}
            {view.canReview && (
              <section aria-label="Administration source review">
                <p>
                  The current record, choices or permissions changed. Your raw
                  fields are still saved against the original source. Compare
                  both before accepting the current source.
                </p>
                <RawRecord
                  label="Original reviewed source"
                  value={original?.source}
                />
                <RawRecord label="Current source" value={view.current} />
                <button
                  type="button"
                  className="bos-btn bos-btn-secondary"
                  disabled={busy || saving > 0}
                  onClick={() => void action('review')}
                >
                  Accept current source and keep my fields
                </button>
              </section>
            )}
            <div className="bos-inline-actions">
              {view.canSubmit && (
                <button
                  type="submit"
                  className="bos-btn bos-btn-primary"
                  disabled={busy || saving > 0}
                >
                  Save administration change
                </button>
              )}
              {view.canCancel && (
                <button
                  type="button"
                  className="bos-btn bos-btn-secondary"
                  disabled={busy || saving > 0}
                  onClick={() => void action('cancel')}
                >
                  Cancel unsent preparation
                </button>
              )}
              {view.canCheckReceipt && (
                <button
                  type="button"
                  className="bos-btn bos-btn-secondary"
                  disabled={busy}
                  onClick={() => void action('checkReceipt')}
                >
                  Check original receipt
                </button>
              )}
              <button
                type="button"
                className="bos-btn bos-btn-secondary"
                disabled={busy || saving > 0}
                onClick={() => void action('read')}
              >
                Reopen saved status
              </button>
            </div>
          </form>
          {status === 'cancelled' && (
            <button
              type="button"
              className="bos-btn bos-btn-secondary"
              disabled={busy || saving > 0}
              onClick={async () => {
                if (!session.current) return;
                setBusy(true);
                try {
                  const replacement = await session.current.replace();
                  router.push(operationAdminLink(scope, replacement));
                } catch (e) {
                  setError(message(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Prepare replacement with these fields
            </button>
          )}
          {original && (
            <>
              <RawRecord
                label="Retained original fields and source"
                value={original}
              />
              {status === 'done' && (
                <p>
                  The original submission is confirmed. Later record changes do
                  not rewrite this receipt.
                </p>
              )}
            </>
          )}
          <Link href={operationAdminLink(scope)}>
            Saved preparations and history
          </Link>
        </>
      )}
      <section aria-label="Saved administration history">
        <h2>Saved preparations and history</h2>
        {history ? (
          history.items.length ? (
            <ul>
              {history.items.map((item) => (
                <li key={item.draftId}>
                  <Link href={operationAdminLink(scope, item.draftId)}>
                    {statusLabel[item.status]} ·{' '}
                    {new Date(item.created).toLocaleString()} ·{' '}
                    {item.draftId.slice(0, 8)}
                  </Link>
                  {item.submissionId && (
                    <span> · Original submission {item.submissionId}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>No saved preparations for this action and record.</p>
          )
        ) : (
          <p>Loading saved history…</p>
        )}
        {history?.next && (
          <button
            type="button"
            className="bos-btn bos-btn-secondary"
            onClick={() => void more()}
          >
            More saved preparations
          </button>
        )}
      </section>
    </div>
  );
}
function message(e: unknown) {
  return e instanceof Error ? e.message : 'Administration change needs review.';
}
function HostedAdministration({ context }: { context: OperationAdminContext }) {
  const [raw, setRaw] = useState(() => operationAdminSeed(context)),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [original, setOriginal] = useState<{
      command: OperationAdminCommand;
      id: string;
    } | null>(null),
    [receipt, setReceipt] = useState<OperationAdminReceipt | null>(null);
  const send = async () => {
    if (busy || receipt) return;
    setBusy(true);
    setError('');
    try {
      let saved = original;
      if (!saved) {
        const command = {
          operation: context.operation,
          projectId: context.projectId,
          target: context.target,
          values: parseOperationAdminRaw(context.operation, raw),
        };
        operationAdminInput(command);
        operationAdminReferences(context, command.values);
        saved = { command, id: crypto.randomUUID() };
        setOriginal(saved);
      }
      const response = await (
        original ? lookupOperationAdmin : submitOperationAdmin
      )(saved.command, saved.id);
      if (
        !operationAdminReceiptMatches(
          response,
          saved.command,
          saved.id,
          `${context.actorId}:${context.organizationId}`,
        )
      )
        throw Error(
          'The exact original receipt is not confirmed. Keep this form open and check the original receipt.',
        );
      setReceipt(response);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="bos-stack"
    >
      <OperationAdminFields
        context={context}
        values={raw}
        disabled={busy || original !== null || !context.access.submit}
        onChange={setRaw}
      />
      {error && <p role="alert">{error}</p>}
      {receipt ? (
        <>
          <p role="status">
            Confirmed by the exact original receipt. Record version{' '}
            {receipt.result.version}.
          </p>
          <RawRecord label="Original receipt" value={receipt} />
        </>
      ) : (
        <button
          type="submit"
          className="bos-btn bos-btn-primary"
          disabled={busy || (!context.access.submit && !original)}
        >
          {busy
            ? 'Checking the original submission…'
            : original
              ? 'Check original receipt'
              : 'Save administration change'}
        </button>
      )}
      {original && (
        <RawRecord
          label="Original submitted fields and source identity"
          value={original}
        />
      )}
    </form>
  );
}
