import { useSyncExternalStore } from 'react';
import type { Mutation, MutationQueue } from './mutationQueue.ts';

/** Pending writes, oldest first. Re-renders when the queue changes. */
export function usePendingMutations(queue: MutationQueue): readonly Mutation[] {
  return useSyncExternalStore(queue.subscribe, queue.list);
}
