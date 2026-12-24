import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError } from '@business-os/shared';
import type { Database } from './generated/database.types';

export type GstTaxTreatment =
  | 'taxable'
  | 'exempt'
  | 'nil_rated'
  | 'non_gst'
  | 'registered_purchase'
  | 'unregistered_purchase'
  | 'composition_purchase'
  | 'exempt_purchase'
  | 'reverse_charge';
export type GstExemptionCode = 'pure_labour_single_residential_entry_11';
export type GstItcEligibility =
  'not_applicable' | 'pending' | 'eligible' | 'ineligible' | 'blocked';
export type Gstr2bStatus =
  'not_applicable' | 'pending' | 'matched' | 'mismatch' | 'missing';

export type GstComplianceSettings = {
  filingFrequency: 'monthly' | 'quarterly';
  hsnDigits: 4 | 6;
};
export type GstTurnoverSummary = {
  priorYearTurnover: number;
  currentYearTurnover: number;
};
export type Gstr2bImportRow = {
  supplierGstin: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  total: number;
  itcAvailable: boolean;
};
export type Gstr2bImportSummary = {
  imported: number;
  matched: number;
  mismatch: number;
  missing: number;
  eligibleItc: number;
};
export type GstReturnPreview = {
  period: string;
  filed: boolean;
  arn: string | null;
  outputTax: number;
  taxableTurnover: number;
  exemptTurnover: number;
  nilRatedTurnover: number;
  nonGstTurnover: number;
  eligibleItc: number;
  pendingItc: number;
  openingItc: number;
  itcUtilized: number;
  reverseChargeCash: number;
  cashPayable: number;
  closingItc: number;
};

export function createGstComplianceRepository(
  client: SupabaseClient<Database>,
) {
  const rpc = (
    client.rpc as unknown as (
      name: string,
      args?: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { code?: string } | null }>
  ).bind(client);
  async function invoke<T>(name: string, args: Record<string, unknown>) {
    const { data, error } = await rpc(name, args);
    if (error) {
      throw new DomainError(
        error.code === '42501'
          ? 'FORBIDDEN'
          : error.code === '23505'
            ? 'CONFLICT'
            : ['22023', '22P02', '23514', '23503'].includes(error.code ?? '')
              ? 'VALIDATION_FAILED'
              : 'INTERNAL_ERROR',
      );
    }
    return data as T;
  }
  return {
    settings: (organizationId: string) =>
      invoke<GstComplianceSettings>('gst_compliance_settings_read', {
        p_org: organizationId,
      }),
    saveSettings: (organizationId: string, input: GstComplianceSettings) =>
      invoke<void>('gst_compliance_settings_save', {
        p_org: organizationId,
        p_input: input,
      }),
    turnover: (organizationId: string, period: string) =>
      invoke<GstTurnoverSummary>('gst_turnover_for_period', {
        p_org: organizationId,
        p_period: period,
      }),
    importGstr2b: (
      organizationId: string,
      period: string,
      rows: Gstr2bImportRow[],
    ) =>
      invoke<Gstr2bImportSummary>('gst_gstr2b_import', {
        p_org: organizationId,
        p_period: period,
        p_rows: rows,
      }),
    preview: (organizationId: string, period: string) =>
      invoke<GstReturnPreview>('gst_return_preview', {
        p_org: organizationId,
        p_period: period,
      }),
    markFiled: (organizationId: string, period: string, arn: string | null) =>
      invoke<GstReturnPreview>('gst_return_period_mark_filed', {
        p_org: organizationId,
        p_period: period,
        p_arn: arn,
      }),
  };
}
