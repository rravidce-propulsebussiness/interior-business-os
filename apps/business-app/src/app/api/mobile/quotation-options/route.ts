import { createHash } from 'node:crypto';
import { DomainError } from '@business-os/shared';
import { commercialServices } from '../../../dashboard/commercial/service';
import { quotationChoices } from '../../../dashboard/quotations/new/choices';
import {
  privateHeaders as headers,
  validSameOrigin,
} from '@/lib/whatsapp-cloud';

export async function GET(request: Request) {
  const deny = (status: number) => Response.json({}, { status, headers });
  if (!validSameOrigin(request)) return deny(403);
  try {
    const s = await commercialServices('quotation.create', 'quotation');
    const mobileScope = s.context.userId + ':' + s.org;
    if (request.headers.get('X-Workspace-Scope') !== mobileScope)
      return deny(403);
    const [org, industries] = await Promise.all([
      s.repository.organization(s.org),
      s.repository.industries(),
    ]);
    if (!org) return deny(403);
    const { pricing, leads, enabledIndustries } = await quotationChoices(
      s,
      industries,
      org.default_currency,
      true,
    );
    const options = {
      defaultCurrency: org.default_currency || 'INR',
      pricing,
      industries: enabledIndustries.map(({ key, name }) => ({ key, name })),
      leads: leads.map(
        ({
          id,
          lead_number,
          name,
          phone,
          email,
          location,
          project_size,
          service_type,
          industryKey,
          floorCount,
        }) => ({
          id,
          lead_number,
          name,
          phone,
          email,
          location,
          project_size,
          service_type,
          industryKey,
          floorCount,
        }),
      ),
      canPrepareWithoutLead:
        s.allowed('customer.create', 'crm') ||
        s.allowed('customer.create', 'quotation'),
    };
    const version = createHash('sha256')
      .update(JSON.stringify({ mobileScope, options }))
      .digest('hex');
    return Response.json(
      {
        mobileScope,
        version,
        offlineSeconds: 604800,
        ...(new URL(request.url).searchParams.get('version') === version
          ? {}
          : { options }),
      },
      { headers },
    );
  } catch (error) {
    return deny(
      error instanceof DomainError && error.code === 'FORBIDDEN'
        ? 403
        : error instanceof DomainError && error.code === 'UNAUTHENTICATED'
          ? 401
          : 503,
    );
  }
}
