'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { InteriorSavedProject } from './interior-project';
import { BOARD_SIZES, optimizeBoardLayout } from './board-optimizer';
import { DEFAULT_CUTLIST_OPTIONS } from './interior-cutlist';
export const INTERIOR_TOOLS = [
  ['projects', 'Projects'],
  ['cutlist', 'Cutlist'],
  ['hardware', 'Hardware'],
  ['boards', 'Board Layout'],
  ['labels', 'Labels'],
  ['settings', 'Settings'],
] as const;
export type InteriorTool =
  'cabinets' | 'cutlist' | 'hardware' | 'boards' | 'labels';
const base = '/dashboard/execution/cutlist';
export function InteriorNavigation({
  active = 'projects',
  projectId,
}: {
  active?: string;
  projectId?: string;
}) {
  return (
    <nav className="interior-hub-nav" aria-label="Interior workspace tools">
      {INTERIOR_TOOLS.map(([key, label]) => (
        <Link
          key={key}
          aria-current={active === key ? 'page' : undefined}
          href={
            key === 'settings'
              ? `${base}/settings`
              : key === 'projects'
                ? base
                : projectId
                  ? `${base}/${projectId}/${key}`
                  : `${base}/${key}`
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
function CabinetIllustration() {
  return (
    <svg
      viewBox="0 0 160 100"
      aria-hidden="true"
      className="interior-project-drawing"
    >
      <path
        d="M25 15h110v70H25z M25 15l8-7h110v70l-8 8 M80 15v70 M25 61h55 M52 61v24 M72 35v14 M88 35v14 M135 15l8-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M25 15h110v70H25z" fill="currentColor" opacity=".03" />
    </svg>
  );
}
export function InteriorWorkspaceHome({
  projects,
  canCreate,
  tool = 'projects',
}: {
  projects: InteriorSavedProject[];
  canCreate: boolean;
  tool?: string;
}) {
  const [search, setSearch] = useState('');
  const filtered = projects.filter((p) =>
    `${p.title} ${p.document.customerName} ${p.document.leadName} ${p.document.projectCode}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  // Board optimization is independent of the search input.
  const { statsByProject, totals } = useMemo(() => {
    const metrics = (p: InteriorSavedProject) => {
      const panels = p.document.panels || [];
      const options = p.document.buildOptions || DEFAULT_CUTLIST_OPTIONS;
      const board =
        BOARD_SIZES.find((b) => b.key === p.document.boardKey) ||
        BOARD_SIZES[0]!;
      return {
        panels: panels.reduce((sum, panel) => sum + panel.quantity, 0),
        boards: optimizeBoardLayout(
          panels,
          board,
          options.trimAllowance,
          options.sawKerf,
          p.document.allowRotation ?? true,
        ).length,
      };
    };
    const statsByProject = new Map(
      projects.map((project) => [project, metrics(project)] as const),
    );
    const totals = { panels: 0, boards: 0 };
    for (const stats of statsByProject.values()) {
      totals.panels += stats.panels;
      totals.boards += stats.boards;
    }
    return { statsByProject, totals };
  }, [projects]);
  const title = INTERIOR_TOOLS.find(([key]) => key === tool)?.[1];
  return (
    <main className="erp-page interior-hub">
      <header className="interior-hub-header">
        <div>
          <p className="interior-hub-eyebrow">
            BOQ &amp; Estimating / Interior
          </p>
          <h1>{tool === 'projects' ? 'Interior workspace' : title}</h1>
          <p>
            {tool === 'projects'
              ? 'Plan interiors. Prepare production. Track every project.'
              : `Choose a project to open its ${title?.toLowerCase()} page.`}
          </p>
        </div>
        <div className="interior-hub-actions">
          <Link className="erp-button" href={`${base}/settings`}>
            Settings
          </Link>
          {canCreate && (
            <Link
              className="erp-button interior-hub-primary"
              href={`${base}/new`}
            >
              ＋ New Project
            </Link>
          )}
        </div>
      </header>
      <InteriorNavigation active={tool} />
      <section
        className="interior-hub-metrics"
        aria-label="Interior project totals"
      >
        {[
          ['Total projects', projects.length],
          ['Total panels', totals.panels],
          ['Boards required', totals.boards],
        ].map(([label, value]) => (
          <article key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </section>
      <div className="interior-hub-section-heading">
        <h2>{tool === 'projects' ? 'Your projects' : `Projects · ${title}`}</h2>
        <label>
          <span className="sr-only">Search interior projects</span>
          <input
            type="search"
            placeholder="Search projects or customers"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      <section className="interior-project-grid" aria-label="Cutlist projects">
        {filtered.map((project) => {
          const stats = statsByProject.get(project)!;
          return (
            <article className="interior-project-card" key={project.id}>
              <div className="interior-project-card-top">
                <CabinetIllustration />
                <span className="interior-project-status">
                  {stats.panels ? 'In progress' : 'Draft'}
                </span>
              </div>
              <h3>{project.title}</h3>
              <p>
                {project.document.customerName ||
                  project.document.leadName ||
                  'Workshop project'}
              </p>
              <small>
                {project.document.projectCode || 'Interior cutlist project'}
              </small>
              <dl>
                <div>
                  <dt>Panels</dt>
                  <dd>{stats.panels}</dd>
                </div>
                <div>
                  <dt>Boards</dt>
                  <dd>{stats.boards}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>
                    {new Date(project.updated_at).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      timeZone: 'Asia/Kolkata',
                    })}
                  </dd>
                </div>
              </dl>
              <Link
                className="erp-button interior-hub-primary"
                href={`${base}/${project.id}/${tool === 'projects' ? 'cabinets' : tool}`}
              >
                {tool === 'projects' ? 'Open Project' : `Open ${title}`}
              </Link>
              <div className="interior-project-card-links">
                <Link href={`${base}/${project.id}/cutlist`}>Cutlist</Link>
                <Link href={`${base}/${project.id}/hardware`}>Hardware</Link>
                <Link href={`${base}/${project.id}/boards`}>Board Layout</Link>
              </div>
            </article>
          );
        })}
      </section>
      {!filtered.length && (
        <section className="interior-hub-empty">
          <h2>
            {search
              ? 'No matching projects'
              : 'Your first interior project starts here'}
          </h2>
          <p>
            {search
              ? 'Try another project or customer name.'
              : 'Create a project from an active interior lead, an interior project, or a workshop brief.'}
          </p>
          {canCreate && !search && (
            <Link
              className="erp-button interior-hub-primary"
              href={`${base}/new`}
            >
              New Project
            </Link>
          )}
        </section>
      )}
      <section className="interior-production-tools">
        <h2>Production tools</h2>
        <div>
          {[
            ['cutlist', 'Create Cutlist', 'Cabinet and panel schedules'],
            ['hardware', 'Hardware', 'Hinges, channels and fittings'],
            ['boards', 'Board Layout', 'Optimize sheets and reduce waste'],
            ['settings', 'Settings', 'Materials and factory clearances'],
          ].map(([key, label, description]) => (
            <Link
              key={key}
              href={
                key === 'cutlist' && canCreate
                  ? `${base}/new`
                  : `${base}/${key}`
              }
            >
              <strong>
                {key === 'cutlist' && !canCreate ? 'Cutlist' : label}
              </strong>
              <span>{description}</span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
