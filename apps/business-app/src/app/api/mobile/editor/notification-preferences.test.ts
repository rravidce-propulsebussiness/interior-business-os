import { expect, it, vi, beforeEach } from 'vitest';
import { preferenceSchema } from '@business-os/core/automation';
import { applyPreferences } from './notification-preferences';

const api = vi.hoisted(() => ({
  savePreferences: vi.fn(),
  preferences: vi.fn(),
  context: { organizationId: 'org', userId: 'user' },
}));
vi.mock('../../../dashboard/automations/service', () => ({
  automationServices: async (permission: string) => {
    if (permission !== 'notification.manage_preferences')
      throw Error('Unexpected permission');
    return { context: api.context, automation: api };
  },
}));
const configuration = preferenceSchema.parse({ email: true });
const command = { version: 4, configuration };
const submit = () => applyPreferences('user:org', 'submission', command);
beforeEach(() => {
  vi.resetAllMocks();
});
it('checks current owner and exact input before any save', async () => {
  expect(await applyPreferences('other:org', 'submission', command)).toEqual({
    ok: false,
  });
  expect(
    await applyPreferences('user:org', 'submission', {
      ...command,
      version: -1,
    }),
  ).toEqual({ ok: false });
  expect(api.savePreferences).not.toHaveBeenCalled();
});
it('returns the next authoritative version', async () => {
  api.savePreferences.mockResolvedValue(5);
  expect(await submit()).toEqual({
    ok: true,
    version: 5,
    configuration,
    submissionId: 'submission',
    owner: 'user:org',
  });
  expect(api.preferences).not.toHaveBeenCalled();
});
it('reads once after a lost response without replaying', async () => {
  api.savePreferences.mockRejectedValue(Error('lost'));
  api.preferences.mockResolvedValue({ version: 5, configuration });
  expect(await submit()).toMatchObject({ ok: true, version: 5 });
  expect(api.savePreferences).toHaveBeenCalledTimes(1);
  expect(api.preferences).toHaveBeenCalledTimes(1);
});
it('holds conflicting versions and changed values', async () => {
  api.savePreferences.mockRejectedValue(Error('conflict'));
  api.preferences
    .mockResolvedValueOnce({ version: 6, configuration })
    .mockResolvedValueOnce({
      version: 5,
      configuration: { ...configuration, email: false },
    });
  expect(await submit()).toEqual({ ok: false });
  expect(await submit()).toEqual({ ok: false });
});
