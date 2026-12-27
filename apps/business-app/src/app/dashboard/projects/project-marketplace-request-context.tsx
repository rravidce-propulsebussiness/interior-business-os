'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  projectMarketplaceRequestIndex,
  type ProjectMarketplaceRequestIndex,
} from './project-marketplace-request-model';
import type {
  ProjectMarketplaceRequestAccess,
  ProjectMarketplaceRequestOffer,
  ProjectMarketplaceRequestSource,
} from './project-marketplace-request-types';

const Context = createContext<ProjectMarketplaceRequestIndex | null>(null);
export function ProjectMarketplaceRequestProvider({
  projectId,
  organizationId,
  access,
  sources,
  offers,
  reason,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectMarketplaceRequestAccess | undefined;
  sources?: readonly ProjectMarketplaceRequestSource[] | undefined;
  offers?: readonly ProjectMarketplaceRequestOffer[] | undefined;
  reason?: string | null | undefined;
  children?: ReactNode;
}) {
  const index = useMemo(
    () =>
      projectMarketplaceRequestIndex({
        projectId,
        organizationId,
        access,
        sources,
        offers,
        reason,
      }),
    [projectId, organizationId, access, sources, offers, reason],
  );
  return <Context.Provider value={index}>{children}</Context.Provider>;
}
export function useProjectMarketplaceRequestIndex() {
  return useContext(Context);
}
