import 'package:sqflite/sqflite.dart';
import 'package:path/path.dart' as p;
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';

import 'attendance_write_service.dart';
import 'offline_queue_cipher.dart';

const Duration _queueBaseRetryDelay = Duration(seconds: 3);
const Duration _queueMaxRetryDelay = Duration(minutes: 5);
const int _queueMaxJitterMs = 1500;

/// Local SQLite database for offline attendance scans.
/// Scans are stored locally when there is no internet,
/// then synced to Supabase when connectivity is restored.
class OfflineAttendanceDb {
  OfflineAttendanceDb._();
  static final instance = OfflineAttendanceDb._();

  static const String _queueStatusPending = 'pending';
  static const String _queueStatusRetrying = 'retrying';
  static const String _queueStatusFailed = 'failed';

  static const int _maxRetryAttempts = 5;

  final OfflineQueueCipher _cipher = OfflineQueueCipher();
  Database? _db;

  Future<Database> get database async {
    if (_db != null) return _db!;
    final dbPath = await getDatabasesPath();
    _db = await openDatabase(
      p.join(dbPath, 'attendance_offline.db'),
      version: 2,
      onCreate: (db, version) async {
        await _createPendingScanTable(db);
        await _createAttendanceQueueTable(db);
      },
      onUpgrade: (db, oldVersion, newVersion) async {
        if (oldVersion < 2) {
          await _createAttendanceQueueTable(db);
        }
      },
    );
    return _db!;
  }

