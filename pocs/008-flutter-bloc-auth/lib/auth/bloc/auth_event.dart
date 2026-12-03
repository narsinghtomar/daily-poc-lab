part of 'auth_bloc.dart';

sealed class AuthEvent extends Equatable {
  const AuthEvent();

  @override
  List<Object?> get props => [];
}

/// Fired once on app start to restore a stored session.
final class AuthStarted extends AuthEvent {
  const AuthStarted();
}

final class AuthLoginRequested extends AuthEvent {
  const AuthLoginRequested({required this.email, required this.password});

  final String email;
  final String password;

  // Password is deliberately left out of props/toString so it never shows
  // up in BlocObserver logs.
  @override
  List<Object?> get props => [email];

  @override
  String toString() => 'AuthLoginRequested(email: $email)';
}

final class AuthLogoutRequested extends AuthEvent {
  const AuthLogoutRequested();
}

/// The refresh token was rejected; the session is over.
final class AuthSessionExpired extends AuthEvent {
  const AuthSessionExpired();
}
