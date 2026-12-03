import 'package:bloc_auth/auth/bloc/auth_bloc.dart';
import 'package:bloc_auth/auth/data/auth_repository.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/routing/route_guard.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final signedIn = AuthAuthenticated(
    AuthTokens(accessToken: 'a1', refreshToken: 'r1', expiresAt: DateTime.utc(2030)),
  );
  const signedOut = AuthUnauthenticated();

  group('resolveRoute', () {
    test('shows the splash while the session is unknown', () {
      for (final route in [null, AppRoutes.splash, AppRoutes.login, AppRoutes.home]) {
        expect(resolveRoute(route, const AuthUnknown()), AppRoutes.splash);
      }
    });

    test('sends signed-out users from protected routes to login', () {
      expect(resolveRoute(AppRoutes.home, signedOut), AppRoutes.login);
      expect(resolveRoute(AppRoutes.home, const AuthInProgress()), AppRoutes.login);
    });

    test('lets signed-out users open login', () {
      expect(resolveRoute(AppRoutes.login, signedOut), AppRoutes.login);
    });

    test('keeps signed-in users away from login', () {
      expect(resolveRoute(AppRoutes.login, signedIn), AppRoutes.home);
    });

    test('lets signed-in users open protected routes', () {
      expect(resolveRoute(AppRoutes.home, signedIn), AppRoutes.home);
    });

    test('maps unknown and missing routes to the default for the state', () {
      expect(resolveRoute('/nope', signedIn), AppRoutes.home);
      expect(resolveRoute('/nope', signedOut), AppRoutes.login);
      expect(resolveRoute(null, signedIn), AppRoutes.home);
      expect(resolveRoute(null, signedOut), AppRoutes.login);
      expect(resolveRoute(AppRoutes.splash, signedIn), AppRoutes.home);
    });
  });

  group('isSessionBoundary', () {
    test('session resolved, started or ended resets navigation', () {
      expect(isSessionBoundary(const AuthUnknown(), signedOut), isTrue);
      expect(isSessionBoundary(const AuthUnknown(), signedIn), isTrue);
      expect(isSessionBoundary(const AuthInProgress(), signedIn), isTrue);
      expect(isSessionBoundary(signedIn, signedOut), isTrue);
      expect(
        isSessionBoundary(signedIn, const AuthUnauthenticated(failure: AuthFailure.sessionExpired)),
        isTrue,
      );
    });

    test('moves between signed-out states keep the stack', () {
      expect(isSessionBoundary(signedOut, const AuthInProgress()), isFalse);
      expect(
        isSessionBoundary(
          const AuthInProgress(),
          const AuthUnauthenticated(failure: AuthFailure.invalidCredentials),
        ),
        isFalse,
      );
    });
  });
}
