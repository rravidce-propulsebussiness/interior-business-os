import { loadQuotations } from './workspace-data';
import { QuotationStudioFrame } from './studio-frame';
import { QuotationDirectory } from './directory';
export const dynamic = 'force-dynamic';
export default async function Quotations(
  request: Parameters<typeof loadQuotations>[0],
) {
  const { organization, accountEmail, props } = await loadQuotations(request);
  return (
    <QuotationStudioFrame
      companyName={organization.name}
      accountEmail={accountEmail}
    >
      <QuotationDirectory organization={organization} props={props} />
    </QuotationStudioFrame>
  );
}
