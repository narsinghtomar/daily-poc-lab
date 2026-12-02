# 008 · BLoC auth flow with token refresh interceptor (Dio)

**Stack:** Flutter · **Week:** 6 · **Status:** in progress

## Problem
Access tokens expire mid-session. When several requests fail with 401 at once, a naive client fires several refresh calls, races itself and logs the user out. This POC builds a BLoC auth flow with a Dio interceptor that refreshes once, replays queued requests and logs out cleanly when refresh fails.

## What this POC shows
- Project skeleton: `lib/core` (config, HTTP client), `lib/auth/data` (token model, storage, repository), `lib/auth/bloc` (AuthBloc), `lib/auth/view` (login screen), `lib/app.dart` (root widget, DI and auth gate)
- `AuthTokens`: parses `access_token`/`refresh_token`/`expires_in`, validates input, reports expiry with a 30s leeway, never prints token values
- `TokenStorage` interface with a `SecureTokenStorage` (Keychain / EncryptedSharedPreferences) and an `InMemoryTokenStorage` for tests; a corrupt stored entry is wiped and treated as signed out
- `buildHttpClient`: builds a `Dio` with base URL, timeouts and JSON defaults; the app shares one instance with the auth interceptor attached
- `AuthInterceptor`: adds `Bearer` tokens, refreshes via `POST /auth/refresh` with a single-flight future so concurrent 401s cause exactly one refresh, then replays each failed request once with the new token. Requests started mid-refresh wait for it; a token already near expiry is refreshed before sending; a 401 for a token that was already replaced is replayed without refreshing again. A rejected refresh (400/401/403 or a malformed body) clears storage and fires `onSessionExpired` once; a network failure keeps the session and returns the original error. Refresh runs on a separate bare `Dio` so it can never recurse
- `AuthRepository`: posts to `/auth/login` (marked skip-auth so a wrong password never triggers a refresh), persists tokens, and maps Dio errors to a small `AuthFailure` enum (`invalidCredentials`, `network`, `server`) so the UI never sees HTTP details
- `AuthBloc` with sealed events (`AuthStarted`, `AuthLoginRequested`, `AuthLogoutRequested`) and sealed states (`AuthUnknown`, `AuthUnauthenticated(failure?)`, `AuthInProgress`, `AuthAuthenticated`); double-tapped logins are ignored and the password never appears in event logs
- Login screen: validated email/password form, disabled inputs and spinner while signing in, plain-language error per failure type; the root gate switches between splash, login and home from AuthBloc state
- Dependencies are injected via `MultiRepositoryProvider` so BLoCs and screens never build their own clients
- Tests: token parsing and expiry, secure storage round-trip and corrupt-entry handling (mocked platform storage), Dio defaults, repository error mapping against a fake Dio adapter, AuthBloc transitions, login screen widget flow (validation, wrong password, login then logout), interceptor behaviour (one refresh for three concurrent 401s, waiting requests, rejected refresh, no replay loop, offline refresh, proactive refresh, stale 401)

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

## Interview talking points
- Why tokens go in Keychain/Keystore-backed storage instead of SharedPreferences
- Why storage sits behind an interface: the BLoC and interceptor can be tested without platform channels
- Why the BLoC exposes a failure enum instead of raw exception messages: copy and localization stay in the view, and server internals never reach the user
- Why `AuthStarted` treats an expired access token as signed in: the refresh token is still valid, so the interceptor should renew it instead of forcing a new login
- Refreshing a little before expiry (leeway) avoids sending a token that dies in flight
- Single-flight refresh: why sharing one `Future` beats a mutex or `QueuedInterceptor` (only refresh is serialized, normal traffic stays parallel), and why refresh uses its own `Dio`
- Comparing the token a request sent with the stored one tells a late 401 from a real expiry, so rotating refresh tokens aren't burned twice

## Daily plan
- [x] Mon: Flutter create, add flutter_bloc, dio, secure storage
- [x] Tue: AuthBloc states/events + login screen
- [x] Wed: Dio interceptor that refreshes token once and replays queued requests
- [ ] Thu: Route guard + auto logout on refresh failure
- [ ] Fri: Bloc_test for AuthBloc + interceptor unit test with mock server
- [ ] Sat: README with state diagram and race-condition notes
- [ ] Sun: weekly review in DEVLOG.md
