'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectStageFieldIndex,
  type ProjectStageFieldIndex,
} from './project-stage-field-model';
import type {
  ProjectStageFieldAccess,
  ProjectStageFieldPhoto,
  ProjectStageFieldSource,
} from './project-stage-field-types';

const Context = createContext<ProjectStageFieldIndex | null>(null);
export function ProjectStageFieldProvider({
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
  access?: ProjectStageFieldAccess | undefined;
  sources?: readonly ProjectStageFieldSource[] | undefined;
  photos?: readonly ProjectStageFieldPhoto[] | undefined;
  reason?: string | null | undefined;
  children?: ReactNode;
}) {
  const inventory = useMemo(
    () =>
      projectStageFieldIndex({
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
export function useProjectStageFieldIndex() {
  return useContext(Context);
}
