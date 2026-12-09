import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config/env.dart';
import '../main.dart' show mobileSessionController;
import 'mobile_admin_api.dart';

class AttendanceWriteRequest {
  const AttendanceWriteRequest({
    required this.classId,
    required this.sessionDate,
    required this.sessionType,
    required this.qrHash,
    required this.statusCode,
    required this.recordedAt,
    required this.idempotencyKey,
  });

  final String classId;
  final String sessionDate;
  final String sessionType;
  final String qrHash;
  final String statusCode;
  final DateTime recordedAt;
  final String idempotencyKey;

  Map<String, dynamic> toPayload() {
    return {
      'class_id': classId,
      'session_date': sessionDate,
      'session_type': sessionType,
      'qr_hash': qrHash,
      'status_code': statusCode,
      'recorded_at': recordedAt.toUtc().toIso8601String(),
    };
  }

  String get payloadHash {
    final payload = jsonEncode(toPayload());
    return base64Url.encode(utf8.encode(payload));
  }
}

class AttendanceWriteResult {
  const AttendanceWriteResult({
    required this.success,
    this.error,
    this.code,
    this.sessionId,
    this.recordId,
    this.studentId,
    this.studentName,
    this.duplicate = false,
    this.alreadyMarked = false,
  });

  final bool success;
  final String? error;
  final String? code;
  final String? sessionId;
  final String? recordId;
  final String? studentId;
  final String? studentName;
  final bool duplicate;
  final bool alreadyMarked;

  factory AttendanceWriteResult.fromJson(Map<String, dynamic> json) {
    return AttendanceWriteResult(
      success: json['success'] == true,
      error: json['error'] as String?,
      code: json['code'] as String?,
      sessionId: json['session_id'] as String?,
      recordId: json['record_id'] as String?,
      studentId: json['student_id'] as String?,
      studentName: json['student_name'] as String?,
      duplicate: json['duplicate'] == true,
      alreadyMarked: json['already_marked'] == true,
    );
  }
}

class AttendanceIdempotency {
  AttendanceIdempotency._();

  static final Random _random = Random.secure();

  static String generateKey({String prefix = 'attendance'}) {
    final micros = DateTime.now().microsecondsSinceEpoch;
    final randomPart = _random
        .nextInt(1 << 32)
        .toRadixString(16)
        .padLeft(8, '0');
    return '$prefix-$micros-$randomPart';
  }
}

class AttendanceScanThrottle {
  AttendanceScanThrottle({
    this.window = const Duration(seconds: 2),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final Duration window;
  final DateTime Function() _now;
  final Map<String, DateTime> _recentScans = <String, DateTime>{};

  bool shouldProcess(String qrHash) {
    final current = _now();
    _recentScans.removeWhere(
      (_, timestamp) => current.difference(timestamp) >= window,
    );

    final previous = _recentScans[qrHash];
    if (previous != null && current.difference(previous) < window) {
      return false;
    }

    _recentScans[qrHash] = current;
    return true;
  }
}

class AttendanceWriteService {
  const AttendanceWriteService({MobileAdminApi? api}) : _api = api;

  final MobileAdminApi? _api;

  Future<AttendanceWriteResult> submitByQr(
    AttendanceWriteRequest request,
  ) async {
    final snapshot = mobileSessionController.snapshot;
    if (!snapshot.isTrusted) {
      return const AttendanceWriteResult(
        success: false,
        error: 'You must be signed in with a valid tenant session.',
        code: 'auth_required',
      );
    }

    try {
      final api =
          _api ??
          MobileAdminApi(baseUrl: kIsWeb ? Uri.base.origin : Env.webBaseUrl);
      final response = await api.submitAttendanceByQr(
        AttendanceQrRequest(
          classId: request.classId,
          sessionDate: request.sessionDate,
          sessionType: request.sessionType,
          qrHash: request.qrHash,
          statusCode: request.statusCode,
          recordedAt: request.recordedAt,
          idempotencyKey: request.idempotencyKey,
          payloadHash: request.payloadHash,
        ),
      );

      return AttendanceWriteResult.fromJson(response);
    } on AuthException {
      return const AttendanceWriteResult(
        success: false,
        error: 'Your session has expired. Please sign in again.',
        code: 'auth_required',
      );
    } on MobileAdminApiException catch (e) {
      return AttendanceWriteResult(
        success: false,
        error: e.message,
        code: e.code ?? 'submit_failed',
      );
    } catch (_) {
      return const AttendanceWriteResult(
        success: false,
        error: 'Network error. Check your connection and retry.',
        code: 'network_error',
      );
    }
  }
}
