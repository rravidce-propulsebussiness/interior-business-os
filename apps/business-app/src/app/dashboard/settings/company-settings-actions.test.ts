import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  active: vi.fn(),
  user: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.refresh }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.active,
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: { requireAuthenticatedUser: mocks.user },
  }),
}));
import { deliverCompanySettings } from '../../api/mobile/editor/company-settings';
import { COMPANY_SETTINGS_SECTIONS } from './company-settings-types';
import {
  settingsCommand,
  settingsDatabaseReceipt,
  settingsOrg,
  settingsOtherOrg,
  settingsSubmission,
} from './company-settings.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: settingsOrg });
  mocks.user.mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111' });
});
it.each(COMPANY_SETTINGS_SECTIONS)(
  'delivers %s only through its exact retained canonical receipt',
  async (section) => {
    mocks.rpc.mockResolvedValue({
      data: settingsDatabaseReceipt(section),
      error: null,
    });
    const command = settingsCommand(section);
    expect(await deliverCompanySettings(command, settingsSubmission)).toEqual({
      ok: true,
      ...command,
      submissionId: settingsSubmission,
      result: settingsDatabaseReceipt(section).result,
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'company_settings_commit',
      {
        p_org: settingsOrg,
        p_submission: settingsSubmission,
        p_target: command.target,
        p_values: command.values,
      },
    );
  },
);
it('uses lookup-only recovery without refresh or a mutating RPC', async () => {
  const command = settingsCommand('company');
  mocks.rpc.mockResolvedValue({
    data: settingsDatabaseReceipt('company'),
    error: null,
  });
  expect(
    (await deliverCompanySettings(command, settingsSubmission, true)).ok,
  ).toBe(true);
  expect(mocks.rpc.mock.calls[0]?.[0]).toBe('company_settings_receipt_read');
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('holds unknown receipts without dispatching them', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect(
    (
      await deliverCompanySettings(
        settingsCommand('company'),
        settingsSubmission,
        true,
      )
    ).ok,
  ).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc.mock.calls[0]?.[0]).toBe('company_settings_receipt_read');
});
it('preserves accepted settings when view refresh throws', async () => {
  mocks.rpc.mockResolvedValue({
    data: settingsDatabaseReceipt('branding'),
    error: null,
  });
  mocks.refresh.mockImplementation(() => {
    throw Error('Refresh unavailable');
  });
  expect(
    (
      await deliverCompanySettings(
        settingsCommand('branding'),
        settingsSubmission,
      )
    ).ok,
  ).toBe(true);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it.each([
  'organization',
  'submission',
  'target',
  'raw',
  'record',
  'version',
  'extra',
  'empty',
])('holds a substituted acknowledgment: %s', async (fault) => {
  const receipt = settingsDatabaseReceipt('company');
  if (fault === 'organization') receipt.organization_id = settingsOtherOrg;
  if (fault === 'submission') receipt.submission_id = settingsOtherOrg;
  if (fault === 'target') receipt.target.title = 'A different source';
  if (fault === 'raw')
    receipt.values = {
      ...receipt.values,
      tradeName: 'Example Company',
    } as never;
  if (fault === 'record') receipt.result.recordId = settingsOtherOrg;
  if (fault === 'version') receipt.result.version++;
  const data =
    fault === 'extra'
      ? { ...receipt, accepted: true }
      : fault === 'empty'
        ? {}
        : receipt;
  mocks.rpc.mockResolvedValue({ data, error: null });
  expect(
    (
      await deliverCompanySettings(
        settingsCommand('company'),
        settingsSubmission,
      )
    ).ok,
  ).toBe(false);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('refuses cross-company dispatch or lookup before any RPC', async () => {
  mocks.active.mockResolvedValue({ organizationId: settingsOtherOrg });
  for (const lookup of [false, true])
    expect(
      (
        await deliverCompanySettings(
          settingsCommand('company'),
          settingsSubmission,
          lookup,
        )
      ).ok,
    ).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it.each([false, true])(
  'does not automatically retry after transport uncertainty, lookup=%s',
  async (lookup) => {
    mocks.rpc.mockRejectedValue(Error('Response lost'));
    expect(
      (
        await deliverCompanySettings(
          settingsCommand('company'),
          settingsSubmission,
          lookup,
        )
      ).ok,
    ).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  },
);

it('reads exact historical astral branding receipts without permitting a new oversized raw dispatch', async () => {
  const command = settingsCommand('branding');
  command.values = {
    ...command.values,
    defaultTerms: '😀'.repeat(9000),
  } as typeof command.values;
  const receipt = {
    ...settingsDatabaseReceipt('branding'),
    values: command.values,
  };
  mocks.rpc.mockResolvedValue({ data: receipt, error: null });
  expect(
    await deliverCompanySettings(command, settingsSubmission, true),
  ).toEqual({
    ok: true,
    ...command,
    submissionId: settingsSubmission,
    result: receipt.result,
  });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    'company_settings_receipt_read',
    {
      p_org: settingsOrg,
      p_submission: settingsSubmission,
      p_target: command.target,
      p_values: command.values,
    },
  );
  mocks.rpc.mockClear();
  expect(
    (await deliverCompanySettings(command, settingsSubmission, false)).ok,
  ).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
