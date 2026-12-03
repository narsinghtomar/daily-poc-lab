import 'dart:async';

/// Bridges the data layer and the BLoC: the [AuthInterceptor] calls
/// [notify] when the refresh token is rejected, and [AuthBloc] listens to
/// [stream] to sign the user out. Neither side has to know about the other.
class SessionExpiryNotifier {
  final _controller = StreamController<void>.broadcast();

  Stream<void> get stream => _controller.stream;

  void notify() {
    if (!_controller.isClosed) _controller.add(null);
  }

  Future<void> dispose() => _controller.close();
}
