import { z } from 'zod';
import { canAccess } from '@business-os/auth';
import { OwnerShell } from '../owner-shell';
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
import { operationsServices } from './service';
import { executionData } from './execution-data';
import { ExecutionView } from './execution-view';
import '../owner-dashboard.css';
export const dynamic = 'force-dynamic';
const projectIdSchema = z.uuid();
function label(raw: string) {
  return raw
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
function accountName(email: string) {
  return (
    (email.split('@')[0] ?? '')
      .split(/[._-]/)
      .filter(Boolean)
      .slice(0, 2)
      .map(label)
      .join(' ') || 'Company member'
  );
}
export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; query?: string; page?: string }>;
}) {
  const params = await searchParams;
  const s = await operationsServices('execution.view', true);
  const query = (params.query ?? '').trim().slice(0, 100);
  const page = Math.max(
    1,
    Math.min(10000, Math.floor(Number(params.page) || 1)),
  );
  const requestedId = params.project ?? '';
  const projectId = projectIdSchema.safeParse(requestedId).success
    ? requestedId
    : '';
  const has = (permission: string, moduleKey?: string) =>
    canAccess(s.context, {
      organizationId: s.context.organizationId,
      permission,
      ...(moduleKey ? { moduleKey } : {}),
    });

  const [organization, user, plans, projects, detail] = await Promise.all([
    s.repository.organization(s.context.organizationId),
    s.authorization.requireAuthenticatedUser(),
    s.repository.plans().catch(() => []),
    s.operations.options('projects', undefined, query, page),
    executionData(s, projectId),
  ]);
  if (!organization) throw new Error('Company workspace unavailable');
  const nav = ownerWorkspaceNavigation(s.context);
  const planName =
    plans.find((plan) => plan.id === organization.plan_id)?.name ??
    'Business plan';
  const userEmail = user.email ?? '';
  return (
    <OwnerShell
      companyName={organization.name}
      accountLabel={accountName(userEmail)}
      accountEmail={userEmail}
      planLabel={planName}
      navigation={nav}
      search={query}
      notificationsEnabled={has('notification.view')}
      currentHref="/dashboard/operations"
    >
      <ExecutionView
        projects={projects}
        detail={detail}
        page={page}
        query={query}
        requestedId={requestedId}
      />
    </OwnerShell>
  );
}
