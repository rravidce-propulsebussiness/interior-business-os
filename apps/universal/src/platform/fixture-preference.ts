const key = 'business_os_v3_test_workspace';

export const fixturePreference = {
  async read() {
    const value = globalThis.localStorage.getItem(key);
    return value === '1' ? 1 : 0;
  },
  async write(account: number) {
    globalThis.localStorage.setItem(key, String(account));
  },
};
