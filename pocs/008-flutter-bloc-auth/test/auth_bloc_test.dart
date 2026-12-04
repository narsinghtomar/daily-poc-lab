import 'dart:async';

import 'package:bloc_auth/auth/bloc/auth_bloc.dart';
import 'package:bloc_auth/auth/data/auth_repository.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';

class MockAuthRepository extends Mock implements AuthRepository {}

void main() {
  final tokens = AuthTokens(
    accessToken: 'a1',
    refreshToken: 'r1',
    expiresAt: DateTime.utc(2030),
  );

  late MockAuthRepository repo;

  void stubLogin(Future<AuthTokens> Function() answer) {
    when(() => repo.login(email: any(named: 'email'), password: any(named: 'password')))
        .thenAnswer((_) => answer());
  }

  setUp(() {
    repo = MockAuthRepository();
    when(() => repo.logout()).thenAnswer((_) async {});
  });

  test('starts unknown', () {
    expect(AuthBloc(repository: repo).state, const AuthUnknown());
  });

  test('login event never exposes the password', () {
    const event = AuthLoginRequested(email: 'a@b.co', password: 'hunter2');
    expect(event.toString(), isNot(contains('hunter2')));
    expect(event.props, isNot(contains('hunter2')));
  });

  group('AuthStarted', () {
    blocTest<AuthBloc, AuthState>(
      'restores a stored session',
      setUp: () => when(() => repo.restoreSession()).thenAnswer((_) async => tokens),
      build: () => AuthBloc(repository: repo),
      act: (bloc) => bloc.add(const AuthStarted()),
      expect: () => [AuthAuthenticated(tokens)],
    );

    blocTest<AuthBloc, AuthState>(
      'without a stored session is unauthenticated',
      setUp: () => when(() => repo.restoreSession()).thenAnswer((_) async => null),
      build: () => AuthBloc(repository: repo),
      act: (bloc) => bloc.add(const AuthStarted()),
      expect: () => [const AuthUnauthenticated()],
    );

    blocTest<AuthBloc, AuthState>(
      'treats unreadable storage as signed out',
      setUp: () => when(() => repo.restoreSession()).thenAnswer((_) async => throw Exception('keychain locked')),
      build: () => AuthBloc(repository: repo),
      act: (bloc) => bloc.add(const AuthStarted()),
      expect: () => [const AuthUnauthenticated()],
    );
  });

  group('AuthLoginRequested', () {
    blocTest<AuthBloc, AuthState>(
      'emits InProgress then Authenticated and trims the email',
      setUp: () => stubLogin(() async => tokens),
      build: () => AuthBloc(repository: repo),
      act: (bloc) => bloc.add(const AuthLoginRequested(email: ' a@b.co ', password: 'pw')),
      expect: () => [const AuthInProgress(), AuthAuthenticated(tokens)],
      verify: (_) => verify(() => repo.login(email: 'a@b.co', password: 'pw')).called(1),
    );

    for (final failure in [AuthFailure.invalidCredentials, AuthFailure.network, AuthFailure.server]) {
      blocTest<AuthBloc, AuthState>(
        'maps AuthException($failure) to Unauthenticated with that failure',
        setUp: () => stubLogin(() async => throw AuthException(failure)),
        build: () => AuthBloc(repository: repo),
        act: (bloc) => bloc.add(const AuthLoginRequested(email: 'a@b.co', password: 'pw')),
        expect: () => [const AuthInProgress(), AuthUnauthenticated(failure: failure)],
      );
    }

    blocTest<AuthBloc, AuthState>(
      'maps an unexpected error to a server failure',
      setUp: () => stubLogin(() async => throw StateError('boom')),
      build: () => AuthBloc(repository: repo),
      act: (bloc) => bloc.add(const AuthLoginRequested(email: 'a@b.co', password: 'pw')),
      expect: () => [const AuthInProgress(), const AuthUnauthenticated(failure: AuthFailure.server)],
    );

    late Completer<AuthTokens> pending;
    blocTest<AuthBloc, AuthState>(
      'ignores a second login while one is in flight',
      setUp: () {
        pending = Completer<AuthTokens>();
        stubLogin(() => pending.future);
      },
      build: () => AuthBloc(repository: repo),
      act: (bloc) async {
        bloc
          ..add(const AuthLoginRequested(email: 'a@b.co', password: 'pw'))
          ..add(const AuthLoginRequested(email: 'a@b.co', password: 'pw'));
        await Future<void>.delayed(Duration.zero);
        pending.complete(tokens);
      },
      expect: () => [const AuthInProgress(), AuthAuthenticated(tokens)],
      verify: (_) => verify(() => repo.login(email: 'a@b.co', password: 'pw')).called(1),
    );

    blocTest<AuthBloc, AuthState>(
      'is ignored when already signed in',
      build: () => AuthBloc(repository: repo),
      seed: () => AuthAuthenticated(tokens),
      act: (bloc) => bloc.add(const AuthLoginRequested(email: 'a@b.co', password: 'pw')),
      expect: () => <AuthState>[],
      verify: (_) => verifyNever(
        () => repo.login(email: any(named: 'email'), password: any(named: 'password')),
      ),
    );
  });

  group('AuthLogoutRequested', () {
    blocTest<AuthBloc, AuthState>(
      'clears the session and signs out',
      build: () => AuthBloc(repository: repo),
      seed: () => AuthAuthenticated(tokens),
      act: (bloc) => bloc.add(const AuthLogoutRequested()),
      expect: () => [const AuthUnauthenticated()],
      verify: (_) => verify(() => repo.logout()).called(1),
    );

    blocTest<AuthBloc, AuthState>(
      'still signs out when clearing storage fails',
      setUp: () => when(() => repo.logout()).thenAnswer((_) async => throw Exception('keychain locked')),
      build: () => AuthBloc(repository: repo),
      seed: () => AuthAuthenticated(tokens),
      act: (bloc) => bloc.add(const AuthLogoutRequested()),
      expect: () => [const AuthUnauthenticated()],
      errors: () => [isA<Exception>()],
    );
  });

  group('session expiry', () {
    late StreamController<void> expiry;

    setUp(() => expiry = StreamController<void>.broadcast());
    tearDown(() => expiry.close());

    blocTest<AuthBloc, AuthState>(
      'ends an active session with sessionExpired',
      build: () => AuthBloc(repository: repo, sessionExpired: expiry.stream),
      seed: () => AuthAuthenticated(tokens),
      act: (_) => expiry.add(null),
      wait: const Duration(milliseconds: 10),
      expect: () => [const AuthUnauthenticated(failure: AuthFailure.sessionExpired)],
      verify: (_) => verify(() => repo.logout()).called(1),
    );

    blocTest<AuthBloc, AuthState>(
      'repeated signals from queued requests emit once',
      build: () => AuthBloc(repository: repo, sessionExpired: expiry.stream),
      seed: () => AuthAuthenticated(tokens),
      act: (_) => expiry
        ..add(null)
        ..add(null)
        ..add(null),
      wait: const Duration(milliseconds: 10),
      expect: () => [const AuthUnauthenticated(failure: AuthFailure.sessionExpired)],
    );

    blocTest<AuthBloc, AuthState>(
      'is ignored when nobody is signed in',
      build: () => AuthBloc(repository: repo, sessionExpired: expiry.stream),
      seed: () => const AuthUnauthenticated(),
      act: (_) => expiry.add(null),
      wait: const Duration(milliseconds: 10),
      expect: () => <AuthState>[],
      verify: (_) => verifyNever(() => repo.logout()),
    );

    late Completer<AuthTokens> pending;
    blocTest<AuthBloc, AuthState>(
      'a late signal during a new login does not interrupt it',
      setUp: () {
        pending = Completer<AuthTokens>();
        stubLogin(() => pending.future);
      },
      build: () => AuthBloc(repository: repo, sessionExpired: expiry.stream),
      seed: () => const AuthUnauthenticated(failure: AuthFailure.sessionExpired),
      act: (bloc) async {
        bloc.add(const AuthLoginRequested(email: 'a@b.co', password: 'pw'));
        await Future<void>.delayed(Duration.zero);
        expiry.add(null); // arrives while the login is still in flight
        await Future<void>.delayed(const Duration(milliseconds: 5));
        pending.complete(tokens);
      },
      expect: () => [const AuthInProgress(), AuthAuthenticated(tokens)],
      verify: (_) => verifyNever(() => repo.logout()),
    );

    test('close stops listening to the expiry stream', () async {
      final bloc = AuthBloc(repository: repo, sessionExpired: expiry.stream);
      expect(expiry.hasListener, isTrue);
      await bloc.close();
      expect(expiry.hasListener, isFalse);
    });
  });
}
