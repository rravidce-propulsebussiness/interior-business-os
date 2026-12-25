import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { createChunkedSessionStorage } from './secure-session-storage';

export const sessionStorage = createChunkedSessionStorage(
  {
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) =>
      SecureStore.setItemAsync(key, value, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }),
    removeItem: (key) => SecureStore.deleteItemAsync(key),
  },
  randomUUID,
);
