import { useSyncExternalStore } from 'react';
import type { ReplayActivity, Replayer } from './replayer.ts';

/** Which write is being sent or failed last. Re-renders when that changes. */
export function useReplayActivity(replayer: Replayer): ReplayActivity {
  return useSyncExternalStore(replayer.subscribe, replayer.activity);
}
