'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { InteriorProjectChoice } from './interior-cutlist-workspace';

export function InteriorProjectPicker({
  choices,
}: {
  choices: readonly InteriorProjectChoice[];
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value
      ? choices.filter((choice) => choice.label.toLowerCase().includes(value))
      : choices;
  }, [choices, query]);

  return (
    <main className="erp-page interior-project-picker">
      <header className="interior-project-picker-heading">
        <div>
          <p className="boq-register-eyebrow">Interior BOQ / New project</p>
          <h1>Choose a customer or lead</h1>
          <p>
            Link the interior enquiry first, then add units and prepare its
            factory cutlist.
          </p>
        </div>
        <Link className="erp-button" href="/dashboard/execution/interior">
          ← Interior BOQ home
        </Link>
      </header>
      <div className="interior-project-picker-actions">
        <Link
          className="boq-guided-primary"
          href="/dashboard/crm/leads?view=add"
        >
          ＋ Create new lead
        </Link>
        <Link className="boq-stage-outline" href="/dashboard/crm/leads">
          Open leads
        </Link>
        <Link className="boq-stage-outline" href="/dashboard/projects">
          Open interior projects
        </Link>
      </div>
      <label className="boq-stage-field interior-project-picker-search">
        <span>Search interior customers or leads</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by project, customer, lead or code"
        />
      </label>
      <section
        className="interior-project-picker-list"
        aria-label="Interior project choices"
      >
        {filtered.length ? (
          filtered.map((choice) => (
            <article
              className="interior-project-picker-card"
              key={`${choice.kind}-${choice.id}`}
            >
              <div>
                <span>
                  {choice.kind === 'lead'
                    ? 'INTERIOR LEAD'
                    : 'INTERIOR PROJECT'}
                </span>
                <h2>{choice.projectName || choice.label}</h2>
                <p>
                  {choice.customerName ||
                    choice.leadName ||
                    'Customer not linked'}
                </p>
                <small>
                  {choice.code ||
                    choice.phone ||
                    choice.address ||
                    'Ready for cutlist preparation'}
                </small>
              </div>
              <Link
                className="boq-guided-primary"
                href={`/dashboard/execution/cutlist?project=${encodeURIComponent(choice.id)}`}
              >
                Link &amp; prepare cutlist →
              </Link>
            </article>
          ))
        ) : (
          <div className="interior-project-picker-empty">
            No interior customers or leads found. Create or classify an interior
            lead first.
          </div>
        )}
      </section>
    </main>
  );
}
