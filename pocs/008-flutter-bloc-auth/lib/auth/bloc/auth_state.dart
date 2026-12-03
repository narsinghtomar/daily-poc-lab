part of 'auth_bloc.dart';

sealed class AuthState extends Equatable {
  const AuthState();

  @override
  List<Object?> get props => [];
}

/// Session not checked yet (splash).
final class AuthUnknown extends AuthState {
  const AuthUnknown();
}

final class AuthUnauthenticated extends AuthState {
  const AuthUnauthenticated({this.failure});

  /// Why the user is signed out: a failed login or an expired session.
  final AuthFailure? failure;

  @override
  List<Object?> get props => [failure];
}

final class AuthInProgress extends AuthState {
  const AuthInProgress();
}

final class AuthAuthenticated extends AuthState {
  const AuthAuthenticated(this.tokens);

  final AuthTokens tokens;

  @override
  List<Object?> get props => [tokens];
}
