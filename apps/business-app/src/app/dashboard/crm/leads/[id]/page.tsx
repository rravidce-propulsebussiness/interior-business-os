import { notFound } from 'next/navigation';
import { OwnerShell } from '../../../owner-shell';
import { pageNumber, type Params } from '../../lookups';
import { loadLeadDetail } from '../lead-detail-data';
import { LeadDetailView } from '../lead-detail-view';

export const dynamic = 'force-dynamic';

export default async function LeadDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Params>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const data = await loadLeadDetail(id, {
    page: pageNumber(query.page),
    params: query,
  });
  if (!data) notFound();
  return (
    <OwnerShell {...data.shell}>
      <LeadDetailView {...data.props} />
    </OwnerShell>
  );
}
