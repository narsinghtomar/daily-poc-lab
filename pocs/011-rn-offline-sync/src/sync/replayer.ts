import { isSameRecord, type Mutation, type MutationIssue, type MutationQueue } from '../queue/mutationQueue.ts';

/** What the server decided about one write. */
export type SendResult =
  | { status: 'applied'; version: number }
  | { status: 'refused'; issue: MutationIssue };

/**
 * Sends one write. Use `mutation.id` as the idempotency key.
 * Throw when the outcome is unknown (network error, timeout, 5xx): the write
 * is kept and sent again later. It must time out, or replay waits forever.
 */
export type SendMutation = (mutation: Mutation) => Promise<SendResult>;

/**
 * - `drained`: every write that can be sent has been sent
 * - `offline`: stopped, or never started, because there is no connection
 * - `failed`: a write failed and is still queued, so the pass stopped there
 * - `busy`: another pass is running and will pick up the new writes
 */
export type ReplayOutcome = 'drained' | 'offline' | 'failed' | 'busy';

/** What the replayer is doing right now. Kept in memory only: after a restart nothing is in flight. */
export interface ReplayActivity {
  /** The write being sent. */
  sendingId?: string;
  /** The write whose last attempt failed. Cleared when a new attempt starts. */
  failedId?: string;
}

export interface Replayer {
  /** Report connectivity changes. Going online starts a pass. */
  setOnline(online: boolean): Promise<ReplayOutcome>;
  /** Starts a pass if online and idle. Call it after queueing a write. */
  run(): Promise<ReplayOutcome>;
  /** The same object until the activity changes. */
  activity(): ReplayActivity;
  /** Calls `listener` when the activity changes. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface ReplayerOptions {
  queue: MutationQueue;
  send: SendMutation;
  onError?: (error: unknown, mutation: Mutation) => void;
}

/**
 * Sends queued writes to the server, oldest first and one at a time.
 *
 * A failed send stops the pass, because skipping ahead would break the order.
 * A refused write (conflict or rejection) only holds back later writes to the
 * same record, which were made on top of it. Other records carry on.
 */
export function createReplayer({ queue, send, onError }: ReplayerOptions): Replayer {
  let online = false;
  let running = false;
  let requestedWhileRunning = false;
  let activity: ReplayActivity = {};
  const listeners = new Set<() => void>();

  const setActivity = (next: ReplayActivity) => {
    activity = next;
    listeners.forEach((listener) => listener());
  };

  async function run(): Promise<ReplayOutcome> {
    if (!online) return 'offline';
    if (running) {
      requestedWhileRunning = true;
      return 'busy';
    }
    running = true;
    requestedWhileRunning = false;
    try {
      while (online) {
        const mutation = nextSendable(queue.list());
        if (!mutation) return 'drained';
        setActivity({ sendingId: mutation.id });
        try {
          const result = await send(mutation);
          if (result.status === 'applied') queue.settle(mutation, result.version);
          else queue.markIssue(mutation.id, result.issue);
          setActivity({});
        } catch (error) {
          setActivity({ failedId: mutation.id });
          onError?.(error, mutation);
          // The connection may have dropped and come back during this send. That
          // reconnect found us busy, so honour it here instead of losing it.
          if (!requestedWhileRunning) return online ? 'failed' : 'offline';
          requestedWhileRunning = false;
        }
      }
      return 'offline';
    } finally {
      running = false;
    }
  }

  return {
    run,
    setOnline(next) {
      online = next;
      return run();
    },
    activity: () => activity,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Oldest write that is not refused and not queued behind a refused write to the same record. */
export function nextSendable(items: readonly Mutation[]): Mutation | undefined {
  const refused: Mutation[] = [];
  for (const item of items) {
    if (item.issue) refused.push(item);
    else if (!refused.some((r) => isSameRecord(r, item))) return item;
  }
  return undefined;
}
