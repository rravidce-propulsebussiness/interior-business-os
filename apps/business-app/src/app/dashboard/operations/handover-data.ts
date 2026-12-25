import 'server-only';
import { completePages } from '../../../lib/mobile-pages';
import type { operationsServices } from './service';
import { handoverSource, type HandoverSource } from './handover-command';

type Services = Awaited<ReturnType<typeof operationsServices>>;

export async function loadHandoverSources(s: Services, project: string) {
  if (!s.allowed('handover.view')) return [];
  const rows = await completePages(
    (page) =>
      s.operations.search('handover_records', { project_id: project }, page),
    50,
  );
  const permissions = {
    save: s.allowed('handover.create'),
    approve: s.allowed('handover.approve'),
  };
  const retained: HandoverSource[] = [];
  for (const row of rows) {
    const item = handoverSource(
      row,
      s.context.organizationId,
      project,
      permissions,
    );
    if (!item) throw Error('Handover source changed or could not be read.');
    retained.push(item);
  }
  return retained;
}
