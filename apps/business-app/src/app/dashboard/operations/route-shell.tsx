import type { ReactNode } from 'react';
import { UnifiedWorkspaceShell } from '../unified-workspace-shell';
import '../premium-page.css';

/**
 * Company shell for the deeper Operations routes. The overview renders its
 * own OwnerShell; these routes keep their original content frame inside it.
 */
export function OperationsRouteShell({ children }: { children: ReactNode }) {
  return (
    <UnifiedWorkspaceShell currentHref="/dashboard/operations">
      <main id="main-content" tabIndex={-1} className="bos-page bos-scope">
        {children}
      </main>
    </UnifiedWorkspaceShell>
  );
}
