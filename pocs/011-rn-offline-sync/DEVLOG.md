# Devlog · 011

- 2026-12-21 (W9 Mon): Scaffold Expo offline sync app with NetInfo connectivity and MMKV storage
- 2026-12-22 (W9 Tue): Add persistent mutation queue stored in MMKV with one key per write
- 2026-12-23 (W9 Wed): Replay queued writes in order on reconnect and detect version conflicts
- 2026-12-24 (W9 Thu): Add offline banner and per-item sync status list
- 2026-12-25 (W9 Fri): Add queue tests for ordering, retry and dedupe with random failures
- 2026-12-26 (W9 Sat): Document conflict strategies and compare last write wins with server wins

## Weekly review

### What worked
- Putting storage behind a four-method interface on day one. The queue, the replayer and the sync status all run in plain Node against an in-memory store, so 52 tests finish in under a second without a simulator.
- One key per write, ordered by a sequence number. It removed two problems early: rewriting the whole queue on every enqueue, and trusting the device clock for order.
- Treating "failed" and "refused" as different outcomes. A failed send has an unknown result, so the pass stops and tries again. A refused write has a final answer, so it only holds back later writes to the same record.
- Working out the sync status from the queue and the replayer's activity instead of saving it. There is no "sending" flag to clean up after a crash.
- Simulating a crash as a new queue and replayer on the same store. That made restarts cheap to test, and 200 seeded runs could mix them with lost requests, lost responses and failed disk removals.
- Writing down the conflict strategies with one example for all of them. It showed that detecting a conflict and choosing a winner are separate decisions, and that keeping the refused write leaves every choice open.

### What I would change
- Close the loop on conflicts. A refused write stays in the list with no way to resolve it. I would add an in-place `retry(id, baseVersion)` to the queue first, then a "keep mine / keep theirs" screen on top.
- Handle unreadable entries in the replay. They are kept on disk and counted, but the app never shows the count and the replayer does not know about them. If a damaged entry was a create, the edit behind it is sent anyway and rejected with "Record does not exist". The record id should be part of the key, so later writes to that record can be held back even when the value cannot be read.
- Retry on a timer with backoff and jitter. Today a send that fails while the device stays online waits for the next reconnect or the next queued write.
- Save "last online" periodically. It is written when the device goes online and when it drops, so if the app is killed while online, the next offline launch shows when that session started, not when it ended.
- Test the thin native layer. The MMKV adapter, the hooks and the screen are type-checked but have no automated tests. One device test (queue offline, kill the app, reopen, reconnect) would cover the part that Node cannot.
- Add a second device to the random test. It has one client, so it proves ordering, retry and dedupe, while conflicts are only covered by example tests.

### Interview talking points
- "Exactly once" is at-least-once delivery plus a server that ignores repeated ids. The device cannot tell a lost request from a lost response, so it has to send again.
- Order matters per record, not only globally: a refused write blocks its own record, and everything else keeps syncing.
- Why the applied write is removed from disk last: a crash halfway leads to a harmless repeat instead of a lost write or a false conflict.
- Versions detect conflicts, strategies resolve them. Last write wins loses data silently, server wins loses it visibly, and keeping both costs a screen and a decision from the user.
- One write at a time is slower than sending in parallel, but keeps a create ahead of its edits. The next step would be parallel across records and serial within one.
- `isInternetReachable` has three states. Treating `null` as online or offline causes either failed sends or a flashing banner at startup.
- 2026-12-27 (W9 Sun): Add weekly review for offline mutation queue POC
