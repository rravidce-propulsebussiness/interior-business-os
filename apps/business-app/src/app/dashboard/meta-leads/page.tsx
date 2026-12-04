import { automationServices } from '../automations/service';
import { loadMetaLeadView } from '../crm/leads/meta-lead-view';
import { MetaLeadPanel } from '../crm/leads/meta-lead-panel';
import '../crm/leads/leads.css';
import '../crm/leads/leads-premium.css';
import { PageHeader } from '../premium-page';

export const dynamic = 'force-dynamic';

export default async function MetaLeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ meta?: string }>;
}) {
  const query = await searchParams;
  const services = await automationServices('automation.view', true);
  const canManage = services.context.grants.some(
    (grant) => grant.permission === 'crm.source.manage',
  );
  const canAutomate = services.context.grants.some(
    (grant) => grant.permission === 'automation.manage',
  );
  const view = await loadMetaLeadView({
    organizationId: services.context.organizationId,
    canManage,
    canAutomate,
    ...(query.meta ? { notice: query.meta } : {}),
  });

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="bos-page bos-page-narrow bos-scope"
    >
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Leads', href: '/dashboard/crm/leads' },
          { label: 'Meta Lead Ads' },
        ]}
        icon="zap"
        eyebrow="Meta Lead Ads"
        title="Facebook & Instagram lead forms"
        description="Connect Pages and lead forms here. New leads will arrive in the CRM, while WhatsApp follow-up is configured separately from this page."
      />
      {/* The panel's styles and colour variables are scoped to .crm-leads-root. */}
      <div className="crm-leads-root" style={{ minHeight: 0, padding: 0 }}>
        <MetaLeadPanel view={view} />
      </div>
    </main>
  );
}
