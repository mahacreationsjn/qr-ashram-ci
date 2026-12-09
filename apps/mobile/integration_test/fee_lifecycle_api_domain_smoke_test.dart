import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:qr_ashram_mobile/main.dart' as app;
import 'package:qr_ashram_mobile/services/class_movement_api.dart';

import 'test_config.dart';

Future<void> _pumpFor(WidgetTester tester, Duration duration) async {
  final end = DateTime.now().add(duration);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 200));
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('Fee lifecycle API uses API domain', (tester) async {
    final originalOnError = FlutterError.onError;
    addTearDown(() {
      FlutterError.onError = originalOnError;
    });

    IntegrationTestConfig.requireAuthConfig();

    app.main();

    final appOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      final message = details.exceptionAsString();
      if (message.contains('Please set a valid API key') ||
          message.contains('firebase_messaging/unknown')) {
        debugPrint(
          '[FEE-LIFECYCLE] ignoring expected Firebase startup noise: $message',
        );
        return;
      }
      appOnError?.call(details);
    };

    await _pumpFor(tester, const Duration(seconds: 6));

    final supabase = Supabase.instance.client;
    await supabase.auth.signOut();

    final login = await supabase.auth.signInWithPassword(
      email: IntegrationTestConfig.integrationTestEmail,
      password: IntegrationTestConfig.integrationTestPassword,
    );

    final session = login.session ?? supabase.auth.currentSession;
    expect(session, isNotNull, reason: 'Session should exist after login.');

    final api = ClassMovementApi(
      baseUrl: IntegrationTestConfig.apiBaseUrl,
      supabase: supabase,
    );

    final stamp = DateTime.now().millisecondsSinceEpoch;
    final created = await api.createFee(
      CreateFeeRequest(
        studentId: IntegrationTestConfig.feeTestStudentId,
        feeType: 'mobile-smoke-$stamp',
        amount: 321,
        dueDate: DateTime.now().add(const Duration(days: 7)),
        academicYear: IntegrationTestConfig.feeAcademicYear,
      ),
      idempotencyKey: 'mobile-fee-smoke-create-$stamp',
    );

    expect(created.ledgerId, isNotEmpty);
    expect(created.duplicate, isFalse);
    expect(
      created.status.toLowerCase(),
      anyOf([equals('pending'), equals('partial'), equals('paid')]),
    );

    final cancelled = await api.cancelFee(created.ledgerId);

    expect(cancelled.ledgerId, created.ledgerId);
    expect(cancelled.duplicate, isFalse);
    expect(cancelled.status.toLowerCase(), 'cancelled');
  });
}
