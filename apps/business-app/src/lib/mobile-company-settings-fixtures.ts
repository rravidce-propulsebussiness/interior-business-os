import type {
  CompanySettingsCommand,
  CompanySettingsReceipt,
} from '../app/dashboard/settings/company-settings-types';
import {
  settingsCommand,
  settingsSubmission,
  settingsOrg,
} from '../app/dashboard/settings/company-settings.test-fixtures';
export const user = '11111111-1111-4111-8111-111111111111';
export const org = settingsOrg;
export const submissionId = settingsSubmission;
export const input: CompanySettingsCommand = settingsCommand('branding');
export const receipt: CompanySettingsReceipt = {
  ...structuredClone(input),
  ok: true,
  submissionId,
  result: {
    saved: true,
    recordId: input.target.recordId,
    version: input.target.version + 1,
  },
};
