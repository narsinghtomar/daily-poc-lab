import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatSince, readLastOnline, recordLastOnline, toConnectivity } from './connectivity.ts';
import { createMemoryStore } from '../storage/kvStore.ts';

test('connected and reachable is online', () => {
  assert.equal(toConnectivity({ isConnected: true, isInternetReachable: true }), 'online');
});

test('no connection is offline whatever reachability says', () => {
  assert.equal(toConnectivity({ isConnected: false, isInternetReachable: null }), 'offline');
  assert.equal(toConnectivity({ isConnected: false, isInternetReachable: true }), 'offline');
});

test('connected but unreachable (captive portal) is offline', () => {
  assert.equal(toConnectivity({ isConnected: true, isInternetReachable: false }), 'offline');
});

test('reachability still being checked is unknown, not online', () => {
  assert.equal(toConnectivity({ isConnected: true, isInternetReachable: null }), 'unknown');
});

test('before NetInfo answers the state is unknown', () => {
  assert.equal(toConnectivity({ isConnected: null, isInternetReachable: null }), 'unknown');
});

test('last online timestamp persists in the store', () => {
  const store = createMemoryStore();
  assert.equal(readLastOnline(store), undefined);
  recordLastOnline(store, 1_700_000_000_000);
  assert.equal(readLastOnline(store), 1_700_000_000_000);
});

test('an invalid stored timestamp is ignored and cleared', () => {
  const store = createMemoryStore({ 'network.lastOnlineAt': '"yesterday"' });
  assert.equal(readLastOnline(store), undefined);
  assert.deepEqual(store.getAllKeys(), []);
});

test('formatSince buckets elapsed time', () => {
  const now = 10_000_000_000;
  assert.equal(formatSince(undefined, now), 'never');
  assert.equal(formatSince(now - 5_000, now), 'just now');
  assert.equal(formatSince(now + 5_000, now), 'just now');
  assert.equal(formatSince(now - 3 * 60_000, now), '3 min ago');
  assert.equal(formatSince(now - 2 * 3_600_000, now), '2 h ago');
  assert.equal(formatSince(now - 3 * 86_400_000, now), '3 d ago');
});
