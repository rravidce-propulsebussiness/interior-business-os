'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@business-os/database';
import { safeFailure } from '@business-os/shared';
import { executionServices } from '../service';
import { belongsToBoqService } from '../boq-service-scope';
import {
  interiorDraftSchema,
  interiorOptionsSchema,
} from '../interior-project-schema';

export async function saveInteriorProject(input: unknown) {
  try {
    const value = z
      .object({
        id: z.uuid().optional(),
        version: z.number().int().positive().optional(),
        document: interiorDraftSchema,
      })
      .strict()
      .parse(input);
    if (JSON.stringify(value.document).length > 800000)
      return {
        ok: false as const,
        message: 'This cutlist is too large to save.',
      };
    const s = await executionServices(
      value.id ? 'estimate.edit' : 'estimate.create',
    );
    const db = s.client as unknown as SupabaseClient;
    const choice = value.document.selectedProjectId;
    if (choice) {
      const isLead = choice.startsWith('lead:');
      const [source, industries] = await Promise.all([
        isLead
          ? db
              .from('leads')
              .select('id,lifecycle,industry_id,service_type')
              .eq('organization_id', s.org)
              .eq('id', choice.slice(5))
              .maybeSingle()
          : db
              .from('projects')
              .select('id,industry_id,project_type')
              .eq('organization_id', s.org)
              .eq('removed_from_workspace', false)
              .eq('is_sales_prospect', false)
              .eq('id', choice)
              .maybeSingle(),
        db.from('industries').select('id,key'),
      ]);
      if (
        source.error ||
        industries.error ||
        !source.data ||
        !belongsToBoqService(source.data, 'interior', industries.data || [])
      )
        return {
          ok: false as const,
          message:
            'Choose an active interior lead or project. The previous selection may have been removed.',
        };
    }
    const row = {
      title: value.document.projectName,
      document: value.document,
      lead_id: choice.startsWith('lead:') ? choice.slice(5) : null,
      project_id: choice && !choice.startsWith('lead:') ? choice : null,
    };
    const result = value.id
      ? await db
          .from('interior_cutlist_projects')
          .update({ ...row, version: (value.version || 1) + 1 })
          .eq('organization_id', s.org)
          .eq('id', value.id)
          .eq('version', value.version || 1)
          .select('id,version')
          .maybeSingle()
      : await db
          .from('interior_cutlist_projects')
          .insert({ ...row, organization_id: s.org })
          .select('id,version')
          .single();
    if (result.error)
      return {
        ok: false as const,
        message: 'The cutlist could not be saved. Please retry.',
      };
    if (!result.data)
      return {
        ok: false as const,
        message:
          'This project changed in another session. Refresh before saving.',
      };
    revalidatePath('/dashboard/execution/cutlist', 'layout');
    return {
      ok: true as const,
      id: result.data.id as string,
      version: result.data.version as number,
      message: 'Project saved.',
    };
  } catch (error) {
    return { ok: false as const, message: safeFailure(error).message };
  }
}

export async function saveInteriorDefaults(input: unknown) {
  try {
    const options = interiorOptionsSchema.parse(input);
    const s = await executionServices('estimate.edit');
    const db = s.client as unknown as SupabaseClient;
    const result = await db
      .from('interior_cutlist_defaults')
      .upsert(
        { organization_id: s.org, options },
        { onConflict: 'organization_id' },
      );
    if (result.error)
      return { ok: false, message: 'Settings could not be saved.' };
    revalidatePath('/dashboard/execution/cutlist', 'layout');
    return { ok: true, message: 'Settings saved.' };
  } catch (error) {
    return { ok: false, message: safeFailure(error).message };
  }
}
