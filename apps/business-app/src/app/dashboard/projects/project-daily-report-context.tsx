'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectDailyReportIndex,
  type ProjectDailyReportIndex,
} from './project-daily-report-model';
import type {
  ProjectDailyReportAccess,
  ProjectDailyReportPolicy,
  ProjectDailyReportTarget,
} from './project-daily-report-types';

const Context = createContext<ProjectDailyReportIndex | null>(null);
export function ProjectDailyReportProvider({
  projectId,
  organizationId,
  access,
  target,
  policy,
  reason,
  projectTitle,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectDailyReportAccess | undefined;
  target?: ProjectDailyReportTarget | null | undefined;
  policy?: ProjectDailyReportPolicy | null | undefined;
  reason?: string | null | undefined;
  projectTitle?: string | null | undefined;
  children?: ReactNode;
}) {
  const inventory = useMemo(
    () =>
      projectDailyReportIndex({
        projectId,
        organizationId,
        access,
        target,
        policy,
        reason,
        projectTitle,
      }),
    [projectId, organizationId, access, target, policy, reason, projectTitle],
  );
  return <Context.Provider value={inventory}>{children}</Context.Provider>;
}
export function useProjectDailyReportIndex() {
  return useContext(Context);
}
