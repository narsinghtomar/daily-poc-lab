# 008 · BLoC auth flow with token refresh interceptor (Dio)

**Stack:** Flutter · **Week:** 6 · **Status:** in progress

## Problem
Access tokens expire mid-session. When several requests fail with 401 at once, a naive client fires several refresh calls, races itself and logs the user out. This POC builds a BLoC auth flow with a Dio interceptor that refreshes once, replays queued requests and logs out cleanly when refresh fails.

## What this POC shows
- Project skeleton: `lib/core` (config, HTTP client), `lib/auth/data` (token model, storage, repository), `lib/auth/bloc` (AuthBloc), `lib/auth/view` (login screen), `lib/app.dart` (root widget, DI and auth gate)
- `AuthTokens`: parses `access_token`/`refresh_token`/`expires_in`, validates input, reports expiry with a 30s leeway, never prints token values
- `TokenStorage` interface with a `SecureTokenStorage` (Keychain / EncryptedSharedPreferences) and an `InMemoryTokenStorage` for tests; a corrupt stored entry is wiped and treated as signed out
- `buildHttpClient`: one shared `Dio` with base URL, timeouts and JSON defaults, ready for the auth interceptors
- `AuthRepository`: posts to `/auth/login`, persists tokens, and maps Dio errors to a small `AuthFailure` enum (`invalidCredentials`, `network`, `server`) so the UI never sees HTTP details
- `AuthBloc` with sealed events (`AuthStarted`, `AuthLoginRequested`, `AuthLogoutRequested`) and sealed states (`AuthUnknown`, `AuthUnauthenticated(failure?)`, `AuthInProgress`, `AuthAuthenticated`); double-tapped logins are ignored and the password never appears in event logs
- Login screen: validated email/password form, disabled inputs and spinner while signing in, plain-language error per failure type; the root gate switches between splash, login and home from AuthBloc state
- Dependencies are injected via `MultiRepositoryProvider` so BLoCs and screens never build their own clients
- Tests: token parsing and expiry, secure storage round-trip and corrupt-entry handling (mocked platform storage), Dio defaults, repository error mapping against a fake Dio adapter, AuthBloc transitions, login screen widget flow (validation, wrong password, login then logout)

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

## Interview talking points
- Why tokens go in Keychain/Keystore-backed storage instead of SharedPreferences
- Why storage sits behind an interface: the BLoC and interceptor can be tested without platform channels
- Why the BLoC exposes a failure enum instead of raw exception messages: copy and localization stay in the view, and server internals never reach the user
- Why `AuthStarted` treats an expired access token as signed in: the refresh token is still valid, so the interceptor should renew it instead of forcing a new login
- Refreshing a little before expiry (leeway) avoids sending a token that dies in flight

## Daily plan
- [x] Mon: Flutter create, add flutter_bloc, dio, secure storage
- [x] Tue: AuthBloc states/events + login screen
- [ ] Wed: Dio interceptor that refreshes token once and replays queued requests
- [ ] Thu: Route guard + auto logout on refresh failure
- [ ] Fri: Bloc_test for AuthBloc + interceptor unit test with mock server
- [ ] Sat: README with state diagram and race-condition notes
- [ ] Sun: weekly review in DEVLOG.md
