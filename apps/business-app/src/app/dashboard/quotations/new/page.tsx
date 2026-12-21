import { createConstructionRatesRepository } from '@business-os/database/construction-rates';
import { createConstructionPackagesRepository } from '@business-os/database/construction-packages';
import { headers } from 'next/headers';
import { idSchema } from '@business-os/shared';
import { commercialServices } from '../../commercial/service';
import { resolveLeadCategory } from '../../crm/leads/lead-category';
import { quoteFloorsFromLead } from '../lead-floor-count';
import { QuotationStudioFrame } from '../studio-frame';
import { QuotationStudioStart } from '../studio-start';
import '../clean-create.css';

export const dynamic = 'force-dynamic';

export default async function NewQuotation({
  searchParams,
}: {
  searchParams: Promise<{
    lead?: string;
    customer?: string;
    package?: string;
    industry?: string;
    mode?: string;
  }>;
}) {
  const {
    lead,
    customer: customerId,
    package: initialPackageId,
    industry: initialPackageIndustry,
    mode,
  } = await searchParams;
  const s = await commercialServices('quotation.create', 'quotation', true);
  const [organization, user, industries] = await Promise.all([
    s.repository.organization(s.org),
    s.authorization.requireAuthenticatedUser(),
    s.repository.industries(),
  ]);
  if (!organization) throw new Error('Company workspace unavailable');
  const { data: quoteSettings } = await s.client
    .from('organization_quotation_settings')
    .select('branding')
    .eq('organization_id', s.org)
    .maybeSingle();
  const storedLogo =
    quoteSettings?.branding &&
    typeof quoteSettings.branding === 'object' &&
    !Array.isArray(quoteSettings.branding) &&
    'logo_data_uri' in quoteSettings.branding
      ? quoteSettings.branding.logo_data_uri
      : '';
  const companyLogo =
    typeof storedLogo === 'string' &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(storedLogo)
      ? storedLogo
      : undefined;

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

  const requestHeaders = await headers();
  const mobile =
    requestHeaders.get('x-business-snapshot') === 'android' ||
    requestHeaders.get('user-agent')?.includes('BusinessOS') ||
    requestHeaders.get('user-agent')?.includes('; wv)');
  const pricing =
    mobile &&
    s.allowed('quotation.edit', 'quotation') &&
    s.allowed('quotation.override_rate', 'quotation') &&
    s.allowed('pricing.view', 'pricing') &&
    organization.default_currency === 'INR'
      ? await Promise.all([
          createConstructionRatesRepository(s.client).list(s.org),
          createConstructionPackagesRepository(s.client).list(s.org),
        ])
          .then(([rates, packages]) => ({ rates, packages }))
          .catch(() => null)
      : null;
  return (
    <QuotationStudioFrame
      companyName={organization.name}
      companyLogo={companyLogo}
      accountEmail={user.email ?? ''}
    >
      <div className="qs-clean-create">
        <section className="qs-create-landing" aria-label="Create quotation">
          <div className="qs-landing-copy">
            <p className="qs-landing-eyebrow">Create Quotation</p>
            <h1>Create a Professional Quotation</h1>
            <p>
              Generate a branded, detailed quotation for your client in minutes.
            </p>
          </div>
          <div className="qs-landing-photo" aria-hidden="true">
            <span>
              From Plans
              <br />
              to Possession
            </span>
          </div>
        </section>
        <QuotationStudioStart
          pricing={pricing}
          leads={leads}
          industries={enabledIndustries.map((industry) => ({
            key: industry.key,
            name: industry.name,
          }))}
          defaultCurrency={organization.default_currency || 'INR'}
          initialLeadId={selectedLead?.id ?? ''}
          initialPackageId={initialPackageId ?? ''}
          initialPackageIndustry={initialPackageIndustry ?? ''}
          initialCustomizedQuote={mode === 'custom'}
          canPrepareWithoutLead={
            s.allowed('customer.create', 'crm') ||
            s.allowed('customer.create', 'quotation')
          }
          existingCustomer={
            selectedCustomer
              ? {
                  id: selectedCustomer.id,
                  name: selectedCustomer.display_name,
                  phone: selectedCustomer.phone,
                  email: selectedCustomer.email || '',
                  location:
                    typeof customerAddress.city === 'string'
                      ? customerAddress.city
                      : '',
                }
              : null
          }
        />
      </div>
    </QuotationStudioFrame>
  );
}
