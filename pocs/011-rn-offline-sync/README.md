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
- `useConnectivity` hook: live status and connection type, plus a "last online" timestamp written to MMKV on every switch to or from online, so an app opened offline can still say how stale its data is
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
- Offline banner (`src/ui/OfflineBanner.tsx`) that says how many changes will sync on reconnect and when the device was last online. It shows only when the device is known to be offline, not while NetInfo is still checking, and it does not count writes that reconnecting will not send
- Sync status per write (`src/sync/syncStatus.ts`): Waiting, Sending, Retrying, On hold, Conflict or Rejected, each with a short reason. The status is worked out from the queue and the replayer's current activity instead of being stored, so it cannot disagree with the queue after a restart
- The replayer reports which write is being sent or failed last through `activity()` and `subscribe()`, read with `useSyncExternalStore`
- Tests for the three promises of the queue (`src/sync/queueGuarantees.test.ts`): ordering (also when the device clock jumps back), retry (same write and same id on every attempt, also after a restart) and dedupe (the app dying after the server applied a write does not apply it twice)
- A randomized test on top: 200 seeded runs mix lost requests, lost responses, failed disk removals and restarts, then check that the server applied every write exactly once and in order. A failure names its seed, so it can be repeated
- One screen with the network pill, the banner, the list of unsynced writes, and buttons that queue a sample note or an edit that will conflict. Every status has a text label, so color is never the only signal

## Run
```bash
yarn install    # scaffolded from: yarn create expo-app . --template blank-typescript
                # deps added with: yarn add @react-native-community/netinfo react-native-mmkv react-native-nitro-modules react-native-safe-area-context
yarn android    # MMKV v4 is a native (Nitro) module, so this builds a dev client (expo run:android); Expo Go cannot load it
yarn ios        # same on iOS (needs Xcode)
yarn start      # Metro only, once a dev client is installed
yarn test       # pure logic: connectivity mapping, last-online persistence, JSON store helpers, mutation queue, replay, sync status, queue guarantees (node:test)
yarn typecheck
```

To try it, toggle airplane mode (or turn off Wi-Fi on the simulator host): the pill switches to OFFLINE and the banner appears. Tap "Queue a sample note" a few times, force-quit and reopen: the notes are still listed as Waiting. Go back online and each one turns to Sending, then leaves the list (the demo server waits 800 ms per write so this is visible). Tap "Queue a stale edit" twice to see a Conflict, with the second edit On hold behind it.

