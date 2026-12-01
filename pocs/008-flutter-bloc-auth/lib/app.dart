import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'auth/bloc/auth_bloc.dart';
import 'auth/data/auth_repository.dart';
import 'auth/data/token_storage.dart';
import 'auth/view/login_screen.dart';

/// Root widget. Shared dependencies are provided once here so screens
/// and BLoCs read them from context instead of constructing their own.
class BlocAuthApp extends StatelessWidget {
  const BlocAuthApp({super.key, required this.dio, required this.tokenStorage});

  final Dio dio;
  final TokenStorage tokenStorage;

  @override
  Widget build(BuildContext context) {
    return MultiRepositoryProvider(
      providers: [
        RepositoryProvider<Dio>.value(value: dio),
        RepositoryProvider<TokenStorage>.value(value: tokenStorage),
        RepositoryProvider<AuthRepository>(
          create: (_) => AuthRepository(dio: dio, storage: tokenStorage),
        ),
      ],
      child: BlocProvider(
        create: (context) =>
            AuthBloc(repository: context.read<AuthRepository>())..add(const AuthStarted()),
        child: MaterialApp(
          title: 'BLoC Auth',
          theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
          home: const _AuthGate(),
        ),
      ),
    );
  }
}

/// Picks the screen from auth state. A proper route guard replaces this
/// once navigation grows past two screens.
class _AuthGate extends StatelessWidget {
  const _AuthGate();

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AuthBloc>().state;
    return switch (state) {
      AuthUnknown() => const Scaffold(body: Center(child: CircularProgressIndicator())),
      AuthAuthenticated() => const _SignedInHome(),
      AuthUnauthenticated() || AuthInProgress() => const LoginScreen(),
    };
  }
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
