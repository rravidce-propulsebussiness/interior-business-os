import { notFound, redirect } from 'next/navigation';
import { QuotationStudioFrame } from '../../studio-frame';
import { loadQuotationStudio } from './studio-data';
import { QuotationStudioView } from './studio-view';
import type { QuotationStudioQuery } from './studio-types';

export const dynamic = 'force-dynamic';

export default async function QuotationStudio({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<QuotationStudioQuery>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Existing preview deep links keep their authenticated document destination.
  if (query.step === 'preview')
    redirect('/dashboard/quotations/' + encodeURIComponent(id) + '/preview');
  const result = await loadQuotationStudio(id);
  if (!result) notFound();
  return (
    <QuotationStudioFrame
      companyName={result.shell.companyName}
      accountEmail={result.shell.accountEmail}
    >
      <QuotationStudioView data={result.data} query={query} />
    </QuotationStudioFrame>
  );
}
