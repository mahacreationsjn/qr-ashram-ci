import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/services/attendance_write_service.dart';

void main() {
  test('attendance payload hash is stable for the same request payload', () {
    final request = AttendanceWriteRequest(
      classId: 'class-1',
      sessionDate: '2026-03-28',
      sessionType: 'regular',
      qrHash: 'QR-STD-ABCD',
      statusCode: 'P',
      recordedAt: DateTime.utc(2026, 3, 28, 9, 0, 0),
      idempotencyKey: 'attendance-fixed-key',
    );

    expect(request.payloadHash, request.payloadHash);
  });

  test('attendance payload hash changes when payload changes', () {
    final baseTime = DateTime.utc(2026, 3, 28, 9, 0, 0);
    final requestA = AttendanceWriteRequest(
      classId: 'class-1',
      sessionDate: '2026-03-28',
      sessionType: 'regular',
      qrHash: 'QR-STD-ABCD',
      statusCode: 'P',
      recordedAt: baseTime,
      idempotencyKey: 'attendance-fixed-key',
    );
    final requestB = AttendanceWriteRequest(
      classId: 'class-1',
      sessionDate: '2026-03-28',
      sessionType: 'regular',
      qrHash: 'QR-STD-WXYZ',
      statusCode: 'P',
      recordedAt: baseTime,
      idempotencyKey: 'attendance-fixed-key',
    );

    expect(requestA.payloadHash, isNot(requestB.payloadHash));
  });

  test('generated attendance idempotency keys are unique', () {
    final keyA = AttendanceIdempotency.generateKey();
    final keyB = AttendanceIdempotency.generateKey();

    expect(keyA, isNot(keyB));
    expect(keyA, startsWith('attendance-'));
    expect(keyB, startsWith('attendance-'));
  });

  test('scan throttle blocks repeated scans inside the throttle window', () {
    var now = DateTime.utc(2026, 3, 28, 9, 0, 0);
    final throttle = AttendanceScanThrottle(now: () => now);

    expect(throttle.shouldProcess('QR-1'), isTrue);
    expect(throttle.shouldProcess('QR-1'), isFalse);

    now = now.add(const Duration(seconds: 3));
    expect(throttle.shouldProcess('QR-1'), isTrue);
  });

  test('scan throttle allows different qr codes inside the same window', () {
    final throttle = AttendanceScanThrottle(
      now: () => DateTime.utc(2026, 3, 28, 9, 0, 0),
    );

    expect(throttle.shouldProcess('QR-1'), isTrue);
    expect(throttle.shouldProcess('QR-2'), isTrue);
  });

  test('attendance write result maps duplicate and already marked flags', () {
    final result = AttendanceWriteResult.fromJson({
      'success': true,
      'student_name': 'Aarav Sharma',
      'duplicate': true,
      'already_marked': true,
    });

    expect(result.success, isTrue);
    expect(result.studentName, 'Aarav Sharma');
    expect(result.duplicate, isTrue);
    expect(result.alreadyMarked, isTrue);
  });
}
