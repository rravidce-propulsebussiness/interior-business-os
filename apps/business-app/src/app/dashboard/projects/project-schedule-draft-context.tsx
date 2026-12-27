'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type {
  ProjectScheduleAccess,
  ProjectScheduleSource,
  ProjectScheduleTarget,
} from './project-schedule-types';
import {
  projectScheduleIndex,
  selectProjectSchedule,
  type ProjectScheduleIndex,
} from './project-schedule-draft-model';

const ScheduleContext = createContext<ProjectScheduleIndex | null>(null);

/** The project supplies one source map; closed items perform no bridge reads. */
export function ProjectScheduleDraftProvider({
  projectId,
  organizationId,
  access,
  sources,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectScheduleAccess | undefined;
  sources?: readonly ProjectScheduleSource[] | undefined;
  children: ReactNode;
}) {
  const index = useMemo(
    () => projectScheduleIndex({ projectId, organizationId, access, sources }),
    [projectId, organizationId, access, sources],
  );
  return (
    <ScheduleContext.Provider value={index}>
      {children}
    </ScheduleContext.Provider>
  );
}

export function useProjectScheduleSource(
  target: Omit<ProjectScheduleTarget, 'version'>,
) {
  const index = useContext(ScheduleContext);
  const selection = selectProjectSchedule(index, target);
  return {
    selection,
    message: selection
      ? ''
      : index?.message ||
        'Current saved data does not authorize date editing for this item.',
  };
}
