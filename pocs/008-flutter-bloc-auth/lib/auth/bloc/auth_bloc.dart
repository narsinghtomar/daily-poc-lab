import 'dart:async';

import 'package:equatable/equatable.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../data/auth_repository.dart';
import '../data/auth_tokens.dart';

part 'auth_event.dart';
part 'auth_state.dart';

/// Single source of truth for "is the user signed in".
///
/// Unknown -> (Authenticated | Unauthenticated) on start;
/// Unauthenticated -> InProgress -> (Authenticated | Unauthenticated(failure)) on login;
/// any -> Unauthenticated on logout;
/// Authenticated -> Unauthenticated(sessionExpired) when the refresh token
/// is rejected ([sessionExpired] emits).
class AuthBloc extends Bloc<AuthEvent, AuthState> {
  AuthBloc({required AuthRepository repository, Stream<void>? sessionExpired})
      : _repository = repository,
        super(const AuthUnknown()) {
    on<AuthStarted>(_onStarted);
    on<AuthLoginRequested>(_onLoginRequested);
    on<AuthLogoutRequested>(_onLogoutRequested);
    on<AuthSessionExpired>(_onSessionExpired);
    _expirySub = sessionExpired?.listen((_) => add(const AuthSessionExpired()));
  }

  final AuthRepository _repository;
  StreamSubscription<void>? _expirySub;

  Future<void> _onStarted(AuthStarted event, Emitter<AuthState> emit) async {
    try {
      final tokens = await _repository.restoreSession();
      // An expired access token is still a valid session: the refresh
      // interceptor renews it on the first request.
      emit(tokens == null ? const AuthUnauthenticated() : AuthAuthenticated(tokens));
    } catch (_) {
      emit(const AuthUnauthenticated());
    }
  }

  Future<void> _onLoginRequested(AuthLoginRequested event, Emitter<AuthState> emit) async {
    if (state is AuthInProgress || state is AuthAuthenticated) return; // ignore double taps
    emit(const AuthInProgress());
    try {
      final tokens = await _repository.login(email: event.email.trim(), password: event.password);
      emit(AuthAuthenticated(tokens));
    } on AuthException catch (e) {
      emit(AuthUnauthenticated(failure: e.failure));
    } catch (_) {
      emit(const AuthUnauthenticated(failure: AuthFailure.server));
    }
  }

  Future<void> _onLogoutRequested(AuthLogoutRequested event, Emitter<AuthState> emit) async {
    try {
      await _repository.logout();
    } finally {
      emit(const AuthUnauthenticated());
    }
  }

  Future<void> _onSessionExpired(AuthSessionExpired event, Emitter<AuthState> emit) async {
    // Several queued requests can report the same expiry, and a late one can
    // arrive after a manual logout or a new login is underway. Only an active
    // session is ended.
    if (state is! AuthAuthenticated) return;
    try {
      await _repository.logout();
    } finally {
      emit(const AuthUnauthenticated(failure: AuthFailure.sessionExpired));
    }
  }

  @override
  Future<void> close() async {
    await _expirySub?.cancel();
    return super.close();
  }
}
