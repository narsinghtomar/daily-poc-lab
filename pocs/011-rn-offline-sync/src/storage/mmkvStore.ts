import { createMMKV } from 'react-native-mmkv';
import type { KeyValueStore } from './kvStore.ts';

/**
 * One MMKV instance for the app's sync state, kept apart from any other
 * storage so it can be cleared (for example on logout) without side effects.
 * MMKV is synchronous and memory-mapped, so reads on startup do not need an
 * async loading state the way AsyncStorage does.
 */
const mmkv = createMMKV({ id: 'offline-sync' });

export const appStore: KeyValueStore = {
  getString: (key) => mmkv.getString(key),
  set: (key, value) => mmkv.set(key, value),
  remove: (key) => {
    mmkv.remove(key);
  },
  getAllKeys: () => mmkv.getAllKeys(),
};