  Future<void> _createPendingScanTable(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS pending_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        qr_code TEXT NOT NULL,
        student_name TEXT NOT NULL,
        scanned_at TEXT NOT NULL,
        synced INTEGER DEFAULT 0
      )
    ''');
  }

  Future<void> _createAttendanceQueueTable(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS attendance_retry_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT NOT NULL UNIQUE,
        class_id TEXT NOT NULL,
        session_date TEXT NOT NULL,
        session_type TEXT NOT NULL,
        qr_hash TEXT NOT NULL,
        status_code TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        queue_status TEXT NOT NULL DEFAULT 'pending',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT,
        last_attempt_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    ''');

    await db.execute('''
      CREATE INDEX IF NOT EXISTS idx_attendance_retry_queue_status_retry
      ON attendance_retry_queue(queue_status, next_retry_at)
    ''');
  }

  /// Save a scan locally.
  Future<int> saveScan({
    required String qrCode,
    required String studentName,
    required DateTime scannedAt,
  }) async {
    final db = await database;
    return db.insert('pending_scans', {
      'qr_code': qrCode,
      'student_name': studentName,
      'scanned_at': scannedAt.toIso8601String(),
      'synced': 0,
    });
  }

  /// Get all un-synced scans.
  Future<List<Map<String, dynamic>>> getPendingScans() async {
    final db = await database;
    return db.query('pending_scans', where: 'synced = 0', orderBy: 'scanned_at ASC');
  }

  /// Mark scans as synced.
  Future<void> markSynced(List<int> ids) async {
    if (ids.isEmpty) return;
    final db = await database;
    final placeholders = ids.map((_) => '?').join(',');
    await db.rawUpdate(
      'UPDATE pending_scans SET synced = 1 WHERE id IN ($placeholders)',
      ids,
    );
  }

  /// Count of pending (un-synced) scans.
  Future<int> pendingCount() async {
    final db = await database;
    final result = await db.rawQuery('SELECT COUNT(*) as cnt FROM pending_scans WHERE synced = 0');
    return Sqflite.firstIntValue(result) ?? 0;
  }

  /// Check connectivity and return true if online.
  Future<bool> isOnline() async {
    final result = await Connectivity().checkConnectivity();
    return !result.contains(ConnectivityResult.none);
  }

  Future<void> enqueueAttendanceForRetry(
    AttendanceWriteRequest request, {
    String? lastError,
  }) async {
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    final sealedClassId = await _cipher.seal(request.classId);
    final sealedQrHash = await _cipher.seal(request.qrHash);

    await db.insert(
      'attendance_retry_queue',
      {
        'idempotency_key': request.idempotencyKey,
        'class_id': sealedClassId,
        'session_date': request.sessionDate,
        'session_type': request.sessionType,
        'qr_hash': sealedQrHash,
        'status_code': request.statusCode,
        'recorded_at': request.recordedAt.toUtc().toIso8601String(),
        'payload_hash': request.payloadHash,
        'queue_status': _queueStatusPending,
        'attempt_count': 0,
        'next_retry_at': now,
        'last_error': lastError,
        'created_at': now,
        'updated_at': now,
      },
      conflictAlgorithm: ConflictAlgorithm.ignore,
    );
  }

  Future<AttendanceQueueStatusCounts> getQueueStatusCounts() async {
    final db = await database;
    final rows = await db.rawQuery('''
      SELECT queue_status, COUNT(*) as count
      FROM attendance_retry_queue
      GROUP BY queue_status
    ''');

    var pending = 0;
    var retrying = 0;
    var failed = 0;

    for (final row in rows) {
      final status = row['queue_status'] as String?;
      final count = (row['count'] as int?) ?? 0;
      switch (status) {
        case _queueStatusPending:
          pending = count;
        case _queueStatusRetrying:
          retrying = count;
        case _queueStatusFailed:
          failed = count;
      }
    }

    return AttendanceQueueStatusCounts(
      pending: pending,
      retrying: retrying,
      failed: failed,
    );
  }

  Future<AttendanceQueueSyncSummary> syncQueuedAttendance({
    AttendanceWriteService writeService = const AttendanceWriteService(),
    int batchSize = 20,
    DateTime? now,
  }) async {
    if (!await isOnline()) {
      return const AttendanceQueueSyncSummary(skippedOffline: true);
    }

    final db = await database;
    final reference = (now ?? DateTime.now()).toUtc();
    final dueRows = await db.query(
      'attendance_retry_queue',
      where: '''
        queue_status IN (?, ?)
        AND (next_retry_at IS NULL OR next_retry_at <= ?)
      ''',
      whereArgs: [
        _queueStatusPending,
        _queueStatusRetrying,
        reference.toIso8601String(),
      ],
      orderBy: 'created_at ASC',
      limit: batchSize,
    );

    if (dueRows.isEmpty) {
      return const AttendanceQueueSyncSummary();
    }

    var succeeded = 0;
    var retrying = 0;
    var failed = 0;

    for (final row in dueRows) {
      final queueId = row['id'] as int;
      final request = await _requestFromRow(row);
      final attempts = row['attempt_count'] as int? ?? 0;
      final startedAt = DateTime.now().toUtc();

      await db.update(
        'attendance_retry_queue',
        {
          'queue_status': _queueStatusRetrying,
          'last_attempt_at': startedAt.toIso8601String(),
          'updated_at': startedAt.toIso8601String(),
        },
        where: 'id = ?',
        whereArgs: [queueId],
      );

      final result = await writeService.submitByQr(request);
      if (result.success) {
        await db.delete(
          'attendance_retry_queue',
          where: 'id = ?',
          whereArgs: [queueId],
        );
        succeeded += 1;
        continue;
      }

      final nextAttempt = attempts + 1;
      final retryable = isRetryableAttendanceFailure(result.code);
      final reachedLimit = nextAttempt >= _maxRetryAttempts;

      if (retryable && !reachedLimit) {
        final nextRetryAt = computeNextRetryAt(
          attemptNumber: nextAttempt,
          idempotencyKey: request.idempotencyKey,
          from: startedAt,
        );
        await db.update(
          'attendance_retry_queue',
          {
            'queue_status': _queueStatusRetrying,
            'attempt_count': nextAttempt,
            'next_retry_at': nextRetryAt.toIso8601String(),
            'last_error': result.error ?? result.code,
            'updated_at': DateTime.now().toUtc().toIso8601String(),
          },
          where: 'id = ?',
          whereArgs: [queueId],
        );
        retrying += 1;
      } else {
        await db.update(
          'attendance_retry_queue',
          {
            'queue_status': _queueStatusFailed,
            'attempt_count': nextAttempt,
            'next_retry_at': null,
            'last_error': result.error ?? result.code,
            'updated_at': DateTime.now().toUtc().toIso8601String(),
          },
          where: 'id = ?',
          whereArgs: [queueId],
        );
        failed += 1;
      }
    }

    return AttendanceQueueSyncSummary(
      processed: dueRows.length,
      succeeded: succeeded,
      retrying: retrying,
      failed: failed,
      skippedOffline: false,
    );
  }

  Future<int> retryFailedNow() async {
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    return db.update(
      'attendance_retry_queue',
      {
        'queue_status': _queueStatusRetrying,
        'next_retry_at': now,
        'updated_at': now,
      },
      where: 'queue_status = ?',
      whereArgs: [_queueStatusFailed],
    );
  }

  Future<int> discardFailedItems() async {
    final db = await database;
    return db.delete(
      'attendance_retry_queue',
      where: 'queue_status = ?',
      whereArgs: [_queueStatusFailed],
    );
  }

  Future<AttendanceWriteRequest> _requestFromRow(Map<String, Object?> row) async {
    final classId = await _cipher.unseal(row['class_id'] as String);
    final qrHash = await _cipher.unseal(row['qr_hash'] as String);
    return AttendanceWriteRequest(
      classId: classId,
      sessionDate: row['session_date'] as String,
      sessionType: row['session_type'] as String,
      qrHash: qrHash,
      statusCode: row['status_code'] as String,
      recordedAt: DateTime.parse(row['recorded_at'] as String),
      idempotencyKey: row['idempotency_key'] as String,
    );
  }

  /// Sync all pending scans to Supabase.
  /// Returns the number of records synced.
  Future<int> syncToSupabase() async {
    final summary = await syncQueuedAttendance();
    if (summary.failed > 0) {
      debugPrint('Attendance queue sync has ${summary.failed} failed items');
    }
    return summary.succeeded;
  }
}

