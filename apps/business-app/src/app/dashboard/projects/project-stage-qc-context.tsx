'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectStageQcIndex,
  type ProjectStageQcIndex,
} from './project-stage-qc-model';
import type {
  ProjectStageQcAccess,
  ProjectStageQcPhoto,
  ProjectStageQcSource,
} from './project-stage-qc-types';

const Context = createContext<ProjectStageQcIndex | null>(null);
export function ProjectStageQcProvider({
  projectId,
  organizationId,
  access,
  sources,
  photos,
  reason,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectStageQcAccess | undefined;
  sources?: readonly ProjectStageQcSource[] | undefined;
  photos?: readonly ProjectStageQcPhoto[] | undefined;
  reason?: string | null | undefined;
  children?: ReactNode;
}) {
  const inventory = useMemo(
    () =>
      projectStageQcIndex({
        projectId,
        organizationId,
        access,
        sources,
        photos,
        reason,
      }),
    [projectId, organizationId, access, sources, photos, reason],
  );
  return <Context.Provider value={inventory}>{children}</Context.Provider>;
}
export function useProjectStageQcIndex() {
  return useContext(Context);
}
