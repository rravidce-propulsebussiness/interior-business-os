import * as SecureStore from 'expo-secure-store';

const key = 'business_os_v3_test_workspace';

export const fixturePreference = {
  async read() {
    const value = await SecureStore.getItemAsync(key);
    return value === '1' ? 1 : 0;
  },
  async write(account: number) {
    await SecureStore.setItemAsync(key, String(account), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
};
