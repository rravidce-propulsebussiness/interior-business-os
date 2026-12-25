import type { AsyncKeyValueStore } from './secure-session-storage';

export const sessionStorage: AsyncKeyValueStore = {
  async getItem(key) {
    return typeof localStorage === 'undefined'
      ? null
      : localStorage.getItem(key);
  },
  async setItem(key, value) {
    if (typeof localStorage === 'undefined')
      throw new Error('Persistent browser storage is unavailable');
    localStorage.setItem(key, value);
  },
  async removeItem(key) {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  },
};
