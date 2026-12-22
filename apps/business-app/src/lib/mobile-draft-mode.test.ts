import { afterEach, expect, it, vi } from 'vitest';
import { usesPhoneDraft } from '../app/dashboard/phone-draft-mode';

const device = vi.hoisted(() => ({ bridge: false, offline: false }));
vi.mock('../app/dashboard/phone-editor', () => ({
  hasPhone: () => device.bridge,
  phoneOffline: () => device.offline,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  device.bridge = false;
  device.offline = false;
});

it('keeps the native draft binding throughout an offline, sync, offline cycle', () => {
  vi.stubGlobal('window', { businessBundledWorkspace: true });
  device.bridge = true;
  for (const offline of [true, false, true]) {
    device.offline = offline;
    expect(usesPhoneDraft()).toBe(true);
  }
  device.bridge = false;
  expect(usesPhoneDraft()).toBe(false);
});

it('preserves the hosted and server rendering paths', () => {
  expect(usesPhoneDraft()).toBe(false);
  vi.stubGlobal('window', {});
  device.bridge = true;
  expect(usesPhoneDraft()).toBe(false);
  device.offline = true;
  expect(usesPhoneDraft()).toBe(true);
});
