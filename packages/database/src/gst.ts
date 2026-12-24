import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError } from '@business-os/shared';
import type { Database } from './generated/database.types';
import type {
  GstItcEligibility,
  GstExemptionCode,
  GstTaxTreatment,
  Gstr2bStatus,
} from './gst-compliance';

export type GstBusinessProfile = {
  legalName: string;
  address: string;
  stateCode: string;
  gstin: string | null;
  authorizedSignatory: string;
};
export type GstLine = {
  description: string;
  hsnSac: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  gstRate: number;
  taxable?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  total?: number;
};
export type GstDocumentInput = {
  id?: string;
  version?: number;
  kind: 'sales_invoice' | 'purchase_bill';
  number?: string;
  documentType: 'tax_invoice' | 'bill_of_supply' | 'commercial_invoice';
  date: string;
  dueDate: string | null;
  partyName: string;
  partyAddress: string;
  partyGstin: string;
  partyState: string;
  placeOfSupply: string;
  deliveryAddress: string;
  reverseCharge: boolean;
  notes: string;
  lines: GstLine[];
  marketplaceOrderId?: string;
  taxTreatment?: GstTaxTreatment;
  itcEligibility?: GstItcEligibility;
  exemptionCode?: GstExemptionCode;
};
export type GstDocumentRow = {
  id: string;
  organizationId: string;
  kind: 'sales_invoice' | 'purchase_bill';
  status: 'draft' | 'issued' | 'recorded';
  number: string | null;
  date: string;
  partyName: string;
  total: number;
  version: number;
  cgst: number;
  sgst: number;
  igst: number;
  createdAt: string;
};
export type GstDocument = Omit<
  GstDocumentInput,
  'partyGstin' | 'marketplaceOrderId'
> & {
  id: string;
  status: GstDocumentRow['status'];
  partyGstin: string | null;
  marketplaceOrderId: string | null;
  number: string | null;
  version: number;
  subtotal: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  isOwner: boolean;
  snapshot: Record<string, unknown> | null;
  taxTreatment: GstTaxTreatment;
  itcEligibility: GstItcEligibility;
  exemptionCode: GstExemptionCode | null;
  exemptionConfirmedAt: string | null;
  gstr2bStatus: Gstr2bStatus;
  gstr2bPeriod: string | null;
  itcPeriod: string | null;
};
export type GstSummary = {
  organizations: number;
  configured: number;
  gstRegistered: number;
  issuedInvoices: number;
  purchaseBills: number;
};

export type GstStageInvoiceOption = {
  leadId: string;
  leadNumber: string;
  leadName: string;
  projectId: string;
  convertedProjectId: string | null;
  projectName: string;
  projectType: string;
  serviceType: string | null;
  customerId: string;
  clientName: string;
  clientGstin: string | null;
  billingAddress: Record<string, unknown> | null;
  revisionId: string;
  quotationId: string;
  quoteNumber: string;
  terms: string;
  totals: Record<string, unknown>;
};
export type GstStageInvoiceContext = {
  leadId: string;
  revisionId: string;
  stageNumber: number;
  stageBaseAmount: number;
  projectId: string | null;
};

export function createGstRepository(client: SupabaseClient<Database>) {
  const rpc = (
    client.rpc as unknown as (
      name: string,
      args?: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { code?: string } | null }>
  ).bind(client);
  async function invoke<T>(
    name: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const result = await rpc(name, args);
    if (result.error) {
      const code = result.error.code;
      throw new DomainError(
        code === '42501'
          ? 'FORBIDDEN'
          : code === '23505' || code === '40001'
            ? 'CONFLICT'
            : ['22023', '22P02', '23514', '23503'].includes(code ?? '')
              ? 'VALIDATION_FAILED'
              : 'INTERNAL_ERROR',
      );
    }
    return result.data as T;
  }
  return {
    profile: (organizationId: string) =>
      invoke<GstBusinessProfile | null>('gst_profile_read', {
        p_org: organizationId,
      }),
    saveProfile: (organizationId: string, input: GstBusinessProfile) =>
      invoke<void>('gst_profile_save', {
        p_org: organizationId,
        p_input: input,
      }),
    saveDocument: (organizationId: string, input: GstDocumentInput) =>
      invoke<string>('gst_document_save', {
        p_org: organizationId,
        p_input: input,
      }),
    finalize: (organizationId: string, id: string, version: number) =>
      invoke<string>('gst_document_finalize', {
        p_org: organizationId,
        p_id: id,
        p_version: version,
      }),
    list: (
      organizationId: string,
      kind: 'all' | 'sales_invoice' | 'purchase_bill' | 'incoming',
    ) =>
      invoke<GstDocumentRow[]>('gst_documents', {
        p_org: organizationId,
        p_kind: kind,
      }),
    document: (organizationId: string, id: string) =>
      invoke<GstDocument>('gst_document', { p_org: organizationId, p_id: id }),
    invoiceCustomers: (organizationId: string) =>
      invoke<
        {
          id: string;
          display_name: string;
          legal_name: string | null;
          phone: string | null;
          email: string | null;
          tax_identifier: string | null;
          billing_address: unknown;
          won_lead_id: string | null;
          won_lead_number: string | null;
          selection_source: 'customer' | 'won_lead';
        }[]
      >('gst_invoice_customer_options', { p_org: organizationId }),
    wonLeadInvoiceContext: (organizationId: string, invoiceId: string) =>
      invoke<string | null>('gst_won_lead_invoice_context', {
        p_org: organizationId,
        p_invoice: invoiceId,
      }),
    saveWonLeadDocument: (
      organizationId: string,
      input: GstDocumentInput,
      leadId: string,
    ) =>
      invoke<string>('gst_won_lead_invoice_save', {
        p_org: organizationId,
        p_input: input,
        p_lead: leadId,
      }),
    customerContext: (organizationId: string, invoiceId: string) =>
      invoke<string | null>('gst_customer_invoice_context', {
        p_org: organizationId,
        p_invoice: invoiceId,
      }),
    saveCustomerDocument: (
      organizationId: string,
      input: GstDocumentInput,
      customerId: string | null,
    ) =>
      invoke<string>('gst_customer_invoice_save', {
        p_org: organizationId,
        p_input: input,
        p_customer: customerId,
      }),
    stageOptions: (organizationId: string) =>
      invoke<GstStageInvoiceOption[]>('gst_stage_invoice_options', {
        p_org: organizationId,
      }),
    stageContext: (organizationId: string, invoiceId: string) =>
      invoke<GstStageInvoiceContext | null>('gst_stage_invoice_context', {
        p_org: organizationId,
        p_invoice: invoiceId,
      }),
    saveStageDocument: (
      organizationId: string,
      input: GstDocumentInput,
      leadId: string,
      revisionId: string,
      stageNumber: number,
    ) =>
      invoke<string>('gst_stage_invoice_save', {
        p_org: organizationId,
        p_input: input,
        p_lead: leadId,
        p_revision: revisionId,
        p_stage: stageNumber,
      }),
    platformSummary: () => invoke<GstSummary>('platform_gst_summary', {}),
  };
}
