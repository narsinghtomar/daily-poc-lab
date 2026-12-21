# 011 · Offline mutation queue with NetInfo + MMKV

**Stack:** React Native · **Week:** 9 · **Status:** in progress

## Problem
Field and mobile users often lose signal mid-task. If a write (create, edit, delete) fails while offline, it is either lost or the user is blocked. This POC queues writes on the device, keeps them across app restarts, and replays them in order when the connection returns.

## What this POC shows
- Expo (SDK 58, TypeScript) app with `@react-native-community/netinfo` for connectivity and `react-native-mmkv` v4 (Nitro Modules) for synchronous, persistent storage
- NetInfo state reduced to three values in a pure function (`src/network/connectivity.ts`): `online` only when connected **and** the internet is reachable, `offline` when disconnected or the reachability check fails (captive portal), `unknown` while NetInfo is still checking, so the app neither replays nor shows an offline banner on a guess
- A small `KeyValueStore` interface (`src/storage/kvStore.ts`) that MMKV implements on device and an in-memory store implements in tests, so persistence logic runs in plain Node
- `readJson` validates stored values on read: missing keys return `undefined`, and corrupt JSON or a value with the wrong shape (for example from an older app version) is removed so it cannot crash every launch
- A dedicated MMKV instance (`id: 'offline-sync'`) for sync state, so it can be cleared on its own
- `useConnectivity` hook: live status and connection type, plus a "last online" timestamp written to MMKV on every switch to online, so an app opened offline can still say how stale its data is
- Status screen with an online/offline/unknown pill, connection type and last online time

## Run
```bash
yarn install    # scaffolded from: yarn create expo-app . --template blank-typescript
                # deps added with: yarn add @react-native-community/netinfo react-native-mmkv react-native-nitro-modules
yarn android    # MMKV v4 is a native (Nitro) module, so this builds a dev client (expo run:android); Expo Go cannot load it
yarn ios        # same on iOS (needs Xcode)
yarn start      # Metro only, once a dev client is installed
yarn test       # pure logic: connectivity mapping, last-online persistence, JSON store helpers (node:test)
yarn typecheck
```

To try it, toggle airplane mode (or turn off Wi-Fi on the simulator host): the pill switches to OFFLINE, and "Last online" keeps the time across an app restart.

## What I'd do in production
- Confirm reachability against our own API health endpoint (`NetInfo.configure({ reachabilityUrl })`) instead of the default public URL
- Encrypt the MMKV instance with a key held in the Keychain / Keystore if queued writes contain personal data
- Debounce flapping connectivity before triggering a replay

## Interview talking points
- Why `isConnected` alone is not enough: a phone on hotel Wi-Fi is connected but cannot reach the API; `isInternetReachable` covers that, and `null` means "not checked yet", not "online"
- Why MMKV over AsyncStorage for a write queue: synchronous reads at startup (no loading state before the queue is known), and writes land on disk immediately via memory-mapped files, so a crash right after enqueue does not lose the item
- Why storage sits behind an interface: the queue logic gets unit tested in Node with an in-memory store, and the storage engine can change without touching it

## Daily plan
- [x] Mon: Expo app, add netinfo + mmkv
- [ ] Tue: Persistent mutation queue stored in MMKV
- [ ] Wed: Replay on reconnect with ordering + conflict detection
- [ ] Thu: Offline banner + per-item sync status UI
- [ ] Fri: Queue unit tests (ordering, retry, dedupe)
- [ ] Sat: README on conflict strategies (LWW vs server wins)
- [ ] Sun: weekly review in DEVLOG.md
