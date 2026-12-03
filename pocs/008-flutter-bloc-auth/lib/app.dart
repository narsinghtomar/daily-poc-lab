import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'auth/bloc/auth_bloc.dart';
import 'auth/data/auth_repository.dart';
import 'auth/data/session_expiry.dart';
import 'auth/data/token_storage.dart';
import 'auth/view/login_screen.dart';
import 'routing/route_guard.dart';

/// Root widget. Shared dependencies are provided once here so screens
/// and BLoCs read them from context instead of constructing their own.
class BlocAuthApp extends StatefulWidget {
  const BlocAuthApp({
    super.key,
    required this.dio,
    required this.tokenStorage,
    this.sessionExpiry,
  });

  final Dio dio;
  final TokenStorage tokenStorage;

  /// Fired by the auth interceptor when the refresh token is rejected.
  final SessionExpiryNotifier? sessionExpiry;

  @override
  State<BlocAuthApp> createState() => _BlocAuthAppState();
}

class _BlocAuthAppState extends State<BlocAuthApp> {
  final _navigatorKey = GlobalKey<NavigatorState>();

  @override
  Widget build(BuildContext context) {
    return MultiRepositoryProvider(
      providers: [
        RepositoryProvider<Dio>.value(value: widget.dio),
        RepositoryProvider<TokenStorage>.value(value: widget.tokenStorage),
        RepositoryProvider<AuthRepository>(
          create: (_) => AuthRepository(dio: widget.dio, storage: widget.tokenStorage),
        ),
      ],
      child: BlocProvider(
        create: (context) => AuthBloc(
          repository: context.read<AuthRepository>(),
          sessionExpired: widget.sessionExpiry?.stream,
        )..add(const AuthStarted()),
        child: Builder(
          builder: (context) => MaterialApp(
            title: 'BLoC Auth',
            theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
            navigatorKey: _navigatorKey,
            initialRoute: AppRoutes.splash,
            // Every navigation, including deep links and pushNamed calls,
            // passes the guard first.
            onGenerateRoute: (settings) =>
                _buildRoute(resolveRoute(settings.name, context.read<AuthBloc>().state)),
            builder: (context, child) => BlocListener<AuthBloc, AuthState>(
              listenWhen: isSessionBoundary,
              // Sign-in, sign-out and session expiry drop the whole stack so
              // no protected screen stays reachable with the back button.
              listener: (context, state) => _navigatorKey.currentState
                  ?.pushNamedAndRemoveUntil(resolveRoute(null, state), (_) => false),
              child: child!,
            ),
          ),
        ),
      ),
    );
  }

  Route<void> _buildRoute(String name) {
    final Widget page = switch (name) {
      AppRoutes.home => const _SignedInHome(),
      AppRoutes.login => const LoginScreen(),
      _ => const _Splash(),
    };
    return MaterialPageRoute<void>(settings: RouteSettings(name: name), builder: (_) => page);
  }
}

class _Splash extends StatelessWidget {
  const _Splash();

  @override
  Widget build(BuildContext context) =>
      const Scaffold(body: Center(child: CircularProgressIndicator()));
}

class _SignedInHome extends StatelessWidget {
  const _SignedInHome();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Home'),
        actions: [
          IconButton(
            key: const Key('logout'),
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: () => context.read<AuthBloc>().add(const AuthLogoutRequested()),
          ),
        ],
      ),
      body: const Center(child: Text('Signed in')),
    );
  }
}
