import { notFound } from 'next/navigation';
import { automationServices } from '../service';
import { RuleBuilder, TestRule } from '../builder';
import {
  PageHeader,
  PremiumPage,
  StatusPill,
  humanize,
  statusTone,
} from '../../premium-page';
export default async function AutomationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    s = await automationServices('automation.view', true);
  const [rules, events] = await Promise.all([
    s.automation.read('rules', 1, id),
    s.automation.read('events'),
  ]);
  const row = rules.rows[0];
  if (!row) notFound();
  return (
    <PremiumPage narrow>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Automations', href: '/dashboard/automations' },
          { label: String(row.name) },
        ]}
        icon="zap"
        eyebrow="Automation rule"
        title={String(row.name)}
        actions={
          row.status !== undefined && row.status !== null ? (
            <StatusPill tone={statusTone(row.status)}>
              {humanize(row.status)}
            </StatusPill>
          ) : undefined
        }
      />
      <RuleBuilder
        initial={row.configuration}
        id={id}
        version={Number(row.version)}
      />
      <TestRule
        ruleId={id}
        events={events.rows.map((e) => ({
          id: String(e.id),
          label: `${e.event_type} · ${e.occurred_at}`,
        }))}
      />
    </PremiumPage>
  );
}
