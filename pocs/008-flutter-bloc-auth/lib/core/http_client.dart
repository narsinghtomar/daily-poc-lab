import 'package:dio/dio.dart';

import 'app_config.dart';

/// Builds the app's single [Dio] instance. Interceptors (auth header,
/// token refresh) are added here as later milestones land, so every
/// repository shares one configured client.
Dio buildHttpClient(AppConfig config, {List<Interceptor> interceptors = const []}) {
  final dio = Dio(
    BaseOptions(
      baseUrl: config.apiBaseUrl,
      connectTimeout: config.connectTimeout,
      receiveTimeout: config.receiveTimeout,
      contentType: Headers.jsonContentType,
      responseType: ResponseType.json,
    ),
  );
  dio.interceptors.addAll(interceptors);
  return dio;
}
