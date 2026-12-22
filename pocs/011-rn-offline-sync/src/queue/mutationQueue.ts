import type { KeyValueStore } from '../storage/kvStore.ts';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** A write the user made, as the app describes it. */
export type NewMutation =
  | { kind: 'create' | 'update'; entity: string; entityId: string; payload: JsonObject }
  | { kind: 'delete'; entity: string; entityId: string };

/** A write waiting on the device. */
export type Mutation = NewMutation & {
  /** Unique per write. Sent as the idempotency key when the write is replayed. */
  id: string;
  /** Position in the queue. Order never depends on the device clock. */
  seq: number;
  /** Epoch ms, for display only. */
  createdAt: number;
};

export interface MutationQueue {
  /** Persists the write, then returns it. Throws if storage rejects it. */
  enqueue(mutation: NewMutation): Mutation;
  /** Oldest pending write. */
  peek(): Mutation | undefined;
  /** Removes a write once the server has accepted it. False if the id is not queued. */
  remove(id: string): boolean;
  /** Pending writes, oldest first. The same array until the queue changes. */
  list(): readonly Mutation[];
  /** Stored entries that could not be read. They are kept on disk, not deleted. */
  unreadableCount(): number;
  /** Calls `listener` after every change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface QueueOptions {
  now?: () => number;
  createId?: () => string;
}

const KEY_PREFIX = 'queue.mutation.';
const keyOf = (seq: number) => `${KEY_PREFIX}${seq}`;

/**
 * First-in, first-out queue of writes that survives app restarts.
 *
 * Each write has its own key, so adding one costs the same however long the
 * queue is, and one damaged entry cannot take the others with it. Create a
 * single queue per store: the in-memory list is loaded once, at creation.
 */
export function createMutationQueue(store: KeyValueStore, options: QueueOptions = {}): MutationQueue {
  const { now = Date.now, createId = randomId } = options;
  const loaded = load(store);
  const listeners = new Set<() => void>();
  let items: readonly Mutation[] = loaded.items;
  let nextSeq = loaded.nextSeq;

  const update = (next: readonly Mutation[]) => {
    items = next;
    listeners.forEach((listener) => listener());
  };

  return {
    enqueue(mutation) {
      const raw = JSON.stringify({ ...mutation, id: createId(), seq: nextSeq, createdAt: now() });
      // Disk first: a write is only reported as queued once it is stored.
      store.set(keyOf(nextSeq), raw);
      nextSeq += 1;
      // Keep the stored copy, so later edits to the caller's payload cannot leak in.
      const queued = JSON.parse(raw) as Mutation;
      update([...items, queued]);
      return queued;
    },
    peek: () => items[0],
    remove(id) {
      const item = items.find((m) => m.id === id);
      if (!item) return false;
      store.remove(keyOf(item.seq));
      update(items.filter((m) => m !== item));
      return true;
    },
    list: () => items,
    unreadableCount: () => loaded.unreadable,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function load(store: KeyValueStore) {
  const items: Mutation[] = [];
  let unreadable = 0;
  let nextSeq = 1;

  for (const key of store.getAllKeys()) {
    if (!key.startsWith(KEY_PREFIX)) continue;
    const seq = Number(key.slice(KEY_PREFIX.length));
    // Count unreadable entries too, so a new write never overwrites one.
    if (Number.isSafeInteger(seq)) nextSeq = Math.max(nextSeq, seq + 1);
    const item = parseMutation(store.getString(key));
    if (item && item.seq === seq) items.push(item);
    else unreadable += 1;
  }

  // The store returns keys in no particular order.
  items.sort((a, b) => a.seq - b.seq);
  return { items, unreadable, nextSeq };
}

function parseMutation(raw: string | undefined): Mutation | undefined {
  if (raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return isMutation(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isMutation(v: unknown): v is Mutation {
  if (!isObject(v)) return false;
  const hasBase =
    typeof v.id === 'string' &&
    Number.isSafeInteger(v.seq) &&
    typeof v.createdAt === 'number' &&
    typeof v.entity === 'string' &&
    typeof v.entityId === 'string';
  if (!hasBase) return false;
  if (v.kind === 'delete') return true;
  return (v.kind === 'create' || v.kind === 'update') && isObject(v.payload);
}

/** Hermes has no crypto.randomUUID. Time plus randomness is unique enough for one device. */
export function randomId(): string {
  const random = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}-${random()}${random()}`;
}
