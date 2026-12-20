import { PhoneSync } from './phone-sync';
import { WhatsAppAlerts } from './whatsapp-alerts';
import type { ReactNode } from 'react';
import { activeOrganization } from '@business-os/auth/server';
import { DomainError } from '@business-os/shared';
import { canAccess } from '@business-os/auth';
import { LiveWorkspace } from './live-workspace';
import { redirect } from 'next/navigation';
import { CompanyNavigationProvider } from './company-navigation-provider';
import { ownerWorkspaceNavigation } from './owner-workspace-navigation';
import './dashboard-shared-theme.css';

export const dynamic = 'force-dynamic';

/**
 * One tenant-scoped navigation provider and one lightweight CSS scope.
 * display:contents preserves existing OwnerShell and page layout behavior.
 * Legacy routes with a direct <main> get premium controls without a second
 * sidebar. Public wildcard websites never enter this dashboard layout.
 */
export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  let context: Awaited<ReturnType<typeof activeOrganization>> = null;
  try {
    context = await activeOrganization();
  } catch (error) {
    // Expired/missing sessions go to sign in; provider outages and tenant
    // access errors must remain errors, not render an anonymous workspace.
    if (error instanceof DomainError && error.code === 'UNAUTHENTICATED')
      redirect('/login');
    throw error;
  }
  return (
    <CompanyNavigationProvider navigation={ownerWorkspaceNavigation(context)}>
      {context && (
        <LiveWorkspace
          key={`${context.organizationId}:${context.userId}`}
          organizationId={context.organizationId}
          userId={context.userId}
          access={{
            leads: canAccess(context, {
              organizationId: context.organizationId,
              permission: 'lead.view',
              moduleKey: 'crm',
            }),
            projects: canAccess(context, {
              organizationId: context.organizationId,
              permission: 'project.view',
              moduleKey: 'projects',
            }),
            notifications: canAccess(context, {
              organizationId: context.organizationId,
              permission: 'notification.view',
            }),
          }}
        />
      )}
      {context &&
        canAccess(context, {
          organizationId: context.organizationId,
          permission: 'automation.manage',
        }) && (
          <WhatsAppAlerts
            key={`alerts-${context.organizationId}-${context.userId}`}
          />
        )}
      <div
        className="dashboard-visual-root"
        data-editor-owner={
          context ? context.userId + ':' + context.organizationId : undefined
        }
      >
        {context && (
          <PhoneSync key={context.userId + ':' + context.organizationId} />
        )}
        {children}
      </div>
    </CompanyNavigationProvider>
  );
}
