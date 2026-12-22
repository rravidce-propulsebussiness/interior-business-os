import Link from 'next/link';
import type { InteriorSavedProject } from './interior-project';

const actions = [
  [
    '＋',
    'Create New Project',
    'Add an interior lead, units and prepare the factory cutlist.',
    '/dashboard/execution/cutlist/new',
  ],
  [
    '▱',
    'Saved Projects',
    'Open prepared interior cutlists and continue production.',
    '/dashboard/execution/cutlist#saved-projects',
  ],
  [
    '♙',
    'Customers & Leads',
    'Choose an active interior lead or project for a new cutlist.',
    '/dashboard/crm/leads',
  ],
  [
    '↓',
    'View / Download',
    'Open a saved cutlist to print labels, panels and board layouts.',
    '/dashboard/execution/cutlist#saved-projects',
  ],
  [
    '♲',
    'Recycle Bin',
    'Review removed interior cutlist projects.',
    '/dashboard/execution/cutlist/recycle-bin',
  ],
  [
    '⚙',
    'Cutlist Settings',
    'Configure clearances, materials, laminates and factory defaults.',
    '/dashboard/execution/cutlist/settings',
  ],
] as const;

export function InteriorBoqHome({
  projects,
  canCreate,
}: {
  projects: InteriorSavedProject[];
  canCreate: boolean;
}) {
  return (
    <main className="erp-page interior-boq-home">
      <span
        hidden
        data-phone-records={projects
          .map((p) => p.id + ':' + p.version)
          .join(',')}
      />
      <section
        className="interior-boq-home-hero"
        aria-labelledby="interior-boq-title"
      >
        <div className="interior-boq-home-home-link">
          <span aria-hidden="true">⌂</span>
          <span>Home</span>
        </div>
        <p className="boq-register-eyebrow">BOQ &amp; Estimating / Interior</p>
        <h1 id="interior-boq-title">Interior BOQ &amp; Factory Cutlist</h1>
        <p>Create · Manage · Generate Accurate Cutlists</p>
      </section>
      <section
        className="interior-boq-home-actions"
        aria-label="Interior BOQ actions"
      >
        {actions.map(
          ([icon, title, description, href]) =>
            (title !== 'Create New Project' || canCreate) && (
              <Link
                className="interior-boq-home-action"
                href={href}
                key={title}
              >
                <span
                  className="interior-boq-home-action-icon"
                  aria-hidden="true"
                >
                  {icon}
                </span>
                <span className="interior-boq-home-action-copy">
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <b aria-hidden="true">→</b>
              </Link>
            ),
        )}
      </section>
      <section
        className="interior-boq-home-recent"
        id="saved-projects"
        aria-labelledby="recent-interior-projects"
      >
        <div className="interior-boq-home-section-heading">
          <h2 id="recent-interior-projects">Prepared Cutlists</h2>
          <span>{projects.length} saved</span>
        </div>
        {projects.length ? (
          <div
            className="interior-boq-home-projects"
            role="table"
            aria-label="Prepared interior cutlists"
          >
            <div
              className="interior-boq-home-project-row interior-boq-home-project-header"
              role="row"
            >
              <span>Project</span>
              <span>Customer / lead</span>
              <span>Updated</span>
              <span>Action</span>
            </div>
            {projects.map((project) => (
              <div
                className="interior-boq-home-project-row"
                role="row"
                key={project.id}
              >
                <strong>{project.title || 'Interior project'}</strong>
                <span>
                  {project.document.customerName ||
                    project.document.leadName ||
                    'Customer not linked'}
                </span>
                <span>
                  {new Date(project.updated_at).toLocaleDateString('en-IN')}
                </span>
                <Link
                  href={`/dashboard/execution/cutlist/${project.id}/cutlist`}
                >
                  Open →
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <div className="interior-boq-home-empty">
            No interior projects saved yet. Create your first project to begin.
          </div>
        )}
      </section>
    </main>
  );
}
