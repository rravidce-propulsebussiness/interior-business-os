'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  hasPhone,
  phoneOffline,
  phoneRows,
  storeCutlist,
} from '../phone-editor';
import { InteriorCutlistWorkspace } from './interior-cutlist-workspace';
import { interiorDraftSchema } from './interior-project-schema';
import type { InteriorDraft } from './interior-project';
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [local, setLocal] = useState<{
    key: string;
    document: InteriorDraft;
  } | null>(null);
  const [workshop, setWorkshop] = useState(defaults);
  useEffect(() => {
    if (!hasPhone()) return;
    let mounted = true;
    const id =
      bundledDraft ?? location.hash.match(/^#local-([0-9a-f-]{36})$/)?.[1];
    void phoneRows()
      .then((rows) => {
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
        if (!id || local) return;
        const r = rows.find((row) => row.kind === 'cutlist' && row.key === id);
        if (r?.remote && r.state === 'done') {
          const href = '/dashboard/execution/cutlist/' + r.remote + '/cutlist';
          if (bundledDraft !== undefined) router.replace(href);
          else location.replace(href);
          return;
        }
        const draft = interiorDraftSchema.safeParse(r?.input.document);
        if (!draft.success) throw Error();
        setLocal({ key: id, document: draft.data });
      })
      .catch(() => {
        if (mounted && id)
          setError('Unable to read this phone cutlist. Check saved changes.');
      });
    return () => {
      mounted = false;
    };
  }, [choices, initialChoice, bundledDraft, local, router]);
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
      <InteriorCutlistWorkspace
        canCreate
        projectChoices={choices}
        projectId={local.key}
        initialDraft={local.document}
        companyDefaults={workshop}
        tool="cutlist"
        localProject
        onSave={async (document) => {
          await storeCutlist(local.key, document);
          return {
            ok: true,
            message: 'Cutlist saved on this phone. Pending sync.',
          };
        }}
      />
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
              const key = crypto.randomUUID();
              await storeCutlist(key, document);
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
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="boq-stage-field">
          <span>Customer</span>
          <input
            value={customer}
            maxLength={200}
            onChange={(e) => setCustomer(e.target.value)}
          />
        </label>
        <label className="boq-stage-field">
          <span>Site address</span>
          <textarea
            value={address}
            maxLength={2000}
            onChange={(e) => setAddress(e.target.value)}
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
