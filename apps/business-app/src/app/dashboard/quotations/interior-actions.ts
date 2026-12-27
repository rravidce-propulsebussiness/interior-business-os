'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { DomainError } from '@business-os/shared';
import { interiorAreaSqft } from '@business-os/core/interior-quotation';
import { commercialServices } from '../commercial/service';
import {
  quotationSaveFailure,
  quotationSaveReceipt,
  type QuotationSaveResult,
} from './quotation-save-result';

const dimension = z
  .string()
  .regex(/^(?:[1-9]\d{0,3}|0)(?:\.\d{1,2})?$/)
  .refine((s) => Number(s) > 0);
const money = z
  .string()
  .regex(/^(?:[1-9]\d{0,5}|0)(?:\.\d{1,2})?$/)
  .refine((s) => Number(s) > 0);

const interiorLineSchema = z
  .object({
    revisionId: z.uuid(),
    version: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1),
    room: z.string().trim().min(2).max(80),
    item: z.string().trim().min(2).max(150),
    length: dimension,
    width: dimension,
    rate: money,
    plywood: z.string().trim().max(120),
    finish: z.string().trim().max(120),
    hardware: z.string().trim().max(120),
    door: z.string().trim().max(120),
    remarks: z.string().trim().max(350),
  })
  .strict();

export async function addInteriorStudioLine(
  raw: unknown,
): Promise<QuotationSaveResult> {
  try {
    const data = interiorLineSchema.parse(raw);
    const s = await commercialServices('quotation.edit', 'quotation');
    await s.authorization.requirePermission(s.org, 'quotation.override_rate', {
      moduleKey: 'quotation',
    });
    const { data: revision, error } = await s.client
      .from('quotation_revisions')
      .select('id,status,version,project_id')
      .eq('organization_id', s.org)
      .eq('id', data.revisionId)
      .maybeSingle();
    if (error)
      throw new DomainError(
        error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR',
      );
    if (!revision) throw new DomainError('FORBIDDEN');
    if (revision.status !== 'draft' || revision.version !== data.version) {
      return quotationSaveFailure(
        new DomainError('CONFLICT'),
        'This quotation was updated elsewhere. Refresh and try again.',
      );
    }
    const [{ data: project, error: projectError }, industries] =
      await Promise.all([
        s.client
          .from('projects')
          .select('industry_id')
          .eq('organization_id', s.org)
          .eq('id', revision.project_id)
          .maybeSingle(),
        s.repository.industries(),
      ]);
    const industry = industries.find((row) => row.id === project?.industry_id);
    if (
      projectError ||
      !project ||
      !industry ||
      industry.key === 'construction'
    )
      throw new DomainError('FORBIDDEN');

    const area = interiorAreaSqft(data.length, data.width);
    if (area === '0.00') throw new DomainError('VALIDATION_FAILED');
    const description = [
      'Room: ' + data.room,
      'Dimensions: ' +
        data.length +
        ' ft × ' +
        data.width +
        ' ft = ' +
        area +
        ' sq ft',
      ...(data.plywood ? ['Plywood / core: ' + data.plywood] : []),
      ...(data.finish ? ['Finish / laminate: ' + data.finish] : []),
      ...(data.hardware ? ['Hardware: ' + data.hardware] : []),
      ...(data.door ? ['Door / shutter: ' + data.door] : []),
      ...(data.remarks ? ['Notes: ' + data.remarks] : []),
    ].join('\n');

    const id = await s.commercial.saveManualLine(
      s.org,
      data.revisionId,
      data.version,
      {
        area_id: null,
        sort_order: 0,
        optional: false,
        name: data.room + ' — ' + data.item,
        description,
        quantity: area,
        unit: 'sq ft',
        rate: data.rate,
        reason: 'Company-authorized room-wise interior L × B item pricing.',
        discount: { kind: 'none', value: '0' },
        estimated_cost_rate: null,
      },
    );
    const receipt = quotationSaveReceipt(data.revisionId, data.version, id);
    revalidatePath('/dashboard/quotations/' + data.revisionId + '/studio');
    return {
      ok: true,
      ...receipt,
      message: 'Interior BOQ item saved to this quotation.',
    };
  } catch (error) {
    return quotationSaveFailure(error);
  }
}
