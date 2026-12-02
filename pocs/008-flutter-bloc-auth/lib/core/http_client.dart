import 'package:dio/dio.dart';

import 'app_config.dart';

/// Builds a configured [Dio]. The app uses one shared instance with the
/// auth interceptor attached, plus a bare one the interceptor uses for the
/// refresh call so a failed refresh can't recurse.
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
