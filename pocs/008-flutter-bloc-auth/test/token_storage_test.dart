import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final tokens = AuthTokens(
    accessToken: 'a1',
    refreshToken: 'r1',
    expiresAt: DateTime.utc(2026, 1, 1, 12),
  );

  group('SecureTokenStorage', () {
    setUp(() => FlutterSecureStorage.setMockInitialValues({}));

    test('returns null when nothing is stored', () async {
      expect(await SecureTokenStorage().read(), isNull);
    });

    test('round-trips a token pair', () async {
      final storage = SecureTokenStorage();
      await storage.write(tokens);
      expect(await storage.read(), tokens);
    });

    test('clear removes every key', () async {
      final storage = SecureTokenStorage();
      await storage.write(tokens);
      await storage.clear();
      expect(await storage.read(), isNull);
    });

    test('treats a corrupt expiry as signed out and wipes it', () async {
      FlutterSecureStorage.setMockInitialValues({
        'auth.access_token': 'a1',
        'auth.refresh_token': 'r1',
        'auth.expires_at': 'not-a-date',
      });
      final storage = SecureTokenStorage();
      expect(await storage.read(), isNull);
      expect(await const FlutterSecureStorage().readAll(), isEmpty);
    });
  });

  test('InMemoryTokenStorage stores and clears', () async {
    final storage = InMemoryTokenStorage();
    await storage.write(tokens);
    expect(await storage.read(), tokens);
    await storage.clear();
    expect(await storage.read(), isNull);
  });
}
