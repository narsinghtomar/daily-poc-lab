import type { KeyValueStore } from '../storage/kvStore.ts';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** A write the user made, as the app describes it. */
export type NewMutation = (
  | { kind: 'create' | 'update'; entity: string; entityId: string; payload: JsonObject }
  | { kind: 'delete'; entity: string; entityId: string }
) & {
  /**
   * Server version of the record the user was looking at. Leave it out if the
   * record has not reached the server yet. The server refuses the write if the
   * record has moved on since, which is how a conflict is detected.
   */
  baseVersion?: number;
};

/** Why the server refused a write. Sending it again unchanged would not help. */
export type MutationIssue =
  /** The record changed on the server first. `serverValue` is null if it was deleted. */
  | { reason: 'conflict'; serverVersion: number; serverValue: JsonObject | null }
  /** The server will never accept this write, for example failed validation. */
  | { reason: 'rejected'; message: string };

/** A write waiting on the device. */
export type Mutation = NewMutation & {
  /** Unique per write. Sent as the idempotency key when the write is replayed. */
  id: string;
  /** Position in the queue. Order never depends on the device clock. */
  seq: number;
  /** Epoch ms, for display only. */
  createdAt: number;
  /** Set once the server has refused the write. It stays queued until someone decides. */
  issue?: MutationIssue;
};

export interface MutationQueue {
  /** Persists the write, then returns it. Throws if storage rejects it. */
  enqueue(mutation: NewMutation): Mutation;
  /** Oldest pending write. */
  peek(): Mutation | undefined;
  /** Drops a write, sent or not. False if the id is not queued. */
  remove(id: string): boolean;
  /**
   * Call when the server has applied a write. Removes it, and moves later writes
   * to the same record onto the new version so they do not conflict with it.
   */
  settle(mutation: Mutation, version: number): void;
  /** Records why the server refused a write and keeps it queued. False if the id is not queued. */
  markIssue(id: string, issue: MutationIssue): boolean;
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

  const save = (mutation: Mutation) => store.set(keyOf(mutation.seq), JSON.stringify(mutation));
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
    settle(applied, version) {
      const next = items
        .filter((m) => m.id !== applied.id)
        .map((m) =>
          m.seq > applied.seq && isSameRecord(m, applied) && (m.baseVersion ?? 0) < version
            ? { ...m, baseVersion: version }
            : m,
        );
      // Remove last. If the app dies halfway, the write is sent again with the
      // same id, the server gives the same answer, and this runs again.
      next.filter((m) => !items.includes(m)).forEach(save);
      store.remove(keyOf(applied.seq));
      update(next);
    },
    markIssue(id, issue) {
      const item = items.find((m) => m.id === id);
      if (!item) return false;
      const marked = { ...item, issue };
      save(marked);
      update(items.map((m) => (m === item ? marked : m)));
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

export const isSameRecord = (a: NewMutation, b: NewMutation) => a.entity === b.entity && a.entityId === b.entityId;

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
    typeof v.entityId === 'string' &&
    (v.baseVersion === undefined || Number.isSafeInteger(v.baseVersion)) &&
    (v.issue === undefined || isIssue(v.issue));
  if (!hasBase) return false;
  if (v.kind === 'delete') return true;
  return (v.kind === 'create' || v.kind === 'update') && isObject(v.payload);
}

function isIssue(v: unknown): v is MutationIssue {
  if (!isObject(v)) return false;
  if (v.reason === 'rejected') return typeof v.message === 'string';
  return (
    v.reason === 'conflict' && Number.isSafeInteger(v.serverVersion) && (v.serverValue === null || isObject(v.serverValue))
  );
}

/** Hermes has no crypto.randomUUID. Time plus randomness is unique enough for one device. */
export function randomId(): string {
  const random = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}-${random()}${random()}`;
}
