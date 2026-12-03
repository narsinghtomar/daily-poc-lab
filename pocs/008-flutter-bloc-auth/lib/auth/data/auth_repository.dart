import 'package:dio/dio.dart';

import 'auth_interceptor.dart';
import 'auth_tokens.dart';
import 'token_storage.dart';

/// Why the user is signed out, mapped to something safe to show them.
/// [sessionExpired] comes from a rejected refresh, the rest from login.
enum AuthFailure { invalidCredentials, network, server, sessionExpired }

class AuthException implements Exception {
  const AuthException(this.failure);

  final AuthFailure failure;

  @override
  String toString() => 'AuthException($failure)';
}

/// Talks to the auth API and owns the persisted session.
///
/// The BLoC only sees [AuthTokens] or an [AuthException]; HTTP details and
/// storage stay behind this class.
class AuthRepository {
  AuthRepository({required Dio dio, required TokenStorage storage})
      : _dio = dio,
        _storage = storage;

  final Dio _dio;
  final TokenStorage _storage;

  /// Returns the stored session, or null if the user is signed out.
  Future<AuthTokens?> restoreSession() => _storage.read();

  Future<AuthTokens> login({required String email, required String password}) async {
    try {
      final response = await _dio.post<Map<String, dynamic>>(
        '/auth/login',
        data: {'email': email, 'password': password},
        // A 401 here means wrong credentials, not an expired session.
        options: Options(extra: {AuthInterceptor.skipAuthKey: true}),
      );
      final body = response.data;
      if (body == null) throw const AuthException(AuthFailure.server);
      final tokens = AuthTokens.fromJson(body);
      await _storage.write(tokens);
      return tokens;
    } on DioException catch (e) {
      throw AuthException(_mapDioError(e));
    } on FormatException {
      throw const AuthException(AuthFailure.server);
    }
  }

  /// Signs out locally. Local state must always be cleared, even when the
  /// server cannot be reached.
  Future<void> logout() => _storage.clear();

  static AuthFailure _mapDioError(DioException e) {
    switch (e.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
      case DioExceptionType.connectionError:
        return AuthFailure.network;
      case DioExceptionType.badResponse:
        final status = e.response?.statusCode ?? 0;
        return status == 400 || status == 401 ? AuthFailure.invalidCredentials : AuthFailure.server;
      default:
        return AuthFailure.server;
    }
  }
}
