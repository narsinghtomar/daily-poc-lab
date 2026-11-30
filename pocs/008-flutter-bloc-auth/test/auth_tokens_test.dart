import 'package:bloc_auth/auth/data/auth_tokens.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime.utc(2026, 1, 1, 12);

  group('AuthTokens.fromJson', () {
    test('parses tokens and computes expiry from expires_in', () {
      final tokens = AuthTokens.fromJson(
        {'access_token': 'a1', 'refresh_token': 'r1', 'expires_in': 900},
        now: now,
      );
      expect(tokens.accessToken, 'a1');
      expect(tokens.refreshToken, 'r1');
      expect(tokens.expiresAt, now.add(const Duration(minutes: 15)));
    });

    test('rejects missing or invalid fields', () {
      expect(
        () => AuthTokens.fromJson({'refresh_token': 'r', 'expires_in': 60}),
        throwsFormatException,
      );
      expect(
        () => AuthTokens.fromJson({'access_token': 'a', 'expires_in': 60}),
        throwsFormatException,
      );
      expect(
        () => AuthTokens.fromJson(
          {'access_token': 'a', 'refresh_token': 'r', 'expires_in': 0},
        ),
        throwsFormatException,
      );
    });
  });

  group('isExpired', () {
    final tokens = AuthTokens(
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: now.add(const Duration(minutes: 5)),
    );

    test('is false well before expiry', () {
      expect(tokens.isExpired(now: now), isFalse);
    });

    test('is true inside the leeway window', () {
      final almost = now.add(const Duration(minutes: 4, seconds: 45));
      expect(tokens.isExpired(now: almost), isTrue);
    });

    test('is true after expiry', () {
      expect(tokens.isExpired(now: now.add(const Duration(hours: 1))), isTrue);
    });
  });

  test('toString does not leak token values', () {
    final tokens = AuthTokens(accessToken: 'secret-a', refreshToken: 'secret-r', expiresAt: now);
    expect(tokens.toString(), isNot(contains('secret')));
  });
}
