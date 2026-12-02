import 'package:dio/dio.dart';

import 'auth_tokens.dart';
import 'token_storage.dart';

/// Called once when the refresh token is rejected and the session is gone.
typedef SessionExpiredCallback = void Function();

/// Attaches the access token to every request and renews it when it expires.
///
/// Guarantees:
/// - At most one refresh call is in flight. Requests that hit a 401 (or start)
///   while a refresh is running wait for it instead of starting their own.
/// - Each failed request is replayed at most once, with the new token.
/// - A 401 for a token that was already replaced is replayed without another
///   refresh.
/// - If the server rejects the refresh token, storage is cleared and
///   [onSessionExpired] fires once, no matter how many requests were waiting.
/// - Network errors during refresh keep the session; the original error is
///   returned so the caller can retry later.
class AuthInterceptor extends Interceptor {
  AuthInterceptor({
    required Dio dio,
    required Dio refreshDio,
    required TokenStorage storage,
    this.onSessionExpired,
    this.refreshPath = '/auth/refresh',
    DateTime Function()? clock,
  })  : _dio = dio,
        _refreshDio = refreshDio,
        _storage = storage,
        _clock = clock ?? DateTime.now;

  /// Set `options.extra[AuthInterceptor.skipAuthKey] = true` on calls that
  /// must not carry or refresh a token, such as login.
  static const skipAuthKey = 'auth.skip';
  static const _retriedKey = 'auth.retried';
  static const _header = 'Authorization';

  /// Replays requests; normally the same [Dio] this interceptor is attached to.
  final Dio _dio;

  /// Bare client for the refresh call, without this interceptor, so a failing
  /// refresh cannot recurse into another refresh.
  final Dio _refreshDio;
  final TokenStorage _storage;
  final DateTime Function() _clock;
  final String refreshPath;
  SessionExpiredCallback? onSessionExpired;

  Future<AuthTokens?>? _inFlight;

  @override
  Future<void> onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    if (options.extra[skipAuthKey] == true) return handler.next(options);

    try {
      // Don't send a token we already know is being replaced.
      var tokens = await (_inFlight ?? _storage.read());
      if (tokens != null && tokens.isExpired(now: _clock())) {
        tokens = await _refresh(tokens);
      }
      if (tokens != null) options.headers[_header] = 'Bearer ${tokens.accessToken}';
      handler.next(options);
    } on DioException catch (e) {
      // Refresh failed on the network: surface it against this request.
      handler.reject(e.copyWith(requestOptions: options));
    }
  }

  @override
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final request = err.requestOptions;
    if (err.response?.statusCode != 401 ||
        request.extra[skipAuthKey] == true ||
        request.extra[_retriedKey] == true) {
      return handler.next(err);
    }

    final AuthTokens? fresh;
    try {
      final current = await (_inFlight ?? _storage.read());
      if (current == null) return handler.next(err);
      fresh = _sentToken(request) == current.accessToken ? await _refresh(current) : current;
    } on DioException {
      return handler.next(err);
    }
    if (fresh == null) return handler.next(err);

    try {
      final replay = request.copyWith(extra: {...request.extra, _retriedKey: true});
      handler.resolve(await _dio.fetch<dynamic>(replay));
    } on DioException catch (e) {
      handler.next(e);
    }
  }

  String? _sentToken(RequestOptions options) {
    final value = options.headers[_header];
    if (value is! String || !value.startsWith('Bearer ')) return null;
    return value.substring('Bearer '.length);
  }

  /// Single-flight refresh. Returns null when the session is over.
  Future<AuthTokens?> _refresh(AuthTokens stale) {
    return _inFlight ??= _doRefresh(stale).whenComplete(() => _inFlight = null);
  }

  Future<AuthTokens?> _doRefresh(AuthTokens stale) async {
    try {
      final response = await _refreshDio.post<Map<String, dynamic>>(
        refreshPath,
        data: {'refresh_token': stale.refreshToken},
      );
      final body = response.data;
      if (body == null) throw const FormatException('empty refresh response');
      final fresh = AuthTokens.fromJson(body, now: _clock());
      await _storage.write(fresh);
      return fresh;
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      if (status == 400 || status == 401 || status == 403) {
        await _expireSession();
        return null;
      }
      rethrow;
    } on FormatException {
      // A server that answers 2xx with garbage can't give us a session either.
      await _expireSession();
      return null;
    }
  }

  Future<void> _expireSession() async {
    await _storage.clear();
    onSessionExpired?.call();
  }
}
