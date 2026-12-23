# 011 · Offline mutation queue with NetInfo + MMKV

**Stack:** React Native · **Week:** 9 · **Status:** in progress

## Problem
Field and mobile users often lose signal mid-task. If a write (create, edit, delete) fails while offline, it is either lost or the user is blocked. This POC queues writes on the device, keeps them across app restarts, sends them in order when the connection returns, and detects when someone else changed the same record in the meantime.

## What this POC shows
- Expo (SDK 58, TypeScript) app with `@react-native-community/netinfo` for connectivity and `react-native-mmkv` v4 (Nitro Modules) for synchronous, persistent storage
- NetInfo state reduced to three values in a pure function (`src/network/connectivity.ts`): `online` only when connected **and** the internet is reachable, `offline` when disconnected or the reachability check fails (captive portal), `unknown` while NetInfo is still checking, so the app neither replays nor shows an offline banner on a guess
- A small `KeyValueStore` interface (`src/storage/kvStore.ts`) that MMKV implements on device and an in-memory store implements in tests, so persistence logic runs in plain Node
- `readJson` validates stored values on read: missing keys return `undefined`, and corrupt JSON or a value with the wrong shape (for example from an older app version) is removed so it cannot crash every launch
- A dedicated MMKV instance (`id: 'offline-sync'`) for sync state, so it can be cleared on its own
- `useConnectivity` hook: live status and connection type, plus a "last online" timestamp written to MMKV on every switch to online, so an app opened offline can still say how stale its data is
- Persistent first-in, first-out mutation queue (`src/queue/mutationQueue.ts`): each write is saved to MMKV before `enqueue` returns and is loaded again on launch
- One MMKV key per write (`queue.mutation.<seq>`) instead of one big JSON array, so adding a write does not rewrite the whole queue and one damaged entry cannot take the others with it
- Order comes from a sequence number, not the device clock, which users and networks can change
- Queued entries that cannot be read (corrupt, or written by another app version) are skipped but kept on disk and counted, because they may be the only copy of a user's work
- `usePendingMutations` hook built on `useSyncExternalStore`
- Replay on reconnect (`src/sync/replayer.ts`): oldest first, one write at a time. A failed send stops the pass, because skipping ahead would break the order. Overlapping triggers never start a second pass
- Conflict detection with versions: each write carries the record version it was based on (`baseVersion`), and the server refuses it if the record has moved on. The refused write stays in the queue with the server's copy, across restarts
- A refused write only holds back later writes to the same record. Other records carry on
- Several offline edits to one record do not conflict with each other: when one is applied, the later ones move to the new version (`settle`)
- An in-memory demo server (`src/sync/demoServer.ts`), used by the app and the tests, that applies each mutation id once and checks versions
- Status screen with an online/offline/unknown pill, connection type, last online time, pending and refused write counts, and buttons that queue a sample note or an edit that will conflict

## Run
```bash
yarn install    # scaffolded from: yarn create expo-app . --template blank-typescript
                # deps added with: yarn add @react-native-community/netinfo react-native-mmkv react-native-nitro-modules
yarn android    # MMKV v4 is a native (Nitro) module, so this builds a dev client (expo run:android); Expo Go cannot load it
yarn ios        # same on iOS (needs Xcode)
yarn start      # Metro only, once a dev client is installed
yarn test       # pure logic: connectivity mapping, last-online persistence, JSON store helpers, mutation queue, replay (node:test)
yarn typecheck
```

To try it, toggle airplane mode (or turn off Wi-Fi on the simulator host): the pill switches to OFFLINE, and "Last online" keeps the time across an app restart. While offline, tap "Queue a sample note" a few times, force-quit and reopen: the pending count is still there. Go back online and it drops to 0. Tap "Queue a stale edit" to see a conflict: the write is refused and stays pending.

Limits for now: the demo server lives in memory, so it resets when the app restarts. There is no screen to resolve a refused write yet. A write that fails while the device stays online is tried again on the next reconnect or the next queued write, not on a timer.

## What I'd do in production
- Confirm reachability against our own API health endpoint (`NetInfo.configure({ reachabilityUrl })`) instead of the default public URL
- Encrypt the MMKV instance with a key held in the Keychain / Keystore if queued writes contain personal data
- Generate mutation ids with `expo-crypto` (`randomUUID`) instead of `Math.random`, since the server will use them as idempotency keys
- Report the unreadable entry count to monitoring, and cap the queue size
- Debounce flapping connectivity before triggering a replay
- Replace the demo server with an HTTP client that has a request timeout and maps 409 to conflict, other permanent 4xx to rejected, and 408, 429, 5xx and network errors to a retry
- Retry failed sends on a timer with backoff and jitter, so a short server outage does not wait for the next reconnect
- Save the version the server returns in the local copy of the record, so the next edit starts from it

## Interview talking points
- Why `isConnected` alone is not enough: a phone on hotel Wi-Fi is connected but cannot reach the API; `isInternetReachable` covers that, and `null` means "not checked yet", not "online"
- Why MMKV over AsyncStorage for a write queue: synchronous reads at startup (no loading state before the queue is known), and writes land on disk immediately via memory-mapped files, so a crash right after enqueue does not lose the item
- Why one key per write: a single JSON array means rewriting every pending item on each enqueue, and one bad byte loses the whole queue
- Why each write gets an id on the device: if the response is lost after the server applied the write, the retry carries the same id and the server can ignore the duplicate
- Why versions and not timestamps for conflicts: device clocks are wrong often enough to silently drop someone's edit; a version check only asks "is this still the record you were looking at?"
- Why one write at a time: sending in parallel is faster, but an edit could reach the server before the create it depends on
- Why `settle` removes the write last: if the app dies halfway, the write is sent again with the same id, the server gives the same answer, and nothing is lost or applied twice
- Why storage sits behind an interface: the queue logic gets unit tested in Node with an in-memory store, and the storage engine can change without touching it

## Daily plan
- [x] Mon: Expo app, add netinfo + mmkv
- [x] Tue: Persistent mutation queue stored in MMKV
- [x] Wed: Replay on reconnect with ordering + conflict detection
- [ ] Thu: Offline banner + per-item sync status UI
- [ ] Fri: Queue unit tests (ordering, retry, dedupe)
- [ ] Sat: README on conflict strategies (LWW vs server wins)
- [ ] Sun: weekly review in DEVLOG.md
