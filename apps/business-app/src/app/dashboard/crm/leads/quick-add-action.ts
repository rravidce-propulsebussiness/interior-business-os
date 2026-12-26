'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { safeFailure } from '@business-os/shared';
import {
  leadIntakeInputSchema,
  validateLeadIntakeDetails,
  validateLeadIntakeRequirements,
  buildLeadIntakePayload,
} from '@business-os/core/lead-intake';
import { crmServices, resultSchema } from '../service';
import {
  mapRequirementField,
  quickRequirementFields,
  type QuickRequirementField,
} from '../requirement-fields';
import { leadServiceFromIndustryKey } from './lead-service-options';

export async function createQuickLead(
  input: unknown,
): Promise<{ ok: boolean; message: string }> {
  try {
    const data = leadIntakeInputSchema.parse(input);
    const s = await crmServices('lead.create');
    const details = validateLeadIntakeDetails(data);
    if (details) return details;

    // A service choice is an authorization-sensitive industry. Never accept a
    // client supplied industry ID or infer service permission from a label.
    const [{ data: memberships, error: industryError }, industries] =
      await Promise.all([
        s.client
          .from('organization_industries')
          .select('industry_id')
          .eq('organization_id', s.org),
        s.repository.industries(),
      ]);
    if (industryError || !memberships)
      return { ok: false, message: 'Could not verify company services.' };
    const enabled = new Set(memberships.map((row) => row.industry_id));
    const industry = industries.find(
      (entry) =>
        enabled.has(entry.id) &&
        leadServiceFromIndustryKey(entry.key) === data.service,
    );
    if (!industry)
      return {
        ok: false,
        message: 'This service is not enabled for your company.',
      };

    // The company controls which optional/required questions are allowed.
    // Re-check from the database: a crafted browser payload must not invent
    // a requirement key or bypass active/industry/type/choice restrictions.
    const definitions = resultSchema
      .parse(await s.crm.search('crm_requirement_fields', { active: true }, 1))
      .rows.map(mapRequirementField);
    const configured: QuickRequirementField[] = definitions
      .map((field) => ({
        ...field,
        service:
          field.industryId === null
            ? null
            : leadServiceFromIndustryKey(
                industries.find((entry) => entry.id === field.industryId)
                  ?.key ?? '',
              ),
      }))
      .filter((field) => field.industryId === null || field.service !== null);
    const allowed = quickRequirementFields(configured, data.service);
    const requirements = validateLeadIntakeRequirements(data, allowed);
    if (!requirements.ok) return requirements;

    const [
      { data: source, error: sourceError },
      { data: stage, error: stageError },
    ] = await Promise.all([
      s.client
        .from('lead_sources')
        .select('id,key')
        .eq('organization_id', s.org)
        .eq('id', data.sourceId)
        .eq('active', true)
        .maybeSingle(),
      s.client
        .from('crm_pipeline_stages')
        .select('id,outcome')
        .eq('organization_id', s.org)
        .eq('id', data.stageId)
        .eq('active', true)
        .maybeSingle(),
    ]);
    if (
      sourceError ||
      stageError ||
      !source ||
      !stage ||
      stage.outcome !== 'open' ||
      source.key === 'propulse_marketplace'
    ) {
      return {
        ok: false,
        message: 'Choose an active lead source and open pipeline stage.',
      };
    }

    const duplicates = z
      .object({
        leads: z.array(z.unknown()),
        customers: z.array(z.unknown()),
      })
      .parse(await s.crm.duplicates(data.phone, data.email));
    if (duplicates.leads.length || duplicates.customers.length)
      return {
        ok: false,
        message:
          'A matching phone number or email already exists in this company CRM.',
      };

    const saved = buildLeadIntakePayload(
      data,
      source,
      industry.id,
      requirements.values,
    );
    if (!saved.success)
      return {
        ok: false,
        message: 'Check the customer details and project information.',
      };
    await s.crm.save('leads', saved.data);
    await import('@/lib/lead-refresh')
      .then((m) => m.refreshLeadDevices(s.org))
      .catch(() => {});
    revalidatePath('/dashboard/crm/leads');
    return { ok: true, message: 'Lead added to All Leads.' };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return {
        ok: false,
        message: issue
          ? 'Check ' +
            (issue.path.join(' / ') || 'the lead details') +
            ': ' +
            issue.message
          : 'Please check the lead details.',
      };
    }
    console.error('[crm.createQuickLead] Save failed', error);
    return {
      ok: false,
      message:
        safeFailure(error).message ||
        'Unable to save this lead. Check your company permissions and try again.',
    };
  }
}
