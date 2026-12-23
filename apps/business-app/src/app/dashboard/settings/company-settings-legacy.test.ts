import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  refresh: vi.fn(),
  redirect: vi.fn(),
  profile: vi.fn(),
  template: vi.fn(),
  permission: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: m.refresh }));
vi.mock('next/navigation', () => ({ redirect: m.redirect }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  }),
  serverServices: async () => ({
    client: { rpc: m.rpc },
    authorization: { requirePermission: m.permission },
  }),
}));
vi.mock('@business-os/database/gst', () => ({
  createGstRepository: () => ({ saveProfile: m.profile }),
}));
vi.mock('@business-os/database/gst-templates', () => ({
  createGstTemplatesRepository: () => ({ selectCompany: m.template }),
}));
vi.mock('../commercial/service', () => ({
  commercialServices: async () => ({
    org: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    client: { rpc: m.rpc },
  }),
}));
vi.mock('../billing/supplier-bill-storage', () => ({
  saveSupplierBillAttachment: vi.fn(),
}));
import { saveCompanySettings } from './actions';
import { saveConstructionPaymentDefaults } from './payment-default-actions';
import { selectInvoiceTemplate } from './template-actions';
import { saveGstProfile } from '../billing/actions';
import { refreshDraftQuotationBranding } from '../quotations/branding-actions';
import {
  settingsForms,
  settingsRevision,
  settingsTemplate,
} from './company-settings.test-fixtures';
import { prepareCompanySettingsValues } from './company-settings-schema';
const form = (values: Record<string, unknown>) => {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value))
      for (const item of value) result.append(key, String(item));
    else result.append(key, String(value));
  }
  return result;
};
beforeEach(() => {
  vi.resetAllMocks();
  m.rpc.mockResolvedValue({ data: null, error: null });
  m.profile.mockResolvedValue(undefined);
  m.template.mockResolvedValue(undefined);
  m.refresh.mockImplementation(() => {
    throw Error('View refresh unavailable after commit');
  });
});
it('preserves company success redirect after refresh failure', async () => {
  await saveCompanySettings(form(settingsForms.company));
  expect(m.redirect).toHaveBeenCalledWith(
    '/dashboard/settings?tab=company&status=saved',
  );
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
it('preserves workflow acknowledgment and rows after refresh failure', async () => {
  const rows = prepareCompanySettingsValues('workflow', settingsForms.workflow);
  const result = await saveConstructionPaymentDefaults(
    { saved: false, message: '' },
    form({ industryKey: 'construction', rows: JSON.stringify(rows) }),
  );
  expect(result.saved).toBe(true);
  expect(result.savedRowsByIndustry?.construction).toEqual(rows);
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
it('preserves billing profile acknowledgment after refresh failure', async () => {
  expect(
    await saveGstProfile({ message: '' }, form(settingsForms.billing)),
  ).toEqual({
    message:
      'Billing profile saved. Review details before issuing tax invoices.',
  });
  expect(m.profile).toHaveBeenCalledTimes(1);
});
it('preserves invoice choice acknowledgment after refresh failure', async () => {
  expect(
    await selectInvoiceTemplate(
      { message: '' },
      form({ template: settingsTemplate, mode: 'preset' }),
    ),
  ).toEqual({ message: 'Invoice template updated for future invoices.' });
  expect(m.template).toHaveBeenCalledTimes(1);
});
it('preserves exact draft-branding acknowledgment after refresh failure', async () => {
  m.rpc.mockResolvedValue({ data: 8, error: null });
  expect((await refreshDraftQuotationBranding(settingsRevision, 7)).ok).toBe(
    true,
  );
});
it.each([null, 7, 9, {}, true])(
  'rejects an incorrect draft-branding version %s',
  async (data) => {
    m.rpc.mockResolvedValue({ data, error: null });
    expect((await refreshDraftQuotationBranding(settingsRevision, 7)).ok).toBe(
      false,
    );
    expect(m.refresh).not.toHaveBeenCalled();
  },
);