Limits for now: the demo server lives in memory, so it resets when the app restarts. There is no screen to resolve a refused write yet (see [Conflict strategies](#conflict-strategies) for the options). A write that fails while the device stays online is tried again on the next reconnect or the next queued write, not on a timer.

## Conflict strategies
A conflict happens when two people change the same record and the second one had not seen the first change. Offline apps get more of them, because an edit can wait for hours before it is sent. Detecting the conflict and deciding who wins are separate steps: this POC detects it with a version check, and the strategy is what happens next.

### One example, five outcomes
A visit is planned for 10:00. At 09:00 a technician without signal moves it to **11:00**. At 09:30 the office moves it to **14:00**. The technician's phone reconnects at 12:00 and sends its edit.

| Strategy | Final time | What is lost |
|---|---|---|
| Last write wins, by arrival | 11:00 | The office's newer edit, with no warning to anyone |
| Last write wins, by edit time | 14:00 | The technician's edit. If the phone's clock is an hour fast, the office's edit instead |
| Server wins | 14:00 | The technician's edit, but the app knows and can say so |
| Merge by field | No answer | Nothing yet: both changed the same field, so it still needs one of the other rules |
| Keep both and ask (this POC) | 14:00 until someone decides | Nothing |

If the technician had changed the status instead of the time, merging by field would keep both edits. The other rules, applied to the whole record, would still drop one or ask.

### Last write wins (LWW) vs server wins

| | Last write wins | Server wins |
|---|---|---|
| Rule | Accept every write; the latest one replaces what is there | Refuse a write based on an old version; the server's copy stays |
| What the server needs | Nothing for arrival order; a timestamp per record or field for edit time | A version per record, checked in the same step as the write |
| Who loses | Whoever wrote first, even if they saved minutes ago | Whoever was offline |
| Is the loss visible? | No, the write reports success | Yes, the write is refused, so the app can tell the user |
| Extra work in the app | None | Undo the local change, show a message |
| Main risk | Silent data loss; by edit time it also trusts device clocks | People who are offline a lot keep losing their work |
| Good for | Values where only the latest matters: read position, theme, "last seen" | Data the server owns: prices, stock, permissions, a booking already confirmed |
| Bad for | Notes, forms, anything two people edit | Field work done mostly offline |

### What this POC does
The server decides with a version check, as in server wins, but the refused write is not thrown away. It stays in the queue as a Conflict together with the server's copy, and later edits to the same record are held behind it. That is the safe default: any of the strategies above can still be applied afterwards, while an overwritten value cannot be brought back.

The version belongs to the whole record, so two edits to different fields are also reported as a conflict, even though they could be merged.

### Applying a strategy here
No strategy is wired in yet. This is what each one takes with the current code:

- **Server wins:** `queue.remove(id)` for the refused write, then `replayer.run()`. A later edit to the same record was based on the same old version, so it is refused next and needs the same treatment.
- **Last write wins, by arrival:** the server skips the `baseVersion` check. Deduplication by mutation id must stay, or a retry could overwrite a newer edit.
- **Keep mine, after asking:** send the same payload again with `baseVersion` set to `issue.serverVersion`. If the record changed again meanwhile, this is refused again, so it never overwrites something the user has not seen.
  - Removing and re-queueing the write only works if nothing is queued behind it: `enqueue` adds to the end, so the old edit would land after newer ones. The queue needs a method that changes the write in place.
  - If the record was deleted (`serverValue` is null), an update is rejected. Bringing the record back takes a `create`.
- **Merge by field:** if the fields in the payload have not changed on the server, resend as in keep mine. Knowing that needs the values the user started from, and the queue stores only their version today.

### Choosing
1. Does losing the older value matter? If not, use last write wins.
2. Does the server own the value? Use server wins, and tell the user.
3. Do people usually edit different fields? Merge by field, and ask only when the same field changed.
4. Otherwise keep both and ask, as here.

The choice is per field or record type, not per app. Counters and lists are often better sent as operations ("add 1", "add tag") than as final values, because operations can be combined instead of competing.

## What I'd do in production
- Confirm reachability against our own API health endpoint (`NetInfo.configure({ reachabilityUrl })`) instead of the default public URL
- Encrypt the MMKV instance with a key held in the Keychain / Keystore if queued writes contain personal data
- Generate mutation ids with `expo-crypto` (`randomUUID`) instead of `Math.random`, since the server will use them as idempotency keys
- Report the unreadable entry count to monitoring, and cap the queue size
- Debounce flapping connectivity before triggering a replay or showing the banner
- Replace the demo server with an HTTP client that has a request timeout and maps 409 to conflict, other permanent 4xx to rejected, and 408, 429, 5xx and network errors to a retry
- Retry failed sends on a timer with backoff and jitter, so a short server outage does not wait for the next reconnect
- Have the API store idempotency keys in the same transaction as the write, and keep them longer than a device is likely to stay offline
- Add a conflict screen (keep mine, keep theirs) with an in-place retry in the queue, and store the starting values of edited fields so edits to different fields merge without asking
- Save the version the server returns in the local copy of the record, so the next edit starts from it

## Interview talking points
- Why `isConnected` alone is not enough: a phone on hotel Wi-Fi is connected but cannot reach the API; `isInternetReachable` covers that, and `null` means "not checked yet", not "online"
- Why MMKV over AsyncStorage for a write queue: synchronous reads at startup (no loading state before the queue is known), and writes land on disk immediately via memory-mapped files, so a crash right after enqueue does not lose the item
- Why one key per write: a single JSON array means rewriting every pending item on each enqueue, and one bad byte loses the whole queue
- Why each write gets an id on the device: if the response is lost after the server applied the write, the retry carries the same id and the server can ignore the duplicate
- Why versions and not timestamps for conflicts: device clocks are wrong often enough to silently drop someone's edit; a version check only asks "is this still the record you were looking at?"
- Last write wins vs server wins: both drop one edit. Last write wins does it silently, server wins refuses it, so the app can tell the user or offer the edit again
- Why "last" is ambiguous: by arrival, an edit made hours ago offline beats a newer one; by edit time, a wrong device clock decides
- Why one write at a time: sending in parallel is faster, but an edit could reach the server before the create it depends on
- Why `settle` removes the write last: if the app dies halfway, the write is sent again with the same id, the server gives the same answer, and nothing is lost or applied twice
- Why "exactly once" needs both sides: the device can only promise to send at least once, because a lost response looks the same as a lost request. The server ignoring repeated ids is what turns that into one effect
- Why dedupe goes by id and not by content: two identical edits can both be intended, so only a repeated id is a duplicate
- Why a seeded random test next to the example tests: the bugs in a sync queue sit in combinations (response lost, then a restart, then another edit) that nobody thinks to write by hand
- Why sync status is derived and not saved on each write: a stored "sending" flag would be wrong after a crash mid-send. Only the server's refusal is saved, because it cannot be worked out again
- Why storage sits behind an interface: the queue logic gets unit tested in Node with an in-memory store, and the storage engine can change without touching it

## Daily plan
- [x] Mon: Expo app, add netinfo + mmkv
- [x] Tue: Persistent mutation queue stored in MMKV
- [x] Wed: Replay on reconnect with ordering + conflict detection
- [x] Thu: Offline banner + per-item sync status UI
- [x] Fri: Queue unit tests (ordering, retry, dedupe)
- [x] Sat: README on conflict strategies (LWW vs server wins)
- [ ] Sun: weekly review in DEVLOG.md
