'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  cutlistWriter,
  hasPhone,
  phoneOffline,
  phoneRows,
  storeCutlist,
  readLocalCutlists,
  localCutlistWriter,
  localCutlistPromoter,
  localCutlistParent,
} from '../phone-editor';
import { InteriorCutlistWorkspace } from './interior-cutlist-workspace';
import { interiorDraftSchema } from './interior-project-schema';
import type { InteriorDraft } from './interior-project';
import { openCutlistSetup } from './phone-cutlist-session';
import { openLocalCutlistSession } from './phone-cutlist-local';
import { useState, useEffect } from 'react';
import { saveInteriorProject } from './cutlist/actions';
import type { InteriorProjectChoice } from './interior-cutlist-workspace';
import type { CutlistBuildOptions } from './interior-cutlist';
export function InteriorNewProject({
  choices,
  defaults,
  initialChoice = '',
  bundledDraft,
}: {
  choices: InteriorProjectChoice[];
  defaults: CutlistBuildOptions;
  initialChoice?: string;
  bundledDraft?: string;
}) {
  const router = useRouter();
  const initial = choices.find((c) => c.id === initialChoice);
  const [choice, setChoice] = useState(initialChoice);
  const [name, setName] = useState(initial?.projectName || '');
  const [customer, setCustomer] = useState(
    initial?.customerName || initial?.leadName || '',
  );
  const [address, setAddress] = useState(initial?.address || '');
  const [setup, setSetup] = useState<ReturnType<
    typeof openCutlistSetup
  > | null>(null);
  function remember(
    change: Partial<Record<'name' | 'customer' | 'address' | 'choice', string>>,
  ) {
    if (!setup) return;
    const values = { name, customer, address, choice, ...change };
    void setup.save(values).catch(() => {
      setError('Draft not saved. Check storage and reopen saved changes.');
    });
  }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [local, setLocal] = useState<{
    key: string;
    document: InteriorDraft;
    session?: ReturnType<typeof openLocalCutlistSession>;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    remote: string;
    version: number;
  } | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [creationState, setCreationState] = useState('pending');
  const [workshop, setWorkshop] = useState(defaults);
  useEffect(() => {
    if (!hasPhone()) return;
    let mounted = true;
    const id =
      bundledDraft ?? location.hash.match(/^#local-([0-9a-f-]{36})$/)?.[1];
    const write = cutlistWriter();
    const localWrite = localCutlistWriter();
    const promote = localCutlistPromoter();
    void (bundledDraft !== undefined ? readLocalCutlists() : phoneRows())
      .then(async (rows) => {
        if (!mounted) return;
        const config = rows.find(
          (r) => r.kind === 'defaults' && r.state === 'draft',
        );
        if (
          bundledDraft === undefined &&
          !id &&
          !initialChoice &&
          phoneOffline()
        ) {
          const source = new URL(location.href).searchParams.get('source');
          const selected = choices.find((c) => c.id === source);
          if (selected) {
            setChoice(selected.id);
            setName(selected.projectName || '');
            setCustomer(selected.customerName || selected.leadName || '');
            setAddress(selected.address || '');
          }
        }
        if (config && phoneOffline())
          setWorkshop(config.input as CutlistBuildOptions);
        if (bundledDraft === '' && !local) {
          const session = openCutlistSetup(initialChoice, rows, write);
          const saved = session.initial;
          if (saved) {
            if (saved.choice && !choices.some((c) => c.id === saved.choice))
              throw Error('Unavailable project');
            setChoice(saved.choice);
            setName(saved.name);
            setCustomer(saved.customer);
            setAddress(saved.address);
          }
          setSetup(session);
        }
        if (!id || local) return;
        const r = rows.find((row) => row.kind === 'cutlist' && row.key === id);
        if (
          r?.remote &&
          r.state === 'done' &&
          !rows.some((row) => localCutlistParent(row) === id)
        ) {
          const href = '/dashboard/execution/cutlist/' + r.remote + '/cutlist';
          if (bundledDraft !== undefined) router.replace(href);
          else location.replace(href);
          return;
        }
        if (bundledDraft !== undefined) {
          const session = openLocalCutlistSession(
            id,
            rows,
            localWrite,
            promote,
          );
          await session.initialize();
          if (mounted) {
            setReceipt(session.receipt);
            setCreationState(session.state);
            setLocal({ key: id, document: session.initial, session });
          }
          return;
        }
        const draft = interiorDraftSchema.safeParse(r?.input.document);
        if (!draft.success) throw Error();
        setLocal({ key: id, document: draft.data });
      })
      .catch(() => {
        if (mounted && (id || bundledDraft === ''))
          setError('Unable to read this phone cutlist. Check saved changes.');
      });
    return () => {
      mounted = false;
    };
  }, [choices, initialChoice, bundledDraft, local, router]);
  if (bundledDraft === '' && !local && !setup && hasPhone())
    return <p role="status">{error || 'Checking saved project details…'}</p>;
  if (bundledDraft && !local) {
    if (!hasPhone() || error)
      return (
        <p role="alert">
          {error || 'Phone storage unavailable. Reopen saved changes.'}
        </p>
      );
    return <p role="status">Opening saved cutlist…</p>;
  }
  if (local)
    return (
      <>
        {local.session && (
          <section className="tenant-v2-panel" aria-label="Phone cutlist draft">
            <p>
              {receipt
                ? 'Project creation is confirmed. Your later cutlist changes are still saved separately on this phone.'
                : creationState === 'pending'
                  ? 'Project creation is queued. Unit controls and later cutlist changes are saved separately on this phone.'
                  : 'Project creation needs confirmation. Unit controls and later cutlist changes remain saved separately on this phone.'}
            </p>
            {receipt && (
              <button
                type="button"
                className="erp-button"
                disabled={promoting}
                onClick={async () => {
                  if (!local.session || promoting) return;
                  setPromoting(true);
                  setError('');
                  const originUrl = location.href;
                  try {
                    const moved = await local.session.promote();
                    if (location.href === originUrl)
                      router.replace(
                        '/dashboard/execution/cutlist/' +
                          moved.remote +
                          '/cutlist',
                      );
                    else
                      setError(
                        'Your draft is retained in the synced project. Open it from saved changes.',
                      );
                  } catch {
                    setError(
                      'Your phone draft is retained. Save any unfinished fields, sync the current project and review its version before continuing.',
                    );
                    setPromoting(false);
                  }
                }}
              >
                {promoting
                  ? 'Checking saved project…'
                  : 'Continue in synced project'}
              </button>
            )}
            {error && <p role="alert">{error}</p>}
          </section>
        )}
        <div inert={promoting}>
          <InteriorCutlistWorkspace
            canCreate={!promoting}
            projectChoices={choices}
            projectId={local.key}
            initialDraft={local.document}
            phoneDraft={local.session?.save}
            initialControls={local.session?.initialControls}
            companyDefaults={workshop}
            tool="cutlist"
            localProject
            onSave={async (document) => {
              if (local.session) {
                const saved = await local.session.saveDocument(document);
                setReceipt(saved);
                setCreationState(local.session.state);
                return {
                  ok: true,
                  message: saved
                    ? 'Draft saved on this phone. Continue in the synced project to review and submit these changes.'
                    : local.session.state === 'pending'
                      ? 'Draft saved on this phone. The original project creation remains queued for sync.'
                      : 'Draft saved on this phone. The original project creation still needs confirmation.',
                };
              }
              await storeCutlist(local.key, document);
              return {
                ok: true,
                message: 'Cutlist saved on this phone. Pending sync.',
              };
            }}
          />
        </div>
      </>
    );
  const source = choices.find((c) => c.id === choice);
  return (
    <main className="erp-page interior-hub">
      <header className="interior-hub-header">
        <div>
          <p className="interior-hub-eyebrow">Interior workspace</p>
          <h1>Create interior project</h1>
          <p>
            Create a separate project for your cabinets, cutlists and production
            schedules.
          </p>
        </div>
        <Link className="erp-button" href="/dashboard/execution/cutlist">
          Projects
        </Link>
      </header>
      <form
        className="interior-new-project-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setPending(true);
          setError('');
          try {
            const document: InteriorDraft = {
              projectName: name,
              selectedProjectId: choice,
              customerName: customer,
              leadName: source?.leadName || '',
              projectCode: source?.code || '',
              contactPhone: source?.phone || '',
              siteAddress: address,
              panels: [],
              buildOptions: workshop,
              boardKey: '2440x1220',
              allowRotation: true,
            };
            if (hasPhone() && phoneOffline()) {
              const originUrl = location.href;
              const key = setup
                ? await setup.create(document)
                : crypto.randomUUID();
              if (!setup) await storeCutlist(key, document);
              if (bundledDraft !== undefined) {
                if (location.href === originUrl)
                  router.replace(
                    '/dashboard/execution/cutlist/new#local-' + key,
                  );
                else setError('Cutlist saved. Open it from saved changes.');
                return;
              }
              history.replaceState(null, '', '#local-' + key);
              setLocal({ key, document });
              return;
            }
            const result = await saveInteriorProject({ document });
            if (!result.ok) {
              setError(result.message);
              return;
            }
            router.push(`/dashboard/execution/cutlist/${result.id}/cutlist`);
          } catch {
            setError('Project could not be created. Please retry.');
          } finally {
            setPending(false);
          }
        }}
      >
        <h2>Project details</h2>
        <label className="boq-stage-field">
          <span>Interior lead / project</span>
          <select
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value);
              const next = choices.find((c) => c.id === e.target.value);
              setName(next?.projectName || '');
              setCustomer(next?.customerName || next?.leadName || '');
              setAddress(next?.address || '');
              remember({
                choice: e.target.value,
                name: next?.projectName || '',
                customer: next?.customerName || next?.leadName || '',
                address: next?.address || '',
              });
            }}
          >
            <option value="">Independent workshop project</option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <small>
            Only active interior leads and interior projects are available.
          </small>
        </label>
        <label className="boq-stage-field">
          <span>Project name</span>
          <input
            value={name}
            maxLength={200}
            required
            onChange={(e) => {
              setName(e.target.value);
              remember({ name: e.target.value });
            }}
          />
        </label>
        <label className="boq-stage-field">
          <span>Customer</span>
          <input
            value={customer}
            maxLength={200}
            onChange={(e) => {
              setCustomer(e.target.value);
              remember({ customer: e.target.value });
            }}
          />
        </label>
        <label className="boq-stage-field">
          <span>Site address</span>
          <textarea
            value={address}
            maxLength={2000}
            onChange={(e) => {
              setAddress(e.target.value);
              remember({ address: e.target.value });
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="erp-button interior-hub-primary" disabled={pending}>
          {pending ? 'Creating…' : 'Create Project'}
        </button>
      </form>
    </main>
  );
}
