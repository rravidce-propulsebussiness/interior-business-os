import type { ReactNode } from 'react';
import { UnifiedWorkspaceShell } from '../unified-workspace-shell';
import '../premium-page.css';

/** Company shell for Finance record and form routes that render their own main. */
export function FinanceRouteShell({ children }: { children: ReactNode }) {
  return (
    <UnifiedWorkspaceShell currentHref="/dashboard/finance">
      {children}
    </UnifiedWorkspaceShell>
  );
}
