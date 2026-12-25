import { createConstructionRatesRepository } from '@business-os/database/construction-rates';
import { createConstructionPackagesRepository } from '@business-os/database/construction-packages';
import { idSchema } from '@business-os/shared';
import type { commercialServices } from '../../commercial/service';
import { resolveLeadCategory } from '../../crm/leads/lead-category';
import { quoteFloorsFromLead } from '../lead-floor-count';
export async function quotationChoices(
  s: Awaited<ReturnType<typeof commercialServices>>,
  industries: Awaited<ReturnType<typeof s.repository.industries>>,
  currency: string,
  mobile: boolean,
  lead?: string,
  customerId?: string,
) {
  const { data: rawLeads } = s.allowed('lead.view', 'crm')
    ? await s.client
        .from('leads')
        .select(
          'id,lead_number,name,phone,email,location,project_size,service_type,industry_id,requirements',
        )
        .eq('organization_id', s.org)
        .order('created_at', { ascending: false })
        .limit(25)
    : { data: [] };
  // A lead opened from CRM must remain selectable even if it is older
  // than the 25 recent leads in the general chooser.
  const selectedLead =
    lead && idSchema.safeParse(lead).success && s.allowed('lead.view', 'crm')
      ? (
          await s.client
            .from('leads')
            .select(
              'id,lead_number,name,phone,email,location,project_size,service_type,industry_id,requirements',
            )
            .eq('organization_id', s.org)
            .eq('id', lead)
            .maybeSingle()
        ).data
      : null;
  const selectedCustomer =
    customerId &&
    idSchema.safeParse(customerId).success &&
    (s.allowed('customer.view', 'crm') ||
      s.allowed('customer.view', 'quotation'))
      ? (
          await s.client
            .from('customers')
            .select(
              'id,display_name,phone,email,billing_address,status,is_sales_prospect',
            )
            .eq('organization_id', s.org)
            .eq('id', customerId)
            .eq('status', 'active')
            .eq('is_sales_prospect', false)
            .maybeSingle()
        ).data
      : null;
  const customerAddress =
    selectedCustomer?.billing_address &&
    typeof selectedCustomer.billing_address === 'object' &&
    !Array.isArray(selectedCustomer.billing_address)
      ? (selectedCustomer.billing_address as Record<string, unknown>)
      : {};
  const leadChoices = [
    ...(selectedLead ? [selectedLead] : []),
    ...(rawLeads ?? []).filter((item) => item.id !== selectedLead?.id),
  ];
  const enabledIndustries = industries.filter(
    (entry) => entry.status === 'active',
  );
  const leads = leadChoices.map((entry) => {
    const assignedIndustry = enabledIndustries.find(
      (industry) => industry.id === entry.industry_id,
    );
    // Legacy enquiries can only infer a service from an explicit, unambiguous
    // stored classification. Do not silently make an unknown lead construction.
    const legacyCategory = !entry.industry_id
      ? resolveLeadCategory(entry, enabledIndustries)
      : null;
    const industry =
      assignedIndustry ??
      enabledIndustries.find((candidate) => candidate.key === legacyCategory);
    return {
      ...entry,
      industryKey: industry?.key ?? '',
      floorCount:
        industry?.key === 'construction'
          ? quoteFloorsFromLead(entry.requirements)
          : null,
    };
  });

  const pricing =
    mobile &&
    s.allowed('quotation.edit', 'quotation') &&
    s.allowed('quotation.override_rate', 'quotation') &&
    s.allowed('pricing.view', 'pricing') &&
    currency === 'INR'
      ? await Promise.all([
          createConstructionRatesRepository(s.client).list(s.org),
          createConstructionPackagesRepository(s.client).list(s.org),
        ])
          .then(([rates, packages]) => ({ rates, packages }))
          .catch(() => null)
      : null;
  return {
    pricing,
    leads,
    enabledIndustries,
    selectedLead,
    selectedCustomer,
    customerAddress,
  };
}
