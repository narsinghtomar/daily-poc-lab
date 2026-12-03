import 'package:bloc_auth/app.dart';
import 'package:bloc_auth/auth/data/auth_interceptor.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/auth/data/session_expiry.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:bloc_auth/routing/route_guard.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_adapter.dart';

void main() {
  const config = AppConfig(apiBaseUrl: 'https://api.example.test');

  late FakeAdapter api;
  late FakeAdapter refresh;
  late InMemoryTokenStorage storage;
  late SessionExpiryNotifier expiry;
  late Dio dio;

  setUp(() {
    api = FakeAdapter((_) async => FakeAdapter.json({}, 200));
    refresh = FakeAdapter((_) async => FakeAdapter.json({'error': 'invalid_grant'}, 401));
    expiry = SessionExpiryNotifier();
    addTearDown(expiry.dispose);
  });

  Future<void> pumpApp(WidgetTester tester, {AuthTokens? stored}) async {
    storage = InMemoryTokenStorage(stored);
    dio = buildHttpClient(config)..httpClientAdapter = api;
    dio.interceptors.add(AuthInterceptor(
      dio: dio,
      refreshDio: buildHttpClient(config)..httpClientAdapter = refresh,
      storage: storage,
      onSessionExpired: expiry.notify,
    ));
    await tester.pumpWidget(BlocAuthApp(dio: dio, tokenStorage: storage, sessionExpiry: expiry));
    await tester.pumpAndSettle();
  }

  NavigatorState navigator(WidgetTester tester) => tester.state(find.byType(Navigator));

  final session = AuthTokens(accessToken: 'a1', refreshToken: 'r1', expiresAt: DateTime.utc(2030));

  testWidgets('signed-out users cannot open a protected route', (tester) async {
    await pumpApp(tester);
    navigator(tester).pushNamed(AppRoutes.home);
    await tester.pumpAndSettle();
    expect(find.text('Signed in'), findsNothing);
    expect(find.byKey(const Key('login_submit')), findsOneWidget);
  });

  testWidgets('a restored session opens home, and login redirects back to it', (tester) async {
    await pumpApp(tester, stored: session);
    expect(find.text('Signed in'), findsOneWidget);
    expect(navigator(tester).canPop(), isFalse);

    navigator(tester).pushNamed(AppRoutes.login);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('login_submit')), findsNothing);
  });

  testWidgets('a rejected refresh signs the user out and explains why', (tester) async {
    api.handler = (_) async => FakeAdapter.json({'error': 'expired'}, 401);
    await pumpApp(tester, stored: session);
    expect(find.text('Signed in'), findsOneWidget);

    Object? error;
    dio.get<dynamic>('/me').then<void>((_) {}, onError: (Object e) => error = e);
    await tester.pumpAndSettle();

    expect(error, isA<DioException>());
    expect(refresh.requests, hasLength(1));
    expect(await storage.read(), isNull);
    expect(find.text('Your session expired. Please sign in again.'), findsOneWidget);
    // The stack was reset: back can't return to the protected screen.
    expect(navigator(tester).canPop(), isFalse);
  });

  testWidgets('a network failure during refresh keeps the user signed in', (tester) async {
    api.handler = (_) async => FakeAdapter.json({'error': 'expired'}, 401);
    refresh.handler = (o) async => throw DioException.connectionError(
          requestOptions: o,
          reason: 'offline',
        );
    await pumpApp(tester, stored: session);

    Object? error;
    dio.get<dynamic>('/me').then<void>((_) {}, onError: (Object e) => error = e);
    await tester.pumpAndSettle();

    expect(error, isA<DioException>());

    expect(find.text('Signed in'), findsOneWidget);
    expect(await storage.read(), session);
  });
}
