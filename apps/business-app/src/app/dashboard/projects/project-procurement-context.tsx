'use client';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectProcurementIndex,
  type ProjectProcurementIndex,
  type ProjectProcurementProviderProps,
} from './project-procurement-model';
const Context = createContext<ProjectProcurementIndex | null>(null);
export function ProjectProcurementProvider({
  children,
  ...props
}: ProjectProcurementProviderProps & { children?: ReactNode }) {
  const {
    projectId,
    organizationId,
    materialOrderPermissionAccess,
    materialOrderPermissionSource,
    materialOrderPermissionMembers,
    materialOrderPermissionReason,
    materialCashAccess,
    materialCashSources,
    materialCashPolicy,
    materialCashReason,
  } = props;
  const index = useMemo(
    () =>
      projectProcurementIndex({
        projectId,
        organizationId,
        materialOrderPermissionAccess,
        materialOrderPermissionSource,
        materialOrderPermissionMembers,
        materialOrderPermissionReason,
        materialCashAccess,
        materialCashSources,
        materialCashPolicy,
        materialCashReason,
      }),
    [
      projectId,
      organizationId,
      materialOrderPermissionAccess,
      materialOrderPermissionSource,
      materialOrderPermissionMembers,
      materialOrderPermissionReason,
      materialCashAccess,
      materialCashSources,
      materialCashPolicy,
      materialCashReason,
    ],
  );
  return <Context.Provider value={index}>{children}</Context.Provider>;
}
export function useProjectProcurementIndex() {
  return useContext(Context);
}
