'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createGstComplianceRepository } from '@business-os/database/gst-compliance';
import { DomainError, safeFailure } from '@business-os/shared';
import { parseGstr2bJson } from './gstr2b';

type State = { message: string };
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
async function workspace() {
  const context = await activeOrganization();
  if (!context) throw new DomainError('FORBIDDEN');
  const services = await serverServices();
  await services.authorization.requirePermission(
    context.organizationId,
    'billing.manage',
  );
  return { org: context.organizationId, ...services };
}

export async function saveGstComplianceSettings(_state: State, form: FormData) {
  try {
    const { org, client } = await workspace();
    const input = z
      .object({
        filingFrequency: z.enum(['monthly', 'quarterly']),
        hsnDigits: z.union([z.literal(4), z.literal(6)]),
      })
      .parse({
        filingFrequency: form.get('filingFrequency'),
        hsnDigits: Number(form.get('hsnDigits')),
      });
    await createGstComplianceRepository(client).saveSettings(org, input);
    revalidatePath('/dashboard/billing/gst-reports');
    return { message: 'GST return settings saved.' };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}

export async function importGstr2b(_state: State, form: FormData) {
  try {
    const { org, client } = await workspace();
    const selected = month.parse(form.get('month'));
    const file = form.get('gstr2b');
    if (!(file instanceof File) || file.size === 0 || file.size > 5_000_000)
      throw new DomainError('VALIDATION_FAILED');
    if (!file.name.toLowerCase().endsWith('.json'))
      throw new DomainError('VALIDATION_FAILED');
    const json = JSON.parse(await file.text()) as unknown;
    const rows = parseGstr2bJson(json);
    const result = await createGstComplianceRepository(client).importGstr2b(
      org,
      selected + '-01',
      rows,
    );
    revalidatePath('/dashboard/billing/gst-reports');
    revalidatePath('/dashboard/finance');
    return {
      message: `${result.imported} supplier invoices imported: ${result.matched} matched, ${result.mismatch} amount mismatch, ${result.missing} missing. Eligible ITC ₹${Number(result.eligibleItc).toLocaleString('en-IN')}.`,
    };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}

export async function markGstPeriodFiled(_state: State, form: FormData) {
  try {
    const { org, client } = await workspace();
    const selected = month.parse(form.get('month'));
    const arn = z
      .union([
        z.literal(''),
        z
          .string()
          .trim()
          .regex(/^[A-Z0-9]{10,30}$/i),
      ])
      .parse(String(form.get('arn') ?? ''));
    const result = await createGstComplianceRepository(client).markFiled(
      org,
      selected + '-01',
      arn ? arn.toUpperCase() : null,
    );
    revalidatePath('/dashboard/billing/gst-reports');
    return {
      message: `Period locked as filed. ITC carried forward: ₹${Number(result.closingItc).toLocaleString('en-IN')}.`,
    };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}
