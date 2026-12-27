'use client';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  companySettingsIndex,
  type CompanySettingsIndex,
} from './company-settings-model';
import type {
  CompanySettingsAccess,
  CompanySettingsSource,
  CompanySettingsSourceIndex,
  CompanySettingsTemplate,
} from './company-settings-types';
const Context = createContext<CompanySettingsIndex | null>(null);
export function CompanySettingsProvider({
  organizationId,
  access,
  sources,
  sourceIndex,
  templates,
  reason,
  children,
}: {
  organizationId: string;
  access?: CompanySettingsAccess | undefined;
  sources?: readonly CompanySettingsSource[] | undefined;
  sourceIndex?: readonly CompanySettingsSourceIndex[] | undefined;
  templates?: readonly CompanySettingsTemplate[] | undefined;
  reason?: string | null | undefined;
  children?: ReactNode;
}) {
  const index = useMemo(
    () =>
      companySettingsIndex({
        organizationId,
        access,
        sources,
        sourceIndex,
        templates,
        reason,
      }),
    [organizationId, access, sources, sourceIndex, templates, reason],
  );
  return <Context.Provider value={index}>{children}</Context.Provider>;
}
export function useCompanySettingsIndex() {
  return useContext(Context);
}
