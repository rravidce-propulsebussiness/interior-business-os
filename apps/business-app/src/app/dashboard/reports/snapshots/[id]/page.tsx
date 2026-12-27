import { reportingServices } from '../../service';
import { SnapshotView } from '../../snapshot-view';
export default async function SnapshotPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await reportingServices('snapshot', true),
    snapshot = await s.reports.snapshot(id);
  return <SnapshotView snapshot={snapshot} />;
}
