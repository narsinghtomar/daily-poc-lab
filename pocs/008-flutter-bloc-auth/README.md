# 008 · BLoC auth flow with token refresh interceptor (Dio)

**Stack:** Flutter · **Week:** 6 · **Status:** in progress

## Problem
Access tokens expire mid-session. When several requests fail with 401 at once, a naive client fires several refresh calls, races itself and logs the user out. This POC builds a BLoC auth flow with a Dio interceptor that refreshes once, replays queued requests and logs out cleanly when refresh fails.

## What this POC shows
- Project skeleton: `lib/core` (config, HTTP client), `lib/auth/data` (token model, storage, repository), `lib/auth/bloc` (AuthBloc), `lib/auth/view` (login screen), `lib/routing` (route guard), `lib/app.dart` (root widget, DI and navigation)
- `AuthTokens`: parses `access_token`/`refresh_token`/`expires_in`, validates input, reports expiry with a 30s leeway, never prints token values
- `TokenStorage` interface with a `SecureTokenStorage` (Keychain / EncryptedSharedPreferences) and an `InMemoryTokenStorage` for tests; a corrupt stored entry is wiped and treated as signed out
- `buildHttpClient`: builds a `Dio` with base URL, timeouts and JSON defaults; the app shares one instance with the auth interceptor attached
- `AuthInterceptor`: adds `Bearer` tokens, refreshes via `POST /auth/refresh` with a single-flight future so concurrent 401s cause exactly one refresh, then replays each failed request once with the new token. Requests started mid-refresh wait for it; a token already near expiry is refreshed before sending; a 401 for a token that was already replaced is replayed without refreshing again. A rejected refresh (400/401/403 or a malformed body) clears storage and fires `onSessionExpired` once; a network failure keeps the session and returns the original error. Refresh runs on a separate bare `Dio` so it can never recurse
- `AuthRepository`: posts to `/auth/login` (marked skip-auth so a wrong password never triggers a refresh), persists tokens, and maps Dio errors to a small `AuthFailure` enum (`invalidCredentials`, `network`, `server`) so the UI never sees HTTP details
- `AuthBloc` with sealed events (`AuthStarted`, `AuthLoginRequested`, `AuthLogoutRequested`, `AuthSessionExpired`) and sealed states (`AuthUnknown`, `AuthUnauthenticated(failure?)`, `AuthInProgress`, `AuthAuthenticated`); double-tapped logins are ignored and the password never appears in event logs
- Login screen: validated email/password form, disabled inputs and spinner while signing in, plain-language error per failure type
- Route guard: every named route goes through `resolveRoute(route, authState)` in `onGenerateRoute`. Signed-out users asking for a protected route (or a deep link) get login, signed-in users asking for login get home, and everything shows the splash until the session is restored. A `BlocListener` resets the whole navigation stack on sign-in, sign-out and session expiry, so back can never return to a protected screen
- Auto logout: the interceptor calls `SessionExpiryNotifier.notify` when the refresh token is rejected; `AuthBloc` listens, clears storage and emits `AuthUnauthenticated(failure: sessionExpired)`, and the login screen says "Your session expired". Repeated or late expiry signals are ignored unless a session is active; a network failure during refresh keeps the user signed in
- Dependencies are injected via `MultiRepositoryProvider` so BLoCs and screens never build their own clients
- Tests: token parsing and expiry, secure storage round-trip and corrupt-entry handling (mocked platform storage), Dio defaults, repository error mapping against a fake Dio adapter, login screen widget flow (validation, wrong password, login then logout), route guard rules and the end-to-end flow from a rejected refresh to the login screen
- `AuthBloc` tests use `bloc_test` (`blocTest` with `seed`, `act`, `expect`, `errors`, `verify`) and a `mocktail` repository mock: session restore (including unreadable storage), login success with email trimming, each failure type, unexpected errors, double taps, login while already signed in, logout (also when clearing storage throws), and session expiry (once for repeated signals, ignored when signed out, a late signal can't interrupt a new login, unsubscribes on close)
- Interceptor tests run at two levels. A fake Dio adapter covers precise timing cases (waiting requests, stale 401). A mock auth server (`test/support/mock_auth_server.dart`, a real `HttpServer` on a random loopback port) rotates refresh tokens and rejects a reused one, so a double refresh would show up as a logout. Against it: five concurrent 401s give exactly one refresh and one replay each, a revoked session expires once for every caller, a 503 or unreachable refresh endpoint keeps the session and a later call recovers, a locally expired token is refreshed before sending, and a replay that still gets 401 fails instead of looping

## Run
```bash
cd pocs/008-flutter-bloc-auth
flutter create --org dev.poc --project-name bloc_auth .   # generates android/ios/etc, keeps lib/ and test/
flutter pub get
flutter test
flutter run --dart-define=API_BASE_URL=http://localhost:8080
```
`API_BASE_URL` defaults to `http://localhost:8080`. No secrets are needed; tokens only ever live in secure storage.

## What I'd do in production
- Set `minSdkVersion` 23+ on Android (required by encrypted shared preferences) and decide whether tokens should survive a reinstall on iOS (Keychain items do by default)
- Pin TLS or at least enforce HTTPS-only base URLs per flavor
- Rate-limit and lock out repeated failed logins server-side; the client only blocks double taps
- Store only the refresh token in secure storage and keep the access token in memory
- Requests with stream or `FormData` bodies can't be replayed as-is; rebuild them from a factory or exclude them from replay
- Coordinate refresh across isolates or background tasks too, not only within one `Dio`
- Move to a declarative router (go_router `redirect` with `refreshListenable`) once there are nested or parameterised routes, and remember the requested deep link to open it after login
- Clear per-user caches and cancel in-flight requests on session expiry, not just tokens

## Interview talking points
- Why tokens go in Keychain/Keystore-backed storage instead of SharedPreferences
- Why storage sits behind an interface: the BLoC and interceptor can be tested without platform channels
- Why the BLoC exposes a failure enum instead of raw exception messages: copy and localization stay in the view, and server internals never reach the user
- Why `AuthStarted` treats an expired access token as signed in: the refresh token is still valid, so the interceptor should renew it instead of forcing a new login
- Refreshing a little before expiry (leeway) avoids sending a token that dies in flight
- Single-flight refresh: why sharing one `Future` beats a mutex or `QueuedInterceptor` (only refresh is serialized, normal traffic stays parallel), and why refresh uses its own `Dio`
- Comparing the token a request sent with the stored one tells a late 401 from a real expiry, so rotating refresh tokens aren't burned twice
- Why the guard is a pure function of (route, state): the rules are unit-tested without widgets and the same function serves both `onGenerateRoute` and the listener
- Why the interceptor is also tested against a real local server: fake adapters only check the paths you thought of, while sockets, JSON encoding and a server that rotates refresh tokens catch double refreshes and header leaks
- Why expiry flows through a stream instead of the interceptor holding the BLoC: the data layer stays free of UI state and the dependency points one way

## Daily plan
- [x] Mon: Flutter create, add flutter_bloc, dio, secure storage
- [x] Tue: AuthBloc states/events + login screen
- [x] Wed: Dio interceptor that refreshes token once and replays queued requests
- [x] Thu: Route guard + auto logout on refresh failure
- [x] Fri: Bloc_test for AuthBloc + interceptor unit test with mock server
- [ ] Sat: README with state diagram and race-condition notes
- [ ] Sun: weekly review in DEVLOG.md
