# Devlog · 008

- 2026-11-30 (W6 Mon): Set up Flutter BLoC auth POC with Dio client and secure token storage
- 2026-12-01 (W6 Tue): Add AuthBloc with login screen, repository error mapping and tests
- 2026-12-02 (W6 Wed): Add Dio auth interceptor with single-flight token refresh and request replay
- 2026-12-03 (W6 Thu): Add route guard and auto logout when the refresh token is rejected
- 2026-12-04 (W6 Fri): Add bloc_test suite for AuthBloc and interceptor tests against a mock auth server
- 2026-12-05 (W6 Sat): Document auth state machine and token refresh race conditions

## Weekly review

### What worked
- Writing the interceptor's guarantees as a doc comment on Wednesday (one refresh in flight, one replay per request, expiry fires once, network errors keep the session) gave every later test a checklist, and the race-condition table on Saturday is mostly those guarantees with a test name next to each.
- Single-flight refresh with one shared `Future` (`_inFlight ??= ...`) instead of a lock or `QueuedInterceptor`. Only the refresh is serialized, normal traffic stays parallel, and waiters get the same result, so session expiry naturally fires once per refresh instead of once per caller.
- Comparing the token a request actually sent with the stored one. It separates a late 401 from a real expiry with no timestamps or counters, and it is what keeps rotating refresh tokens from being burned twice.
- Splitting "the session is over" (400/401/403 or an unreadable body) from "the refresh failed" (offline, 5xx). Users are not logged out by a flaky network, and the mock server tests prove both paths.
- `AuthBloc` as the single owner of signed-in state, with the route guard as a pure function of (route, state). The guard rules are unit tests with no widgets, and `isSessionBoundary` made "clear the stack on sign-in, sign-out and expiry, but not on a failed login" a one-line decision.
- Expiry flowing from the data layer through `SessionExpiryNotifier` as a stream. The interceptor never imports the BLoC, and the BLoC can ignore repeated or late signals by checking its own state.
- Testing the interceptor twice: a fake adapter for exact interleavings, and a real loopback `HttpServer` that rotates refresh tokens and rejects reuse. Any double refresh in the code shows up there as a logout, which a mock that answers every call would hide.

### What I would change
- Flutter isn't available in every environment this was built in, so the project is hand-written `lib/` and `test/` plus a `flutter create .` step in Run. I would generate the platform folders on day one and add CI (`flutter analyze`, `flutter test`) so the suite runs on every push instead of only locally.
- `onSessionExpired` is a public mutable field on the interceptor even though `main.dart` passes it in the constructor. Making it `final` would stop any other code from swapping the expiry handler at runtime.
- The logout-during-refresh gap: a refresh already in flight can write tokens back after `logout()` cleared them. I would add a session generation counter checked before `write()`, or cancel the refresh with a `CancelToken`, and pin it with a test against the mock server.
- Both tokens live in secure storage. Keeping the access token in memory and persisting only the refresh token shrinks what a compromised device can read and removes a storage write on every refresh.
- Replay uses `copyWith` on the original request, which breaks for streamed or `FormData` bodies. A request factory, or excluding such calls from replay, should be part of the interceptor contract rather than a production note.
- Imperative `onGenerateRoute` was enough for four routes. With nested routes or deep links that must open after login, go_router's `redirect` with a `refreshListenable` on the BLoC stream would replace both the guard call and the stack-reset listener.

### Interview talking points
- The thundering-herd 401 problem and single-flight refresh: why a shared `Future` beats a mutex or a queued interceptor, and why refresh goes through its own bare `Dio` so it can never recurse.
- Telling a stale 401 from a real expiry by comparing the sent token with the stored one, and why that matters with rotating refresh tokens.
- Which refresh failures end a session and which keep it, and why a 2xx with a malformed body counts as rejected.
- BLoC design: sealed events and states, a failure enum instead of exception text, ignoring double taps and late expiry signals by current state, and testing with `blocTest` (`seed`, `act`, `expect`, `errors`, `verify`) and `mocktail`.
- Route guarding as a pure function plus a listener that resets the stack only on session boundaries, so back can never reach a protected screen.
- Testing concurrency: fake adapters for exact orderings, a real local server for the behaviour that only shows up over sockets, and naming the known gap (logout during refresh) with its fix instead of hiding it.
- 2026-12-06 (W6 Sun): Add weekly review for Flutter BLoC auth POC
