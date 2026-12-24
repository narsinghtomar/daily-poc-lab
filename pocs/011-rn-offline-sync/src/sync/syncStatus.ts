import { isSameRecord, type Mutation } from '../queue/mutationQueue.ts';
import type { ReplayActivity } from './replayer.ts';

/**
 * Where one queued write stands.
 *
 * - `waiting`: stored on the device, not sent yet
 * - `sending`: on its way to the server
 * - `failed`: the last attempt did not get through, it will be tried again
 * - `blocked`: held back by a refused write to the same record
 * - `conflict`: refused, the record changed on the server first
 * - `rejected`: refused, the server will never accept it
 */
export type SyncStatus = 'waiting' | 'sending' | 'failed' | 'blocked' | 'conflict' | 'rejected';

export interface SyncItem {
  mutation: Mutation;
  status: SyncStatus;
}

/**
 * Status of every queued write, oldest first. Derived rather than stored, so it
 * cannot disagree with the queue after a restart.
 */
export function toSyncItems(mutations: readonly Mutation[], activity: ReplayActivity): SyncItem[] {
  const refused: Mutation[] = [];
  return mutations.map((mutation) => {
    if (mutation.issue) {
      refused.push(mutation);
      return { mutation, status: mutation.issue.reason };
    }
    if (refused.some((r) => isSameRecord(r, mutation))) return { mutation, status: 'blocked' };
    if (mutation.id === activity.sendingId) return { mutation, status: 'sending' };
    if (mutation.id === activity.failedId) return { mutation, status: 'failed' };
    return { mutation, status: 'waiting' };
  });
}

/** One line explaining the status to the user. */
export function describeStatus({ mutation, status }: SyncItem): string {
  switch (status) {
    case 'waiting':
      return 'Saved on this device';
    case 'sending':
      return 'Sending to the server';
    case 'failed':
      return 'Could not be sent, will try again';
    case 'blocked':
      return 'Held back by an earlier change to the same item';
    case 'conflict':
      return mutation.issue?.reason === 'conflict' && mutation.issue.serverValue === null
        ? 'Deleted on the server first'
        : 'Changed on the server first';
    case 'rejected':
      return mutation.issue?.reason === 'rejected' ? mutation.issue.message : 'Refused by the server';
  }
}

/** Text for the offline banner. Refused writes are left out: reconnecting will not send them. */
export function offlineMessage(items: readonly SyncItem[]): string {
  const count = items.filter((i) => i.status === 'waiting' || i.status === 'sending' || i.status === 'failed').length;
  if (count === 0) return 'Changes you make will be saved on this device.';
  return `${count} ${count === 1 ? 'change' : 'changes'} will sync when you are back online.`;
}
