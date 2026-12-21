import { readJson, writeJson, type KeyValueStore } from '../storage/kvStore.ts';

/**
 * What the sync layer cares about, reduced from NetInfo's state.
 *
 * - `online`: connected and the internet is reachable, safe to replay writes
 * - `offline`: no connection, or connected but the reachability check failed
 *   (captive portal, router with no uplink)
 * - `unknown`: NetInfo has not answered yet, or reachability is still being
 *   checked. Do not replay and do not show an offline banner.
 */
export type Connectivity = 'online' | 'offline' | 'unknown';

/** The two NetInfo fields this decision depends on. */
export interface NetSnapshot {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
}

export function toConnectivity({ isConnected, isInternetReachable }: NetSnapshot): Connectivity {
  if (isConnected === false || isInternetReachable === false) return 'offline';
  if (isConnected === true && isInternetReachable === true) return 'online';
  return 'unknown';
}

const LAST_ONLINE_KEY = 'network.lastOnlineAt';

const isTimestamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Remembers when the device was last online, so it survives app restarts. */
export function recordLastOnline(store: KeyValueStore, now: number): void {
  writeJson(store, LAST_ONLINE_KEY, now);
}

export function readLastOnline(store: KeyValueStore): number | undefined {
  return readJson(store, LAST_ONLINE_KEY, isTimestamp);
}

/** Short, human text for "last online" in the status card. */
export function formatSince(then: number | undefined, now: number): string {
  if (then === undefined) return 'never';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}
