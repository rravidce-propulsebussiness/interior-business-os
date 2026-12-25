import { z } from 'zod';
import {
  lookupCompanySettings,
  submitCompanySettings,
} from '../../../dashboard/settings/company-settings-actions';
import {
  companySettingsCommandSchema,
  companySettingsOriginalSchema,
} from '../../../dashboard/settings/company-settings-schema';
import type { CompanySettingsReceipt } from '../../../dashboard/settings/company-settings-types';
export async function deliverCompanySettings(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<CompanySettingsReceipt | { ok: false; message: string }> {
  try {
    const command = (
      lookup ? companySettingsOriginalSchema : companySettingsCommandSchema
    ).parse(input);
    const submission = z.uuid().parse(submissionId);
    return z.boolean().parse(lookup)
      ? await lookupCompanySettings(command, submission)
      : await submitCompanySettings(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Check the original company, settings source and saved fields. The form remains held.',
    };
  }
}
