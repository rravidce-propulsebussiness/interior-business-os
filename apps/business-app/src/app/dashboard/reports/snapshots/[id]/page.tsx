import Link from 'next/link';
import { reportingServices } from '../../service';
import { ReportTable, reportKindLabel } from '../../table';
import {
  PageHeader,
  PremiumIcon,
  PremiumPage,
  formatStamp,
} from '../../../premium-page';
export default async function SnapshotPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await reportingServices('snapshot', true),
    snapshot = await s.reports.snapshot(id);
  const label = reportKindLabel(String(snapshot.kind));
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Reports', href: '/dashboard/reports' },
          {
            label: `${label} report`,
            href: `/dashboard/reports/${snapshot.kind}`,
          },
          { label: 'Saved export' },
        ]}
        icon="file"
        eyebrow="Saved export"
        title={`Saved ${label} report`}
        description={`Generated ${formatStamp(snapshot.created_at)}`}
        actions={
          <>
            <Link
              className="bos-btn bos-btn-secondary"
              href={`/dashboard/reports/${snapshot.kind}`}
            >
              <PremiumIcon name="back" size={16} />
              Back to report
            </Link>
            <a
              className="bos-btn bos-btn-secondary"
              href={`/dashboard/reports/snapshots/${id}/download?format=pdf`}
            >
              <PremiumIcon name="download" size={16} />
              Download PDF
            </a>
            <a
              className="bos-btn bos-btn-primary"
              href={`/dashboard/reports/snapshots/${id}/download?format=csv`}
            >
              <PremiumIcon name="download" size={16} />
              Download CSV
            </a>
          </>
        }
      />
      {snapshot.data.basis && (
        <p className="bos-note">
          <PremiumIcon name="info" size={16} />
          {snapshot.data.basis}
        </p>
      )}
      {snapshot.data.summary && <ReportTable rows={snapshot.data.summary} />}
      {snapshot.data.aging && snapshot.data.aging.length > 0 && (
        <ReportTable rows={snapshot.data.aging} />
      )}
      <ReportTable rows={snapshot.data.rows} />
      {snapshot.data.dimensions && (
        <ReportTable rows={snapshot.data.dimensions} />
      )}
    </PremiumPage>
  );
}
