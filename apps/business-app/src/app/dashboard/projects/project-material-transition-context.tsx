'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectMaterialTransitionIndex,
  type ProjectMaterialTransitionIndex,
} from './project-material-transition-model';
import type {
  ProjectMaterialTransitionAccess,
  ProjectMaterialTransitionPolicy,
  ProjectMaterialTransitionSource,
} from './project-material-transition-types';

const Context = createContext<ProjectMaterialTransitionIndex | null>(null);
export function ProjectMaterialTransitionProvider({
  projectId,
  organizationId,
  access,
  sources,
  policy,
  reason,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectMaterialTransitionAccess | undefined;
  sources?: readonly ProjectMaterialTransitionSource[] | undefined;
  policy?: ProjectMaterialTransitionPolicy | null | undefined;
  reason?: string | null | undefined;
  children?: ReactNode;
}) {
  const index = useMemo(
    () =>
      projectMaterialTransitionIndex({
        projectId,
        organizationId,
        access,
        sources,
        policy,
        reason,
      }),
    [projectId, organizationId, access, sources, policy, reason],
  );
  return <Context.Provider value={index}>{children}</Context.Provider>;
}
export function useProjectMaterialTransitionIndex() {
  return useContext(Context);
}
