import { QuotationLanding } from './landing';
import { headers } from 'next/headers';
import { commercialServices } from '../../commercial/service';
import { quotationChoices } from './choices';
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

  const requestHeaders = await headers();
  const mobile =
    requestHeaders.get('x-business-snapshot') === 'android' ||
    requestHeaders.get('user-agent')?.includes('BusinessOS') ||
    requestHeaders.get('user-agent')?.includes('; wv)');
  const {
    pricing,
    leads,
    enabledIndustries,
    selectedLead,
    selectedCustomer,
    customerAddress,
  } = await quotationChoices(
    s,
    industries,
    organization.default_currency,
    Boolean(mobile),
    lead,
    customerId,
  );
  return (
    <QuotationStudioFrame
      companyName={organization.name}
      companyLogo={companyLogo}
      accountEmail={user.email ?? ''}
    >
      <div className="qs-clean-create">
        <QuotationLanding />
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
