import 'dart:async';

import 'package:bloc_auth/auth/data/auth_interceptor.dart';
import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_adapter.dart';

void main() {
  const config = AppConfig(apiBaseUrl: 'https://api.example.test');
  final now = DateTime.utc(2026, 12, 2, 12);
  final valid = AuthTokens(accessToken: 'a1', refreshToken: 'r1', expiresAt: now.add(const Duration(minutes: 15)));
  final fresh = AuthTokens(accessToken: 'a2', refreshToken: 'r2', expiresAt: now.add(const Duration(minutes: 15)));

  late FakeAdapter api;
  late FakeAdapter auth;
  late InMemoryTokenStorage storage;
  late Dio dio;
  late int expiredCalls;

  /// API that accepts only `Bearer a2`.
  Future<ResponseBody> acceptsA2(RequestOptions o) async => o.headers['Authorization'] == 'Bearer a2'
      ? FakeAdapter.json({'path': o.path}, 200)
      : FakeAdapter.json({'error': 'expired'}, 401);

  /// Refresh endpoint that answers after a short delay, so concurrent
  /// requests overlap with it.
  Future<ResponseBody> refreshOk(RequestOptions o) async {
    await Future<void>.delayed(const Duration(milliseconds: 20));
    return FakeAdapter.json({'access_token': 'a2', 'refresh_token': 'r2', 'expires_in': 900}, 200);
  }

  setUp(() {
    expiredCalls = 0;
    storage = InMemoryTokenStorage(valid);
    api = FakeAdapter(acceptsA2);
    auth = FakeAdapter(refreshOk);
    dio = buildHttpClient(config)..httpClientAdapter = api;
    final refreshDio = buildHttpClient(config)..httpClientAdapter = auth;
    dio.interceptors.add(AuthInterceptor(
      dio: dio,
      refreshDio: refreshDio,
      storage: storage,
      clock: () => now,
      onSessionExpired: () => expiredCalls++,
    ));
  });

  test('attaches the stored access token', () async {
    api.handler = (_) async => FakeAdapter.json({}, 200);
    await dio.get<dynamic>('/me');
    expect(api.requests.single.headers['Authorization'], 'Bearer a1');
  });

  test('skip-auth requests carry no token and never refresh', () async {
    await expectLater(
      dio.post<dynamic>('/auth/login', options: Options(extra: {AuthInterceptor.skipAuthKey: true})),
      throwsA(isA<DioException>().having((e) => e.response?.statusCode, 'status', 401)),
    );
    expect(api.requests.single.headers.containsKey('Authorization'), isFalse);
    expect(auth.requests, isEmpty);
  });

  test('concurrent 401s trigger one refresh and every request is replayed', () async {
    final results = await Future.wait([
      dio.get<dynamic>('/a'),
      dio.get<dynamic>('/b'),
      dio.get<dynamic>('/c'),
    ]);

    expect(results.map((r) => r.data['path']), ['/a', '/b', '/c']);
    expect(auth.requests, hasLength(1));
    expect(auth.requests.single.data, {'refresh_token': 'r1'});
    expect(await storage.read(), fresh);
    expect(expiredCalls, 0);
  });

  test('requests started during a refresh wait for the new token', () async {
    final first = dio.get<dynamic>('/a');
    await Future<void>.delayed(const Duration(milliseconds: 5)); // refresh now in flight
    final second = dio.get<dynamic>('/b');
    await Future.wait([first, second]);

    final bRequests = api.requests.where((r) => r.path == '/b').toList();
    expect(bRequests.single.headers['Authorization'], 'Bearer a2');
    expect(auth.requests, hasLength(1));
  });

  test('rejected refresh clears the session once and fails every waiter', () async {
    auth.handler = (_) async => FakeAdapter.json({'error': 'invalid_grant'}, 401);

    final outcomes = await Future.wait(
      ['/a', '/b', '/c'].map((p) => dio.get<dynamic>(p).then<int?>((_) => 200, onError: (Object e) {
            return (e as DioException).response?.statusCode;
          })),
    );

    expect(outcomes, [401, 401, 401]);
    expect(auth.requests, hasLength(1));
    expect(await storage.read(), isNull);
    expect(expiredCalls, 1);
  });

  test('a replayed request that 401s again is not refreshed again', () async {
    api.handler = (_) async => FakeAdapter.json({}, 401);

    await expectLater(dio.get<dynamic>('/a'), throwsA(isA<DioException>()));
    expect(auth.requests, hasLength(1));
    expect(api.requests, hasLength(2)); // original + one replay
  });

  test('network failure during refresh keeps the session', () async {
    auth.handler = (o) async => throw DioException.connectionError(requestOptions: o, reason: 'offline');

    await expectLater(
      dio.get<dynamic>('/a'),
      throwsA(isA<DioException>().having((e) => e.response?.statusCode, 'status', 401)),
    );
    expect(await storage.read(), valid);
    expect(expiredCalls, 0);
  });

  test('an expired token is refreshed before the request is sent', () async {
    await storage.write(AuthTokens(accessToken: 'a1', refreshToken: 'r1', expiresAt: now));

    await dio.get<dynamic>('/a');

    expect(api.requests.single.headers['Authorization'], 'Bearer a2');
    expect(auth.requests, hasLength(1));
  });

  test('a 401 for an already replaced token is replayed without refreshing', () async {
    final gate = Completer<void>();
    api.handler = (o) async {
      if (o.headers['Authorization'] == 'Bearer a1') {
        await gate.future;
        return FakeAdapter.json({}, 401);
      }
      return acceptsA2(o);
    };

    final pending = dio.get<dynamic>('/a');
    await Future<void>.delayed(Duration.zero);
    await storage.write(fresh); // another request refreshed meanwhile
    gate.complete();

    expect((await pending).statusCode, 200);
    expect(auth.requests, isEmpty);
  });
}

