import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/config/mobile_access.dart';
import 'package:qr_ashram_mobile/services/mobile_session.dart';

void main() {
  test('parseMobileAuthClaims returns trusted claims when tenant and role exist', () {
    final claims = parseMobileAuthClaims({
      'tenant_id': 'school-123',
      'role': 'teacher',
    });

    expect(claims.tenantId, 'school-123');
    expect(claims.role, MobileUserRole.teacher);
    expect(claims.hasValidClaims, isTrue);
  });

  test('parseMobileAuthClaims fails when tenant claim is missing', () {
    final claims = parseMobileAuthClaims({'role': 'school_admin'});

    expect(claims.role, MobileUserRole.schoolAdmin);
    expect(claims.tenantId, isNull);
    expect(claims.hasValidClaims, isFalse);
  });

  test('parseMobileAuthClaims treats unknown roles as invalid', () {
    final claims = parseMobileAuthClaims({
      'tenant_id': 'school-123',
      'role': 'guest',
    });

    expect(claims.role, MobileUserRole.unknown);
    expect(claims.hasValidClaims, isFalse);
  });

  test('expiryNeedsRefresh returns true when expiry falls inside refresh window', () {
    final now = DateTime.utc(2026, 3, 28, 10, 0, 0);
    final expiresAt = now.add(const Duration(minutes: 4)).millisecondsSinceEpoch ~/ 1000;

    expect(expiryNeedsRefresh(expiresAt, now: now), isTrue);
  });

  test('expiryNeedsRefresh returns false when expiry is outside refresh window', () {
    final now = DateTime.utc(2026, 3, 28, 10, 0, 0);
    final expiresAt = now.add(const Duration(minutes: 20)).millisecondsSinceEpoch ~/ 1000;

    expect(expiryNeedsRefresh(expiresAt, now: now), isFalse);
  });

  test('SingleFlightRunner reuses the same in-flight future', () async {
    final runner = SingleFlightRunner<int>();
    var calls = 0;

    Future<int> action() async {
      calls += 1;
      await Future<void>.delayed(const Duration(milliseconds: 10));
      return 42;
    }

    final results = await Future.wait([runner.run(action), runner.run(action)]);

    expect(results, [42, 42]);
    expect(calls, 1);
  });
}
