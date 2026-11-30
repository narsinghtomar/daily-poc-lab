import 'package:flutter/material.dart';

import 'app.dart';
import 'auth/data/token_storage.dart';
import 'core/app_config.dart';
import 'core/http_client.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final config = AppConfig.fromEnvironment();
  runApp(
    BlocAuthApp(
      dio: buildHttpClient(config),
      tokenStorage: SecureTokenStorage(),
    ),
  );
}
