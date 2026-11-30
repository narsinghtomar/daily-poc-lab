/// Build-time configuration, injected with `--dart-define`.
///
/// Nothing secret lives here: the API base URL is public, and tokens are
/// only ever held in [TokenStorage].
class AppConfig {
  const AppConfig({
    required this.apiBaseUrl,
    this.connectTimeout = const Duration(seconds: 10),
    this.receiveTimeout = const Duration(seconds: 15),
  });

  factory AppConfig.fromEnvironment() {
    const baseUrl = String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'http://localhost:8080',
    );
    return AppConfig(apiBaseUrl: baseUrl);
  }

  final String apiBaseUrl;
  final Duration connectTimeout;
  final Duration receiveTimeout;
}