bool isBlockedAfterMaxAttempts(int attemptCount) {
  return attemptCount >= OfflineAttendanceDb._maxRetryAttempts;
}

bool isRetryableAttendanceFailure(String? code) {
  switch (code) {
    case 'network_error':
    case 'submit_failed':
    case 'request_in_progress':
    case 'server_error':
    case 'auth_required':
      return true;
    default:
      return false;
  }
}

DateTime computeNextRetryAt({
  required int attemptNumber,
  required String idempotencyKey,
  DateTime? from,
}) {
  final normalizedAttempt = attemptNumber < 1 ? 1 : attemptNumber;
  final multiplier = 1 << (normalizedAttempt - 1);
  final rawDelay = _queueBaseRetryDelay * multiplier;
  final cappedDelay = rawDelay > _queueMaxRetryDelay ? _queueMaxRetryDelay : rawDelay;
  final jitterMs = _stableJitterMs(idempotencyKey, normalizedAttempt);
  final reference = (from ?? DateTime.now()).toUtc();
  return reference.add(cappedDelay).add(Duration(milliseconds: jitterMs));
}

int _stableJitterMs(String key, int attemptNumber) {
  final seed = Object.hash(key, attemptNumber);
  final positive = seed < 0 ? -seed : seed;
  return positive % (_queueMaxJitterMs + 1);
}

class AttendanceQueueStatusCounts {
  const AttendanceQueueStatusCounts({
    required this.pending,
    required this.retrying,
    required this.failed,
  });

  final int pending;
  final int retrying;
  final int failed;

  int get total => pending + retrying + failed;
}

class AttendanceQueueSyncSummary {
  const AttendanceQueueSyncSummary({
    this.processed = 0,
    this.succeeded = 0,
    this.retrying = 0,
    this.failed = 0,
    this.skippedOffline = false,
  });

  final int processed;
  final int succeeded;
  final int retrying;
  final int failed;
  final bool skippedOffline;
}
