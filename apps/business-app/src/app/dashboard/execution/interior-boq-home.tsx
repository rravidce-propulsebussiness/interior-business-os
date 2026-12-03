'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

type RecentProject = {
  id: string;
  name: string;
  customer: string;
  updatedAt: string;
};

type SavedCutlist = {
  key: string;
  projectId: string;
  projectName: string;
  customerName: string;
  panelCount: number;
  updatedAt: string;
};

const SAVED_CUTLISTS_KEY = 'business-os-interior-cutlist-projects-v1';

const actions = [
  {
    href: '/dashboard/execution/interior/new',
    icon: '＋',
    title: 'Create New Project',
    description:
      'Start a new interior project, add modules, quantities and generate BOQ & factory cutlist.',
  },
  {
    href: '/dashboard/execution/interior#prepared-cutlists',
    icon: '▱',
    title: 'Saved Projects',
    description:
      'View, search and manage your existing projects. Edit, duplicate or generate updated cutlists.',
  },
  {
    href: '/dashboard/crm/leads',
    icon: '♙',
    title: 'Customers & Leads',
    description: 'Manage customers, leads and project pipeline in one place.',
  },
  {
    href: '/dashboard/execution/interior#prepared-cutlists',
    icon: '↓',
    title: 'View / Download',
    description:
      'View or download project BOQ, cutlist and panel lists for site, factory or client sharing.',
  },
  {
    href: '/dashboard/projects',
    icon: '♲',
    title: 'Recycle Bin',
    description:
      'Access deleted projects, review details and restore them when needed.',
  },
  {
    href: '/dashboard/execution/cutlist/settings',
    icon: '⚙',
    title: 'Cutlist Settings',
    description:
      'Configure materials, panel sizes, edge bands, optimization rules and factory preferences.',
  },
] as const;

export function InteriorBoqHome({
  recentProjects,
}: {
  recentProjects: RecentProject[];
}) {
  const [savedCutlists, setSavedCutlists] = useState<SavedCutlist[]>([]);

  useEffect(() => {
    try {
      const saved = JSON.parse(
        window.localStorage.getItem(SAVED_CUTLISTS_KEY) || '[]',
      );
      if (Array.isArray(saved)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate browser-local prepared cutlists after SSR.
        setSavedCutlists(saved);
      }
    } catch {
      setSavedCutlists([]);
    }
  }, []);

  const preparedProjects = savedCutlists.length
    ? savedCutlists
    : recentProjects.map((project) => ({
        key: project.id,
        projectId: project.id,
        projectName: project.name,
        customerName: project.customer,
        panelCount: 0,
        updatedAt: project.updatedAt,
      }));

  return (
    <main className="erp-page interior-boq-home">
      <section
        className="interior-boq-home-hero"
        aria-labelledby="interior-boq-title"
      >
        <div className="interior-boq-home-home-link">
          <span aria-hidden="true">⌂</span>
          <span>Home</span>
        </div>
        <p className="boq-register-eyebrow">Interior module</p>
        <h1 id="interior-boq-title">Interior BOQ &amp; Factory Cutlist</h1>
        <p>Create · Manage · Generate Accurate Cutlists</p>
      </section>

      <section
        className="interior-boq-home-actions"
        aria-label="Interior BOQ actions"
      >
        {actions.map((action) => (
          <Link
            className="interior-boq-home-action"
            href={action.href}
            key={action.title}
          >
            <span className="interior-boq-home-action-icon" aria-hidden="true">
              {action.icon}
            </span>
            <span className="interior-boq-home-action-copy">
              <strong>{action.title}</strong>
              <small>{action.description}</small>
            </span>
            <b aria-hidden="true">→</b>
          </Link>
        ))}
      </section>

      <section
        className="interior-boq-home-recent"
        id="prepared-cutlists"
        aria-labelledby="recent-interior-projects"
      >
        <div className="interior-boq-home-section-heading">
          <h2 id="recent-interior-projects">Prepared Cutlists</h2>
          <Link href="/dashboard/execution/interior/new">
            New Interior Project →
          </Link>
        </div>
        {preparedProjects.length ? (
          <div
            className="interior-boq-home-projects"
            role="table"
            aria-label="Recent interior projects"
          >
            <div
              className="interior-boq-home-project-row interior-boq-home-project-header"
              role="row"
            >
              <span>Project Name</span>
              <span>Customer</span>
              <span>Panels</span>
              <span>Action</span>
            </div>
            {preparedProjects.map((project) => (
              <div
                className="interior-boq-home-project-row"
                role="row"
                key={project.key}
              >
                <strong>{project.projectName}</strong>
                <span>{project.customerName || 'Customer not linked'}</span>
                <span>{project.panelCount || '—'}</span>
                <Link
                  href={`/dashboard/execution/cutlist?project=${encodeURIComponent(project.projectId)}&saved=${encodeURIComponent(project.key)}`}
                >
                  Open →
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <div className="interior-boq-home-empty">
            No prepared cutlists yet. Start a new interior project and add its
            units to create the factory cutlist.
          </div>
        )}
      </section>
    </main>
  );
}
