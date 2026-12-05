# Devlog · 008

- 2026-11-30 (W6 Mon): Set up Flutter BLoC auth POC with Dio client and secure token storage
- 2026-12-01 (W6 Tue): Add AuthBloc with login screen, repository error mapping and tests
- 2026-12-02 (W6 Wed): Add Dio auth interceptor with single-flight token refresh and request replay
- 2026-12-03 (W6 Thu): Add route guard and auto logout when the refresh token is rejected
- 2026-12-04 (W6 Fri): Add bloc_test suite for AuthBloc and interceptor tests against a mock auth server
- 2026-12-05 (W6 Sat): Document auth state machine and token refresh race conditions
