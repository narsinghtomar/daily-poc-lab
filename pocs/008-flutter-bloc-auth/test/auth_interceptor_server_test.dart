import 'dart:convert';
import 'dart:io';

import 'package:bloc_auth/auth/data/auth_interceptor.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/mock_auth_server.dart';

/// The interceptor against a real HTTP server with rotating refresh tokens.
///
/// Unlike the adapter-level tests, these go through sockets, JSON encoding and
/// Dio's real error handling, and the server rejects a reused refresh token,
/// so a double refresh would sign the user out instead of passing silently.
///
/// Keep this file on plain `test()`: `testWidgets` installs an HTTP override
/// that answers every real request with 400.
void main() {
  late MockAuthServer server;
  late InMemoryTokenStorage storage;
  late Dio dio;
  late Dio refreshDio;
  late int expiredCalls;

  setUp(() async {
    server = await MockAuthServer.start();
    storage = InMemoryTokenStorage(AuthTokens.fromJson(server.issueTokens()));
    expiredCalls = 0;

    final config = AppConfig(apiBaseUrl: server.baseUrl);
    dio = buildHttpClient(config);
    refreshDio = buildHttpClient(config);
    dio.interceptors.add(AuthInterceptor(
      dio: dio,
      refreshDio: refreshDio,
      storage: storage,
      onSessionExpired: () => expiredCalls++,
    ));
  });

  tearDown(() async {
    dio.close(force: true);
    refreshDio.close(force: true);
    await server.close();
  });

  Future<int?> statusOf(Future<Response<dynamic>> call) =>
      call.then<int?>((r) => r.statusCode, onError: (Object e) => (e as DioException).response?.statusCode);

  test('a valid token goes straight through without a refresh', () async {
    final response = await dio.get<dynamic>('/me');

    expect(response.data, {'path': '/me'});
    expect(server.apiRequests.single.authorization, 'Bearer access-1');
    expect(server.refreshCalls, 0);
  });

  test('five concurrent 401s cause exactly one refresh and all succeed', () async {
    server
      ..expireAccessToken()
      ..refreshDelay = const Duration(milliseconds: 50);

    final paths = ['/a', '/b', '/c', '/d', '/e'];
    final responses = await Future.wait(paths.map((p) => dio.get<dynamic>(p)));

    expect(responses.map((r) => r.data['path']), paths);
    expect(server.refreshCalls, 1);
    final refresh = server.requests.singleWhere((r) => r.path == '/auth/refresh');
    expect(jsonDecode(refresh.body), {'refresh_token': 'refresh-1'});
    expect(refresh.authorization, isNull, reason: 'refresh must not carry the stale access token');

    final replays = server.apiRequests.where((r) => r.authorization == 'Bearer access-2');
    expect(replays.map((r) => r.path).toSet(), paths.toSet());
    expect(replays, hasLength(paths.length), reason: 'each request is replayed exactly once');

    final stored = await storage.read();
    expect(stored?.accessToken, 'access-2');
    expect(stored?.refreshToken, 'refresh-2');
    expect(expiredCalls, 0);
  });

  test('a revoked session clears storage and expires once for all callers', () async {
    server
      ..revokeSession()
      ..refreshDelay = const Duration(milliseconds: 20);

    final statuses = await Future.wait(['/a', '/b', '/c'].map((p) => statusOf(dio.get<dynamic>(p))));

    expect(statuses, [401, 401, 401]);
    expect(server.refreshCalls, 1);
    expect(await storage.read(), isNull);
    expect(expiredCalls, 1);
  });

  test('a server error during refresh keeps the session so a later call recovers', () async {
    server
      ..expireAccessToken()
      ..refreshFailureStatus = 503;

    expect(await statusOf(dio.get<dynamic>('/a')), 401);
    expect((await storage.read())?.refreshToken, 'refresh-1');
    expect(expiredCalls, 0);

    server.refreshFailureStatus = null;
    final response = await dio.get<dynamic>('/a');

    expect(response.statusCode, 200);
    expect((await storage.read())?.accessToken, 'access-2');
    expect(server.refreshCalls, 2);
  });

  test('an unreachable refresh endpoint keeps the session', () async {
    final dead = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    final deadUrl = 'http://${dead.address.host}:${dead.port}';
    await dead.close();

    final offlineRefresh = buildHttpClient(AppConfig(apiBaseUrl: deadUrl));
    final client = buildHttpClient(AppConfig(apiBaseUrl: server.baseUrl));
    client.interceptors.add(AuthInterceptor(
      dio: client,
      refreshDio: offlineRefresh,
      storage: storage,
      onSessionExpired: () => expiredCalls++,
    ));
    server.expireAccessToken();

    expect(await statusOf(client.get<dynamic>('/a')), 401);
    expect(await storage.read(), isNotNull);
    expect(expiredCalls, 0);

    client.close(force: true);
    offlineRefresh.close(force: true);
  });

  test('a token past its local expiry is refreshed before the request is sent', () async {
    final current = (await storage.read())!;
    await storage.write(AuthTokens(
      accessToken: current.accessToken,
      refreshToken: current.refreshToken,
      expiresAt: DateTime.now().toUtc().subtract(const Duration(minutes: 1)),
    ));

    await dio.get<dynamic>('/me');

    expect(server.requests.map((r) => r.path), ['/auth/refresh', '/me']);
    expect(server.apiRequests.single.authorization, 'Bearer access-2');
  });

  test('a replay that still gets 401 fails instead of looping', () async {
    server
      ..expireAccessToken()
      ..alwaysUnauthorized.add('/admin'); // e.g. the user lost access

    expect(await statusOf(dio.get<dynamic>('/admin')), 401);
    expect(server.refreshCalls, 1);
    expect(server.apiRequests.map((r) => r.authorization), ['Bearer access-1', 'Bearer access-2']);
    expect((await storage.read())?.accessToken, 'access-2', reason: 'the refreshed session is still valid');
    expect(expiredCalls, 0);
  });
}
