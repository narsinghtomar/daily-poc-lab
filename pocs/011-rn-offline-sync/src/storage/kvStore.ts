/**
 * The small slice of a synchronous key-value store the app needs.
 *
 * MMKV implements it on device (see mmkvStore.ts); `createMemoryStore` backs
 * unit tests in plain Node. Anything that persists state (the mutation queue,
 * the last-online timestamp) depends on this interface, never on MMKV directly.
 */
export interface KeyValueStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  getAllKeys(): string[];
}

export function createMemoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const data = new Map(Object.entries(initial));
  return {
    getString: (key) => data.get(key),
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
    getAllKeys: () => [...data.keys()],
  };
}

/**
 * Reads a JSON value and checks its shape.
 *
 * Returns `undefined` when the key is missing, the JSON is corrupt, or the
 * value fails `isValid` (for example data written by an older app version).
 * A bad value is removed so it cannot fail again on every launch.
 */
export function readJson<T>(store: KeyValueStore, key: string, isValid: (value: unknown) => value is T): T | undefined {
  const raw = store.getString(key);
  if (raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (isValid(value)) return value;
  } catch {
    // fall through: corrupt JSON is treated like an invalid value
  }
  store.remove(key);
  return undefined;
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  store.set(key, JSON.stringify(value));
}
