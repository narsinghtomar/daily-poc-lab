import 'package:bloc_auth/app.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('buildHttpClient applies base URL, timeouts and JSON defaults', () {
    const config = AppConfig(apiBaseUrl: 'https://api.example.test');
    final dio = buildHttpClient(config);
    expect(dio.options.baseUrl, 'https://api.example.test');
    expect(dio.options.connectTimeout, config.connectTimeout);
    expect(dio.options.receiveTimeout, config.receiveTimeout);
    expect(dio.options.responseType, ResponseType.json);
  });

  test('buildHttpClient installs the given interceptors', () {
    final marker = InterceptorsWrapper();
    final dio = buildHttpClient(
      const AppConfig(apiBaseUrl: 'https://api.example.test'),
      interceptors: [marker],
    );
    expect(dio.interceptors, contains(marker));
  });

  testWidgets('app boots with injected dependencies', (tester) async {
    await tester.pumpWidget(
      BlocAuthApp(
        dio: buildHttpClient(const AppConfig(apiBaseUrl: 'https://api.example.test')),
        tokenStorage: InMemoryTokenStorage(),
      ),
    );
    expect(find.text('Auth flow coming next'), findsOneWidget);
  });
}
