import 'package:bloc_auth/auth/data/auth_repository.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_adapter.dart';

void main() {
  late FakeAdapter adapter;
  late InMemoryTokenStorage storage;
  late AuthRepository repo;

  setUp(() {
    adapter = FakeAdapter((_) async => FakeAdapter.json({}, 200));
    final dio = buildHttpClient(const AppConfig(apiBaseUrl: 'https://api.example.test'))
      ..httpClientAdapter = adapter;
    storage = InMemoryTokenStorage();
    repo = AuthRepository(dio: dio, storage: storage);
  });

  test('login posts credentials and persists tokens', () async {
    adapter.handler = (_) async => FakeAdapter.json(
          {'access_token': 'a1', 'refresh_token': 'r1', 'expires_in': 900},
          200,
        );

    final tokens = await repo.login(email: 'a@b.co', password: 'pw');

    expect(tokens.accessToken, 'a1');
    expect(await storage.read(), tokens);
    expect(adapter.requests.single.path, '/auth/login');
    expect(adapter.requests.single.method, 'POST');
  });

  Future<AuthFailure?> failureFor(FakeHandler handler) async {
    adapter.handler = handler;
    try {
      await repo.login(email: 'a@b.co', password: 'pw');
      return null;
    } on AuthException catch (e) {
      return e.failure;
    }
  }

  test('maps 401 to invalidCredentials', () async {
    expect(
      await failureFor((_) async => FakeAdapter.json({'error': 'nope'}, 401)),
      AuthFailure.invalidCredentials,
    );
  });

  test('maps 5xx to server', () async {
    expect(await failureFor((_) async => FakeAdapter.json({}, 503)), AuthFailure.server);
  });

  test('maps connection errors to network', () async {
    expect(
      await failureFor(
        (o) async => throw DioException.connectionError(requestOptions: o, reason: 'offline'),
      ),
      AuthFailure.network,
    );
  });

  test('maps a malformed body to server and stores nothing', () async {
    expect(
      await failureFor((_) async => FakeAdapter.json({'access_token': 'a1'}, 200)),
      AuthFailure.server,
    );
    expect(await storage.read(), isNull);
  });

  test('logout clears stored tokens', () async {
    adapter.handler = (_) async => FakeAdapter.json(
          {'access_token': 'a1', 'refresh_token': 'r1', 'expires_in': 900},
          200,
        );
    await repo.login(email: 'a@b.co', password: 'pw');
    await repo.logout();
    expect(await repo.restoreSession(), isNull);
  });
}
