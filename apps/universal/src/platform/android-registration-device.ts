import type { AndroidRegistrationPort } from '../auth/android-registration-workflow';

export const androidRegistrationDevice: AndroidRegistrationPort = {
  available: () => false,
  requestId: () => '',
  async token() {
    return { status: 'unavailable', reason: 'Native Android is required' };
  },
};
