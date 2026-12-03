import Link from 'next/link';
import { EmptyState, PremiumIcon } from '../premium-page';

/** Shown by the project-scoped Operations views when no ?project= is given. */
export function ProjectRequired({ view }: { view: string }) {
  return (
    <div className="bos-panel">
      <EmptyState
        icon="building"
        title="Select a project first."
        description={`${view} works on one project at a time. Open it with a project selected.`}
        action={
          <Link className="bos-btn bos-btn-primary" href="/dashboard/projects">
            <PremiumIcon name="arrow" size={16} />
            Go to projects
          </Link>
        }
      />
    </div>
  );
}
