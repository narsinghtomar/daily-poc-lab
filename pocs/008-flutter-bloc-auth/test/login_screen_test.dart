import 'package:bloc_auth/app.dart';
import 'package:bloc_auth/auth/data/token_storage.dart';
import 'package:bloc_auth/auth/view/login_validators.dart';
import 'package:bloc_auth/core/app_config.dart';
import 'package:bloc_auth/core/http_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_adapter.dart';

void main() {
  group('validators', () {
    test('email', () {
      expect(validateEmail(''), isNotNull);
      expect(validateEmail('nope'), isNotNull);
      expect(validateEmail(' a@b.co '), isNull);
    });

    test('password', () {
      expect(validatePassword(''), isNotNull);
      expect(validatePassword('x'), isNull);
    });
  });

  late FakeAdapter adapter;

  Future<void> pumpApp(WidgetTester tester) async {
    final dio = buildHttpClient(const AppConfig(apiBaseUrl: 'https://api.example.test'))
      ..httpClientAdapter = adapter;
    await tester.pumpWidget(BlocAuthApp(dio: dio, tokenStorage: InMemoryTokenStorage()));
    await tester.pumpAndSettle();
  }

  Future<void> submit(WidgetTester tester, {String email = 'a@b.co', String password = 'pw'}) async {
    await tester.enterText(find.byKey(const Key('login_email')), email);
    await tester.enterText(find.byKey(const Key('login_password')), password);
    await tester.tap(find.byKey(const Key('login_submit')));
    await tester.pumpAndSettle();
  }

  testWidgets('invalid input shows field errors and sends nothing', (tester) async {
    adapter = FakeAdapter((_) async => FakeAdapter.json({}, 200));
    await pumpApp(tester);
    await submit(tester, email: 'bad', password: '');
    expect(find.text('Enter a valid email'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);
    expect(adapter.requests, isEmpty);
  });

  testWidgets('wrong credentials show an error message', (tester) async {
    adapter = FakeAdapter((_) async => FakeAdapter.json({'error': 'nope'}, 401));
    await pumpApp(tester);
    await submit(tester);
    expect(find.text('Email or password is incorrect.'), findsOneWidget);
  });

  testWidgets('successful login lands on home and logout returns to login', (tester) async {
    adapter = FakeAdapter(
      (_) async => FakeAdapter.json(
        {'access_token': 'a1', 'refresh_token': 'r1', 'expires_in': 900},
        200,
      ),
    );
    await pumpApp(tester);
    await submit(tester);
    expect(find.text('Signed in'), findsOneWidget);

    await tester.tap(find.byKey(const Key('logout')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('login_submit')), findsOneWidget);
  });
}
