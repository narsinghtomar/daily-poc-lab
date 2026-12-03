import 'dart:async';

import 'package:bloc_auth/auth/bloc/auth_bloc.dart';
import 'package:bloc_auth/auth/data/auth_repository.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// Repository stub: no HTTP, results controlled per test.
class StubAuthRepository extends AuthRepository {
  StubAuthRepository({this.stored, this.onLogin})
      : super(dio: Dio(), storage: InMemoryTokenStorage());

  AuthTokens? stored;
  Future<AuthTokens> Function()? onLogin;
  int loginCalls = 0;
  bool loggedOut = false;

  @override
  Future<AuthTokens?> restoreSession() async => stored;

  @override
  Future<AuthTokens> login({required String email, required String password}) {
    loginCalls++;
    return onLogin!();
  }

  @override
  Future<void> logout() async => loggedOut = true;
}

void main() {
  final tokens = AuthTokens(
    accessToken: 'a1',
    refreshToken: 'r1',
    expiresAt: DateTime.utc(2030),
  );

  test('starts unknown', () {
    expect(AuthBloc(repository: StubAuthRepository()).state, const AuthUnknown());
  });

  test('AuthStarted restores a stored session', () async {
    final bloc = AuthBloc(repository: StubAuthRepository(stored: tokens))..add(const AuthStarted());
    await expectLater(bloc.stream, emits(AuthAuthenticated(tokens)));
    await bloc.close();
  });

  test('AuthStarted without a session is unauthenticated', () async {
    final bloc = AuthBloc(repository: StubAuthRepository())..add(const AuthStarted());
    await expectLater(bloc.stream, emits(const AuthUnauthenticated()));
    await bloc.close();
  });

  test('successful login: InProgress then Authenticated', () async {
    final bloc = AuthBloc(repository: StubAuthRepository(onLogin: () async => tokens))
      ..add(const AuthLoginRequested(email: ' a@b.co ', password: 'pw'));
    await expectLater(
      bloc.stream,
      emitsInOrder([const AuthInProgress(), AuthAuthenticated(tokens)]),
    );
    await bloc.close();
  });

  test('failed login carries the failure reason', () async {
    final bloc = AuthBloc(
      repository: StubAuthRepository(
        onLogin: () async => throw const AuthException(AuthFailure.invalidCredentials),
      ),
    )..add(const AuthLoginRequested(email: 'a@b.co', password: 'bad'));
    await expectLater(
      bloc.stream,
      emitsInOrder([
        const AuthInProgress(),
        const AuthUnauthenticated(failure: AuthFailure.invalidCredentials),
      ]),
    );
    await bloc.close();
  });

  test('a second login while one is in flight is ignored', () async {
    final pending = Completer<AuthTokens>();
    final repo = StubAuthRepository(onLogin: () => pending.future);
    final bloc = AuthBloc(repository: repo)
      ..add(const AuthLoginRequested(email: 'a@b.co', password: 'pw'))
      ..add(const AuthLoginRequested(email: 'a@b.co', password: 'pw'));
    await Future<void>.delayed(Duration.zero);
    pending.complete(tokens);
    await expectLater(bloc.stream, emits(AuthAuthenticated(tokens)));
    expect(repo.loginCalls, 1);
    await bloc.close();
  });

  test('logout clears the session', () async {
    final repo = StubAuthRepository(stored: tokens);
    final bloc = AuthBloc(repository: repo)..add(const AuthStarted());
    await expectLater(bloc.stream, emits(AuthAuthenticated(tokens)));
    bloc.add(const AuthLogoutRequested());
    await expectLater(bloc.stream, emits(const AuthUnauthenticated()));
    expect(repo.loggedOut, isTrue);
    await bloc.close();
  });

  test('login event never exposes the password', () {
    const event = AuthLoginRequested(email: 'a@b.co', password: 'hunter2');
    expect(event.toString(), isNot(contains('hunter2')));
    expect(event.props, isNot(contains('hunter2')));
  });

  group('session expiry', () {
    test('ends an active session with sessionExpired', () async {
      final expiry = StreamController<void>.broadcast();
      final repo = StubAuthRepository(stored: tokens);
      final bloc = AuthBloc(repository: repo, sessionExpired: expiry.stream)
        ..add(const AuthStarted());
      await expectLater(bloc.stream, emits(AuthAuthenticated(tokens)));

      expiry.add(null);
      await expectLater(
        bloc.stream,
        emits(const AuthUnauthenticated(failure: AuthFailure.sessionExpired)),
      );
      expect(repo.loggedOut, isTrue);
      await bloc.close();
      await expiry.close();
    });

    test('repeated expiry signals emit once', () async {
      final expiry = StreamController<void>.broadcast();
      final bloc = AuthBloc(repository: StubAuthRepository(stored: tokens), sessionExpired: expiry.stream)
        ..add(const AuthStarted());
      await expectLater(bloc.stream, emits(AuthAuthenticated(tokens)));

      final states = <AuthState>[];
      final sub = bloc.stream.listen(states.add);
      expiry
        ..add(null)
        ..add(null)
        ..add(null);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(states, [const AuthUnauthenticated(failure: AuthFailure.sessionExpired)]);
      await sub.cancel();
      await bloc.close();
      await expiry.close();
    });

    test('is ignored when nobody is signed in', () async {
      final expiry = StreamController<void>.broadcast();
      final repo = StubAuthRepository();
      final bloc = AuthBloc(repository: repo, sessionExpired: expiry.stream)
        ..add(const AuthStarted());
      await expectLater(bloc.stream, emits(const AuthUnauthenticated()));

      expiry.add(null);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(bloc.state, const AuthUnauthenticated());
      expect(repo.loggedOut, isFalse);
      await bloc.close();
      await expiry.close();
    });

    test('close stops listening to the expiry stream', () async {
      final expiry = StreamController<void>.broadcast();
      final bloc = AuthBloc(repository: StubAuthRepository(), sessionExpired: expiry.stream);
      expect(expiry.hasListener, isTrue);
      await bloc.close();
      expect(expiry.hasListener, isFalse);
      await expiry.close();
    });
  });
}
