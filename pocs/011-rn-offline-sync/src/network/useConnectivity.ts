import { useEffect, useState } from 'react';
import { useNetInfo } from '@react-native-community/netinfo';
import type { KeyValueStore } from '../storage/kvStore.ts';
import { readLastOnline, recordLastOnline, toConnectivity, type Connectivity } from './connectivity.ts';

export interface ConnectivityInfo {
  status: Connectivity;
  /** NetInfo connection type, e.g. "wifi", "cellular", "none". */
  type: string;
  /** Epoch ms of the last time the device was online, persisted across launches. */
  lastOnlineAt: number | undefined;
}

/**
 * Live connectivity for the UI and the replayer.
 * Writes the last-online timestamp to storage on every switch to or from
 * online, so an app opened offline can still say how stale its data is.
 */
export function useConnectivity(store: KeyValueStore): ConnectivityInfo {
  const net = useNetInfo();
  const status = toConnectivity(net);
  const [lastOnlineAt, setLastOnlineAt] = useState(() => readLastOnline(store));

  useEffect(() => {
    if (status !== 'online') return;
    const record = () => {
      const now = Date.now();
      recordLastOnline(store, now);
      setLastOnlineAt(now);
    };
    record();
    // Again when the connection drops, or "last online" would show when the
    // online period started instead of when it ended.
    return record;
  }, [status, store]);

  return { status, type: net.type, lastOnlineAt };
}
