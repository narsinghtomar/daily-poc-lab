import 'package:flutter/material.dart';

import 'app.dart';
import 'auth/data/auth_interceptor.dart';
import 'auth/data/session_expiry.dart';
import 'auth/data/token_storage.dart';
import 'core/app_config.dart';
import 'core/http_client.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final config = AppConfig.fromEnvironment();
  final storage = SecureTokenStorage();
  final sessionExpiry = SessionExpiryNotifier();
  final dio = buildHttpClient(config);
  dio.interceptors.add(
    AuthInterceptor(
      dio: dio,
      refreshDio: buildHttpClient(config),
      storage: storage,
      onSessionExpired: sessionExpiry.notify,
    ),
  );
  runApp(BlocAuthApp(dio: dio, tokenStorage: storage, sessionExpiry: sessionExpiry));
}
