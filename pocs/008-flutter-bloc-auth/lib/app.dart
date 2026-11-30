import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'auth/data/token_storage.dart';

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
      ],
      child: MaterialApp(
        title: 'BLoC Auth',
        theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
        home: const _PlaceholderHome(),
      ),
    );
  }
}

class _PlaceholderHome extends StatelessWidget {
  const _PlaceholderHome();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(child: Text('Auth flow coming next')),
    );
  }
}
