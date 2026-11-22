# Devlog · 006

- 2026-11-16 (W4 Mon): Scaffold Expo feed app with cursor-paginated mock API
- 2026-11-17 (W4 Tue): Render feed with FlashList, infinite scroll and pull to refresh
- 2026-11-18 (W4 Wed): Add optimistic like and unlike with automatic rollback on failure
- 2026-11-19 (W4 Thu): Memoize feed rows, split recycling by item type and add render profiling
- 2026-11-20 (W4 Fri): Add Jest and React Native Testing Library tests for pagination and like rollback
- 2026-11-21 (W4 Sat): Compare FlatList and FlashList with a list switch and add a demo recording script

## Weekly review

### What worked
- Putting the mock server behind a `FeedApi` interface on Monday paid off all week: the screen, the hook tests and the controlled fake all used the same contract, and the cursor and like-count data in tests came from the real mock instead of fixtures.
- A pure `feedReducer` with explicit load kinds (`initial`, `more`, `refresh`) and a request id made the hard races (refresh during a page load, a late page, a failed refresh) unit testable in plain Node before any device work.
- Deriving the optimistic like from pending mutation variables (`useMutationState` + `applyPendingLikes`) removed snapshot bookkeeping entirely. Rollback became "the mutation stopped being pending", and it held up through refresh and paging mid-like.
- Making the like call idempotent (`setLike({ postId, liked })`) and scoping mutations per post settled the ordering questions in the API design rather than in UI code.
- The controlled `FeedApi` in tests, where every call waits until the test answers it, made the race tests deterministic with no sleeps and no flakes.
- Keeping row state derived from props meant FlashList recycling and the FlatList switch needed no row changes, and one shared `listProps` object kept the comparison fair.

### What I would change
- Pagination lives in a hand-rolled reducer while likes use TanStack Query. In a real app I would move the feed to `useInfiniteQuery` so pages are cached across navigation and both features share one cache, keeping the reducer only if its abort and stale-page rules turned out to be needed.
- The custom `samePostRow` comparator has to be kept in sync with what the row draws by hand. A test that renders every field, or a narrower row props type, would catch a missed field.
- Perf numbers are still a manual procedure (Perf Monitor plus `[perf]` console lines). I would add a scripted fling on a real device (Maestro or a Flashlight run) so FlashList vs FlatList is a repeatable number, not a reading.
- Two test runners (`node:test` for logic, Jest for UI) means two configs, and the like-mutation unit test still needs the installed query library. One runner would be simpler for CI.
- The demo GIF is not checked in yet because recording needs a device. Next time I would record as soon as the feed scrolls, not at the end of the week.
- No offline story yet: a like made with no network rolls back instead of being queued. Persisted paused mutations would fix that.

### Interview talking points
- Keyset pagination on `(createdAt desc, id desc)` with an opaque, versioned cursor: stable under inserts, constant cost per page, and `limit + 1` to detect the end without a count.
- Guarding `onEndReached`: an in-flight ref plus a request id, because the callback fires several times before state updates and an aborted fetch can still resolve.
- Optimistic UI as derived state instead of snapshot-and-restore: overlapping taps cannot restore a stale snapshot, and failure falls back to server truth automatically.
- Idempotent desired-state endpoint plus per-post mutation scope: retries are safe and taps reach the server in order.
- FlashList recycling vs FlatList mounting: `getItemType` for separate pools, memoized rows compared on drawn fields, and why rows must not hold local state.
- Testing races deterministically with a controlled fake that the test resolves in any order, and the RNTL details (`act`, TanStack's notify scheduler, `gcTime`) that keep async UI tests stable.
- 2026-11-22 (W4 Sun): Add weekly review for infinite feed POC
