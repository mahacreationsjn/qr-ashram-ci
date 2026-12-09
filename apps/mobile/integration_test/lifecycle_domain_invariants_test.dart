import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:qr_ashram_mobile/main.dart' as app;

const _testEmail = 'test@quantum-rishi.com';
const _testPassword = 'ReviewTest2026!';

class _LifecycleSnapshot {
  _LifecycleSnapshot({
    required this.status,
    required this.reason,
    required this.date,
  });

  final String status;
  final String? reason;
  final String? date;
}

class _LifecycleStudent {
  _LifecycleStudent({required this.id, required this.fullName});

  final String id;
  final String fullName;
}

Future<void> _pumpFor(WidgetTester tester, Duration duration) async {
  final end = DateTime.now().add(duration);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 200));
  }
}

Future<void> _signInWithTestAccount(SupabaseClient supabase) async {
  await supabase.auth.signOut();
  final response = await supabase.auth.signInWithPassword(
    email: _testEmail,
    password: _testPassword,
  );

  final session = response.session ?? supabase.auth.currentSession;
  expect(session, isNotNull, reason: 'Session must exist after sign in.');
}

Future<_LifecycleSnapshot> _fetchLifecycleSnapshot(
  SupabaseClient supabase,
  String studentId,
) async {
  final row = await supabase
      .from('student_extensions')
      .select(
        'enrollment_status, enrollment_status_reason, enrollment_status_date',
      )
      .eq('profile_id', studentId)
      .maybeSingle();

  expect(row, isNotNull, reason: 'Student extension row must exist.');
  final data = Map<String, dynamic>.from(row as Map);

  return _LifecycleSnapshot(
    status: (data['enrollment_status'] as String? ?? '').trim().toUpperCase(),
    reason: (data['enrollment_status_reason'] as String?)?.trim(),
    date: (data['enrollment_status_date'] as String?)?.trim(),
  );
}

Future<int> _countActiveClassAssignments(
  SupabaseClient supabase,
  String studentId,
) async {
  final rows = await supabase
      .from('class_students')
      .select('id')
      .eq('student_profile_id', studentId)
      .isFilter('deleted_at', null);
  return (rows as List).length;
}

Future<int> _countDeletedClassAssignments(
  SupabaseClient supabase,
  String studentId,
) async {
  final rows = await supabase
      .from('class_students')
      .select('id')
      .eq('student_profile_id', studentId)
      .filter('deleted_at', 'not.is', 'null');
  return (rows as List).length;
}

Future<_LifecycleStudent> _pickLifecycleTestStudent(
  SupabaseClient supabase,
) async {
  final rows = await supabase
      .from('profiles')
      .select('id, full_name')
      .eq('role', 'student')
      .isFilter('deleted_at', null)
      .limit(300);

  final candidates = (rows as List)
      .map((row) => Map<String, dynamic>.from(row as Map))
      .map(
        (row) => _LifecycleStudent(
          id: row['id'] as String,
          fullName: (row['full_name'] as String? ?? '').trim(),
        ),
      )
      .where(
        (student) => student.fullName.toLowerCase().contains('test') ||
            student.fullName.toLowerCase().contains('integration') ||
            student.fullName.toLowerCase().contains('movement'),
      )
      .toList(growable: false);

  for (final candidate in candidates) {
    final snapshot = await _fetchLifecycleSnapshot(supabase, candidate.id);
    final activeClassCount = await _countActiveClassAssignments(
      supabase,
      candidate.id,
    );

    if (snapshot.status == 'ACTIVE' && activeClassCount == 1) {
      return candidate;
    }
  }

  throw StateError(
    'No ACTIVE test student with exactly one active class assignment was found.',
  );
}

String _toIsoDate(DateTime date) {
  final y = date.year.toString().padLeft(4, '0');
  final m = date.month.toString().padLeft(2, '0');
  final d = date.day.toString().padLeft(2, '0');
  return '$y-$m-$d';
}

