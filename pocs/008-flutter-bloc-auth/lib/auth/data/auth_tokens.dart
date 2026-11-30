import 'package:equatable/equatable.dart';

/// An access/refresh token pair as returned by the auth API.
class AuthTokens extends Equatable {
  const AuthTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.expiresAt,
  });

  /// Parses `{access_token, refresh_token, expires_in}` from a login or
  /// refresh response. [now] is injectable for tests.
  factory AuthTokens.fromJson(Map<String, dynamic> json, {DateTime? now}) {
    final access = json['access_token'];
    final refresh = json['refresh_token'];
    final expiresIn = json['expires_in'];
    if (access is! String || access.isEmpty) {
      throw const FormatException('access_token missing');
    }
    if (refresh is! String || refresh.isEmpty) {
      throw const FormatException('refresh_token missing');
    }
    if (expiresIn is! int || expiresIn <= 0) {
      throw const FormatException('expires_in must be a positive integer');
    }
    return AuthTokens(
      accessToken: access,
      refreshToken: refresh,
      expiresAt: (now ?? DateTime.now()).toUtc().add(Duration(seconds: expiresIn)),
    );
  }

  final String accessToken;
  final String refreshToken;
  final DateTime expiresAt;

  /// True when the access token expires within [leeway], so callers can
  /// refresh slightly early instead of racing the server clock.
  bool isExpired({DateTime? now, Duration leeway = const Duration(seconds: 30)}) {
    final at = (now ?? DateTime.now()).toUtc();
    return !at.add(leeway).isBefore(expiresAt);
  }

  @override
  List<Object?> get props => [accessToken, refreshToken, expiresAt];

  @override
  String toString() => 'AuthTokens(expiresAt: $expiresAt)'; // never log tokens
}
