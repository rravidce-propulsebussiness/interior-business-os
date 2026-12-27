import Link from 'next/link';
import type { ReactNode } from 'react';
import { ReportTable, reportKindLabel } from './table';
import {
  PageHeader,
  PremiumIcon,
  PremiumPage,
  formatStamp,
} from '../premium-page';

type Rows = Record<string, unknown>[];
export function SnapshotView({
  snapshot,
  localActions,
}: {
  snapshot: {
    id: string;
    kind: string;
    created_at: string;
    data: {
      basis?: string | undefined;
      summary?: Rows | undefined;
      aging?: Rows | undefined;
      rows: Rows;
      dimensions?: Rows | undefined;
    };
  };
  localActions?: ReactNode;
}) {
  const { id } = snapshot;
  const back = localActions
    ? '/dashboard/reports'
    : `/dashboard/reports/${snapshot.kind}`;
  const label = reportKindLabel(String(snapshot.kind));
  return (
    <PremiumPage>
      <PageHeader
        crumbs={[
          { label: 'Reports', href: '/dashboard/reports' },
          {
            label: `${label} report`,
            href: back,
          },
          { label: 'Saved export' },
        ]}
        icon="file"
        eyebrow="Saved export"
        title={`Saved ${label} report`}
        description={`Generated ${formatStamp(snapshot.created_at)}`}
        actions={
          <>
            <Link className="bos-btn bos-btn-secondary" href={back}>
              <PremiumIcon name="back" size={16} />
              Back to report
            </Link>
            {localActions ?? (
              <>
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
            )}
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