Future<Map<String, dynamic>> _callLifecycleRpc({
  required SupabaseClient supabase,
  required String studentId,
  required String targetStatus,
  required String reason,
  required String effectiveDate,
  required String idempotencyKey,
}) async {
  final data = await supabase.rpc(
    'change_student_lifecycle_atomic',
    params: {
      'p_student_id': studentId,
      'p_target_status': targetStatus,
      'p_reason': reason,
      'p_effective_date': effectiveDate,
      'p_idempotency_key': idempotencyKey,
    },
  );

  expect(data, isNotNull, reason: 'Lifecycle RPC response must not be null.');
  final result = Map<String, dynamic>.from(data as Map);
  expect(result['success'], isTrue, reason: 'Lifecycle RPC must return success=true.');
  return result;
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('Lifecycle domain invariants on real device', (tester) async {
    app.main();
    await _pumpFor(tester, const Duration(seconds: 8));

    final supabase = Supabase.instance.client;
    await _signInWithTestAccount(supabase);

    final student = await _pickLifecycleTestStudent(supabase);
    debugPrint('[LIFECYCLE] using student ${student.id} (${student.fullName})');

    final now = DateTime.now();
    final effectiveDate = _toIsoDate(now);
    final stamp = DateTime.now().millisecondsSinceEpoch;

    final baseline = await _fetchLifecycleSnapshot(supabase, student.id);
    final baselineActiveClasses = await _countActiveClassAssignments(
      supabase,
      student.id,
    );

    expect(baseline.status, 'ACTIVE', reason: 'Baseline status must be ACTIVE.');
    expect(
      baselineActiveClasses,
      1,
      reason: 'Baseline must have exactly one active class assignment.',
    );

    // TEST 1: ACTIVE -> SUSPENDED
    final suspendReason = 'LIFECYCLE_TEST_SUSPENDED_$stamp';
    final suspendResult = await _callLifecycleRpc(
      supabase: supabase,
      studentId: student.id,
      targetStatus: 'SUSPENDED',
      reason: suspendReason,
      effectiveDate: effectiveDate,
      idempotencyKey: 'lifecycle-suspend-${student.id}-$stamp',
    );

    expect((suspendResult['current_status'] as String?)?.toUpperCase(), 'SUSPENDED');
    expect(suspendResult['duplicate'], isNot(true));

    final afterSuspend = await _fetchLifecycleSnapshot(supabase, student.id);
    final classesAfterSuspend = await _countActiveClassAssignments(
      supabase,
      student.id,
    );

    expect(afterSuspend.status, 'SUSPENDED');
    expect(afterSuspend.reason, suspendReason);
    expect(classesAfterSuspend, 1, reason: 'Class must remain assigned while suspended.');
    debugPrint('[LIFECYCLE] ACTIVE -> SUSPENDED success');

    // TEST 2: SUSPENDED -> ACTIVE
    final restoreReason = 'LIFECYCLE_TEST_RESTORED_$stamp';
    final restoreResult = await _callLifecycleRpc(
      supabase: supabase,
      studentId: student.id,
      targetStatus: 'ACTIVE',
      reason: restoreReason,
      effectiveDate: effectiveDate,
      idempotencyKey: 'lifecycle-restore-${student.id}-$stamp',
    );

    expect((restoreResult['current_status'] as String?)?.toUpperCase(), 'ACTIVE');
    expect(restoreResult['duplicate'], isNot(true));

    final afterRestore = await _fetchLifecycleSnapshot(supabase, student.id);
    final classesAfterRestore = await _countActiveClassAssignments(
      supabase,
      student.id,
    );

    expect(afterRestore.status, 'ACTIVE');
    expect(classesAfterRestore, 1, reason: 'Restore must not duplicate class assignment.');
    debugPrint('[LIFECYCLE] restored ACTIVE');

    // TEST 3: ACTIVE -> LEFT
    final leftReason = 'LIFECYCLE_TEST_LEFT_$stamp';
    final leftKey = 'lifecycle-left-${student.id}-$stamp';

    final leftResult = await _callLifecycleRpc(
      supabase: supabase,
      studentId: student.id,
      targetStatus: 'LEFT',
      reason: leftReason,
      effectiveDate: effectiveDate,
      idempotencyKey: leftKey,
    );

    expect((leftResult['current_status'] as String?)?.toUpperCase(), 'LEFT');
    expect(leftResult['duplicate'], isNot(true));
    debugPrint('[LIFECYCLE] ACTIVE -> LEFT success');

    // Edge case: duplicate retry with same idempotency key and payload
    final duplicateResult = await _callLifecycleRpc(
      supabase: supabase,
      studentId: student.id,
      targetStatus: 'LEFT',
      reason: leftReason,
      effectiveDate: effectiveDate,
      idempotencyKey: leftKey,
    );
    expect(
      duplicateResult['duplicate'],
      isTrue,
      reason: 'Duplicate retry must return duplicate=true.',
    );
    debugPrint('[LIFECYCLE] duplicate retry duplicate=true');

    final afterLeft = await _fetchLifecycleSnapshot(supabase, student.id);
    final activeClassesAfterLeft = await _countActiveClassAssignments(
      supabase,
      student.id,
    );
    final deletedClassesAfterLeft = await _countDeletedClassAssignments(
      supabase,
      student.id,
    );

    expect(afterLeft.status, 'LEFT');
    expect(afterLeft.reason, leftReason);
    expect(activeClassesAfterLeft, 0, reason: 'No active class should remain after LEFT transition.');
    expect(
      deletedClassesAfterLeft,
      greaterThan(0),
      reason: 'At least one class assignment must be soft-deleted after LEFT transition.',
    );
    debugPrint('[LIFECYCLE] DB invariants validated');
  });
}
