import 'server-only';
import { quoteFloorsFromLead } from '../../quotations/lead-floor-count';
import { activeOrganization } from '@business-os/auth/server';
import { loadLeadDetail } from './lead-detail-data';

/** Keep the detailed record and its independently indexed activity history in
 * one authorized resource. The native reader projects one 25-row page. */
export async function loadLeadWorkspace(
  userId: string,
  organizationId: string,
  leadId: string,
) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(leadId))
    return null;
  const context = await activeOrganization();
  if (context?.userId !== userId || context.organizationId !== organizationId)
    return null;
  const result = await loadLeadDetail(leadId, { fullHistory: true });
  if (
    !result ||
    result.userId !== userId ||
    result.organizationId !== organizationId ||
    result.props.lead.id !== leadId ||
    result.props.lead.organization_id !== organizationId ||
    result.props.permissions.view !== true
  )
    return null;
  const { history, ...data } = result.props;
  const industry = data.category;
  const quoteDefaults =
    data.permissions.quote &&
    (industry === 'construction' || industry === 'interior') &&
    data.serviceOptions.includes(industry)
      ? {
          industryKey: industry,
          floorCount:
            industry === 'construction'
              ? quoteFloorsFromLead(data.lead.requirements)
              : null,
        }
      : undefined;
  return {
    access: { leadId, organizationId, permissions: data.permissions },
    details: [
      { id: leadId, data: quoteDefaults ? { ...data, quoteDefaults } : data },
    ],
    activities: history,
  };
}
