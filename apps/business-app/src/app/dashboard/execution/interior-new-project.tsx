'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { saveInteriorProject } from './cutlist/actions';
import type { InteriorProjectChoice } from './interior-cutlist-workspace';
import type { CutlistBuildOptions } from './interior-cutlist';
export function InteriorNewProject({
  choices,
  defaults,
  initialChoice = '',
}: {
  choices: InteriorProjectChoice[];
  defaults: CutlistBuildOptions;
  initialChoice?: string;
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
            const result = await saveInteriorProject({
              document: {
                projectName: name,
                selectedProjectId: choice,
                customerName: customer,
                leadName: source?.leadName || '',
                projectCode: source?.code || '',
                contactPhone: source?.phone || '',
                siteAddress: address,
                panels: [],
                buildOptions: defaults,
                boardKey: '2440x1220',
                allowRotation: true,
              },
            });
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
