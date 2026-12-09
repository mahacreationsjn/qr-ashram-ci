import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/services/offline_attendance_db.dart';
import 'package:qr_ashram_mobile/services/offline_queue_cipher.dart';

void main() {
  test('retryable attendance failures include network and submit errors', () {
    expect(isRetryableAttendanceFailure('network_error'), isTrue);
    expect(isRetryableAttendanceFailure('submit_failed'), isTrue);
    expect(isRetryableAttendanceFailure('server_error'), isTrue);
    expect(isRetryableAttendanceFailure('student_not_found'), isFalse);
    expect(isRetryableAttendanceFailure('session_finalized'), isFalse);
  });

  test('next retry time grows with exponential backoff', () {
    final start = DateTime.utc(2026, 3, 28, 9, 0, 0);
    final first = computeNextRetryAt(
      attemptNumber: 1,
      idempotencyKey: 'attendance-abc',
      from: start,
    );
    final second = computeNextRetryAt(
      attemptNumber: 2,
      idempotencyKey: 'attendance-abc',
      from: start,
    );

    expect(second.isAfter(first), isTrue);
  });

  test('next retry time is deterministic for same key and attempt', () {
    final start = DateTime.utc(2026, 3, 28, 9, 0, 0);
    final a = computeNextRetryAt(
      attemptNumber: 3,
      idempotencyKey: 'attendance-fixed',
      from: start,
    );
    final b = computeNextRetryAt(
      attemptNumber: 3,
      idempotencyKey: 'attendance-fixed',
      from: start,
    );

    expect(a, b);
  });

  test('queue counts total sums all states', () {
    const counts = AttendanceQueueStatusCounts(
      pending: 2,
      retrying: 1,
      failed: 3,
    );

    expect(counts.total, 6);
  });

  test('isBlockedAfterMaxAttempts flags 5 or more attempts', () {
    expect(isBlockedAfterMaxAttempts(4), isFalse);
    expect(isBlockedAfterMaxAttempts(5), isTrue);
  });

  test('OfflineQueueCipher seals and unseals sensitive fields', () async {
    final cipher = OfflineQueueCipher(
      staticKeyBytes: List<int>.generate(32, (i) => i + 1),
    );
    const original = 'qr_student_hash_001';
    final sealed = await cipher.seal(original);
    expect(sealed, startsWith('enc1:'));
    expect(sealed, isNot(contains(original)));
    expect(await cipher.unseal(sealed), original);
    expect(await cipher.unseal('legacy_plain_value'), 'legacy_plain_value');
  });
}
