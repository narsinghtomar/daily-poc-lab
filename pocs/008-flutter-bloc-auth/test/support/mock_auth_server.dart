import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// One request as the server saw it.
class RecordedRequest {
  const RecordedRequest(this.method, this.path, this.authorization, this.body);

  final String method;
  final String path;
  final String? authorization;
  final String body;
}

/// Real HTTP server on a random loopback port that behaves like an auth API
/// with rotating refresh tokens:
///
/// - `POST /auth/refresh` with the current refresh token returns a new
///   access/refresh pair and invalidates the old pair. Reusing an old refresh
///   token gets `401 invalid_grant`, so a client that refreshes twice in
///   parallel signs itself out.
/// - Every other path answers 200 for the current access token, 401 otherwise
///   (or always 401 if listed in [alwaysUnauthorized]).
///
/// Tests drive it with [expireAccessToken], [revokeSession],
/// [refreshFailureStatus], [refreshDelay] and [alwaysUnauthorized], and
/// assert on [requests].
class MockAuthServer {
  MockAuthServer._(this._server) {
    _server.listen((request) => unawaited(_handle(request)));
  }

  static Future<MockAuthServer> start() async =>
      MockAuthServer._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));

  final HttpServer _server;
  final requests = <RecordedRequest>[];

  /// Holds refresh responses so concurrent requests overlap with them.
  Duration refreshDelay = Duration.zero;

  /// When set, the refresh endpoint answers with this status (e.g. 503).
  int? refreshFailureStatus;

  /// Paths that answer 401 even for a valid token.
  final alwaysUnauthorized = <String>{};

  int _issued = 0;
  String? _access;
  String? _refresh;

  String get baseUrl => 'http://${_server.address.host}:${_server.port}';

  int get refreshCalls => requests.where((r) => r.path == '/auth/refresh').length;

  /// Requests to protected endpoints, in arrival order.
  List<RecordedRequest> get apiRequests => requests.where((r) => r.path != '/auth/refresh').toList();

  /// Starts a new session, as a login would, and returns the token body.
  Map<String, Object> issueTokens() {
    _issued++;
    _access = 'access-$_issued';
    _refresh = 'refresh-$_issued';
    return {'access_token': _access!, 'refresh_token': _refresh!, 'expires_in': 900};
  }

  /// The access token dies server-side before the client thinks it should.
  void expireAccessToken() => _access = null;

  /// The refresh token is revoked too (password change, admin sign-out).
  void revokeSession() {
    _access = null;
    _refresh = null;
  }

  Future<void> close() => _server.close(force: true);

  Future<void> _handle(HttpRequest request) async {
    final body = await utf8.decoder.bind(request).join();
    final authorization = request.headers.value(HttpHeaders.authorizationHeader);
    requests.add(RecordedRequest(request.method, request.uri.path, authorization, body));

    if (request.method == 'POST' && request.uri.path == '/auth/refresh') {
      return _refreshTokens(request.response, body);
    }
    if (_access != null &&
        authorization == 'Bearer $_access' &&
        !alwaysUnauthorized.contains(request.uri.path)) {
      return _json(request.response, 200, {'path': request.uri.path});
    }
    return _json(request.response, 401, {'error': 'invalid_token'});
  }

  Future<void> _refreshTokens(HttpResponse response, String body) async {
    if (refreshDelay > Duration.zero) await Future<void>.delayed(refreshDelay);

    final failure = refreshFailureStatus;
    if (failure != null) return _json(response, failure, {'error': 'unavailable'});

    Object? presented;
    try {
      presented = (jsonDecode(body) as Map<String, dynamic>)['refresh_token'];
    } catch (_) {
      presented = null; // not JSON, or not an object
    }
    if (_refresh == null || presented != _refresh) {
      return _json(response, 401, {'error': 'invalid_grant'});
    }
    return _json(response, 200, issueTokens());
  }

  Future<void> _json(HttpResponse response, int status, Object body) async {
    response
      ..statusCode = status
      ..headers.contentType = ContentType.json
      ..write(jsonEncode(body));
    await response.close();
  }
}
