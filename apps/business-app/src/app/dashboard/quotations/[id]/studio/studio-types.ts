import type { ComponentProps } from 'react';
import type { CustomerDocument } from '@business-os/core/quotation-document';
import type { SftEstimateDetails } from '@business-os/core/sft-quotation';
import type { CustomBrandQuote } from '@business-os/core/custom-brand-quote';
import type { ConstructionRate } from '@business-os/database/construction-rates';
import type { ConstructionPackage } from '@business-os/database/construction-packages';
import type { QuotationPackage } from '@business-os/database/quotation-packages';
import type { ContractHandoffData } from '../../../finance/contract-handoff-types';
import type { OwnerShell } from '../../../owner-shell';

export type QuotationStudioPermissions = {
  view: boolean;
  edit: boolean;
  price: boolean;
  share: boolean;
  create: boolean;
  discount: boolean;
};
export type QuotationStudioActions = {
  customBrand: boolean;
  interiorLine: boolean;
  interiorPackage: boolean;
};
export type QuotationStudioQuery = {
  mode?: string | undefined;
  step?: string | undefined;
  package?: string | undefined;
  floors?: string | undefined;
};
export type QuotationStudioData = {
  organizationId: string;
  revisionId: string;
  quotationId: string;
  revisionVersion: number;
  revisionStatus: 'draft' | 'issued' | 'superseded' | 'cancelled';
  permissions: QuotationStudioPermissions;
  /** Older saved snapshots remain readable but cannot submit these actions. */
  quotationActions?: QuotationStudioActions;
  quoteNumber: string;
  revisionNumber: number;
  currency: string;
  industryKey: string;
  industryName: string;
  header: CustomerDocument['header'];
  lines: Array<{
    id: string;
    name: string;
    description: string;
    quantity: string;
    unit: string;
    rate: string;
    amount: string;
    optional: boolean;
  }>;
  total: string;
  previewHtml: string | null;
  conditions: {
    revision_id: string;
    version: number;
    terms: string;
    valid_until: string;
    customer_notes: string;
    internal_notes: string;
    discount: unknown;
  };
  existingSft: SftEstimateDetails | null;
  existingCustomQuote: CustomBrandQuote | null;
  rates: ConstructionRate[];
  packages: ConstructionPackage[];
  industryPackages: QuotationPackage[];
  companyPayments: unknown;
  projectId: string;
  isSalesProspect: boolean;
  contractHandoff: ContractHandoffData | null;
};
export type QuotationStudioWorkspace = {
  organizationId: string;
  userId: string;
  shell: Omit<ComponentProps<typeof OwnerShell>, 'children'>;
  data: QuotationStudioData;
};
