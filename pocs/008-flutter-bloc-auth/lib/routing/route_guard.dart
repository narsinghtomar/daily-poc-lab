import '../auth/bloc/auth_bloc.dart';

abstract final class AppRoutes {
  static const splash = '/';
  static const login = '/login';
  static const home = '/home';

  /// Routes that need a signed-in user.
  static const protected = {home};

  /// Routes only meant for signed-out users.
  static const guestOnly = {login};
}

/// Decides which route to actually show for [requested] given the current
/// auth state. Pure, so the rules can be tested without widgets.
///
/// - While the session is being restored, everything shows the splash.
/// - Signed out: protected, unknown and splash routes go to login.
/// - Signed in: login, unknown and splash routes go to home.
String resolveRoute(String? requested, AuthState state) {
  switch (state) {
    case AuthUnknown():
      return AppRoutes.splash;
    case AuthAuthenticated():
      if (requested == null || !AppRoutes.protected.contains(requested)) return AppRoutes.home;
      return requested;
    case AuthUnauthenticated() || AuthInProgress():
      if (requested == null || !AppRoutes.guestOnly.contains(requested)) return AppRoutes.login;
      return requested;
  }
}

/// True when the change from [previous] to [current] should reset the
/// navigation stack: the session was resolved, started or ended. Moving
/// between signed-out states (e.g. a failed login) keeps the stack.
bool isSessionBoundary(AuthState previous, AuthState current) =>
    previous is AuthUnknown || (previous is AuthAuthenticated) != (current is AuthAuthenticated);
