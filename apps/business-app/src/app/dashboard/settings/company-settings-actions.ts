'use server';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  companySettingsCommandSchema,
  companySettingsOriginalSchema,
  companySettingsDatabaseReceiptSchema,
} from './company-settings-schema';
import type { CompanySettingsReceipt } from './company-settings-types';
type Result = CompanySettingsReceipt | { ok: false; message: string };
async function settingsReceipt(
  input: unknown,
  submissionId: string,
  lookup: boolean,
): Promise<Result> {
  try {
    const command = (
      lookup ? companySettingsOriginalSchema : companySettingsCommandSchema
    ).parse(input);
    const submission = z.uuid().parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active || active.organizationId !== command.organizationId)
      throw Error(
        'Select the original company before recovering or sending these settings.',
      );
    const { data, error } = await services.client.rpc(
      lookup ? 'company_settings_receipt_read' : 'company_settings_commit',
      {
        p_org: active.organizationId,
        p_submission: submission,
        p_target: command.target,
        p_values: command.values,
      },
    );
    if (error) throw Error(error.message);
    if (lookup && data === null)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for these original settings. The saved form remains held.',
      };
    const receipt = companySettingsDatabaseReceiptSchema.safeParse(data);
    if (
      !receipt.success ||
      receipt.data.organization_id !== active.organizationId ||
      receipt.data.submission_id !== submission ||
      JSON.stringify(receipt.data.target) !== JSON.stringify(command.target) ||
      JSON.stringify(receipt.data.values) !== JSON.stringify(command.values)
    )
      return {
        ok: false,
        message:
          'The exact original settings save could not be confirmed. Its saved copy remains held.',
      };
    if (!lookup) {
      try {
        revalidatePath('/dashboard/settings');
        revalidatePath('/dashboard/billing');
        revalidatePath('/dashboard/finance');
        if (command.target.section === 'draft_branding') {
          const path = '/dashboard/quotations/' + command.target.recordId;
          revalidatePath(path);
          revalidatePath(path + '/preview');
          revalidatePath(path + '/pdf');
        }
      } catch {
        /* An original accepted save survives an unavailable view refresh. */
      }
    }
    return {
      ok: true,
      ...command,
      submissionId: submission,
      result: receipt.data.result,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the saved settings fields. Raw values remain retained.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The original settings could not be confirmed.',
    };
  }
}
export async function submitCompanySettings(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return settingsReceipt(input, submissionId, false);
}
export async function lookupCompanySettings(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return settingsReceipt(input, submissionId, true);
}
