'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import {
  useRealtimeRefresh,
  type RealtimeTable,
} from '../../lib/realtime-refresh';

type Access = { leads: boolean; projects: boolean; notifications: boolean };

export function workspaceRealtimeTables(
  pathname: string,
  organizationId: string,
  access: Access,
): RealtimeTable[] {
  const path = pathname.replace(/^\/[^/]+(?=\/dashboard(?:\/|$))/, '');
  const dashboard = path === '/dashboard';
  const leads =
    dashboard || /^\/dashboard\/(crm\/leads|meta-leads)(?:\/|$)/.test(path);
  const projects =
    dashboard ||
    /^\/dashboard\/(projects|project-management|operations|site-projects)(?:\/|$)/.test(
      path,
    );
  const notifications =
    dashboard || /^\/dashboard\/notifications(?:\/|$)/.test(path);
  const filter = `organization_id=eq.${organizationId}`;
  return [
    ...(leads && access.leads ? [{ table: 'leads', filter }] : []),
    ...(projects && access.projects
      ? ['projects', 'project_live_updates'].map((table) => ({ table, filter }))
      : []),
    ...(notifications && access.notifications
      ? [{ table: 'notifications', filter }]
      : []),
  ];
}

export function LiveWorkspace({
  organizationId,
  userId,
  access,
}: {
  organizationId: string;
  userId: string;
  access: Access;
}) {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const phone = window as Window & {
      BusinessSyncSettings?: unknown;
      __businessRefreshRoute?: () => void;
    };
    if (!phone.BusinessSyncSettings) return;
    const refresh = () => router.refresh();
    phone.__businessRefreshRoute = refresh;
    return () => {
      if (phone.__businessRefreshRoute === refresh)
        delete phone.__businessRefreshRoute;
    };
  }, [router]);
  const tables = workspaceRealtimeTables(
    pathname ?? '',
    organizationId,
    access,
  );
  useRealtimeRefresh({
    scope: tables.length ? `workspace-${organizationId}-${userId}` : '',
    tables,
    refresh: () => router.refresh(),
    debounceMs: 500,
    fallbackMs: 30000,
  });
  return null;
}
