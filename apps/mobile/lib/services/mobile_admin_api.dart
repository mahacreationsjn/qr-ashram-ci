import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:supabase_flutter/supabase_flutter.dart';

import 'file_logger.dart';

class MobileAdminApiException implements Exception {
  MobileAdminApiException({
    required this.message,
    required this.statusCode,
    this.code,
  });

  final String message;
  final int statusCode;
  final String? code;

  @override
  String toString() => 'MobileAdminApiException($statusCode, $code): $message';
}

class AttendanceQrRequest {
  const AttendanceQrRequest({
    required this.classId,
    required this.sessionDate,
    required this.sessionType,
    required this.qrHash,
    required this.statusCode,
    required this.recordedAt,
    required this.idempotencyKey,
    required this.payloadHash,
  });

  final String classId;
  final String sessionDate;
  final String sessionType;
  final String qrHash;
  final String statusCode;
  final DateTime recordedAt;
  final String idempotencyKey;
  final String payloadHash;

  Map<String, dynamic> toJson() {
    return {
      'classId': classId,
      'sessionDate': sessionDate,
      'sessionType': sessionType,
      'qrHash': qrHash,
      'statusCode': statusCode,
      'recordedAt': recordedAt.toUtc().toIso8601String(),
      'idempotencyKey': idempotencyKey,
      'payloadHash': payloadHash,
    };
  }
}

class CommunicationRequest {
  const CommunicationRequest({
    required this.title,
    required this.body,
    required this.targetType,
    required this.channel,
    this.targetValue,
  });

  final String title;
  final String body;
  final String targetType;
  final String channel;
  final String? targetValue;

  Map<String, dynamic> toJson() {
    return {
      'title': title,
      'body': body,
      'targetType': targetType,
      'channel': channel,
      if (targetValue != null && targetValue!.trim().isNotEmpty)
        'targetValue': targetValue,
    };
  }
}

class CommunicationResult {
  const CommunicationResult({required this.communicationId});

  final String communicationId;

  factory CommunicationResult.fromJson(Map<String, dynamic> json) {
    return CommunicationResult(
      communicationId: (json['communicationId'] ?? '') as String,
    );
  }
}

class PushTokenRegistrationRequest {
  const PushTokenRegistrationRequest({
    required this.token,
    required this.deviceId,
    required this.platform,
    required this.permissionState,
    this.appVersion,
  });

  final String token;
  final String deviceId;
  final String platform;
  final String permissionState;
  final String? appVersion;

  Map<String, dynamic> toJson() {
    return {
      'token': token,
      'deviceId': deviceId,
      'platform': platform,
      'permissionState': permissionState,
      if (appVersion != null && appVersion!.trim().isNotEmpty)
        'appVersion': appVersion,
    };
  }
}

class PushTokenRegistrationResult {
  const PushTokenRegistrationResult({
    required this.tokenId,
    required this.deviceId,
    required this.platform,
    required this.permissionState,
  });

  final String tokenId;
  final String deviceId;
  final String platform;
  final String permissionState;

  factory PushTokenRegistrationResult.fromJson(Map<String, dynamic> json) {
    return PushTokenRegistrationResult(
      tokenId: (json['tokenId'] ?? '') as String,
      deviceId: (json['deviceId'] ?? '') as String,
      platform: (json['platform'] ?? 'unknown') as String,
      permissionState: (json['permissionState'] ?? 'not_determined') as String,
    );
  }
}

class NotificationInboxItem {
  static const Object _readAtUnchanged = Object();

  const NotificationInboxItem({
    required this.notificationRecipientId,
    required this.eventType,
    required this.eventVersion,
    required this.payload,
    required this.createdAt,
    required this.readAt,
    this.routeTarget,
  });

  final String notificationRecipientId;
  final String eventType;
  final int eventVersion;
  final Map<String, dynamic> payload;
  final DateTime? createdAt;
  final DateTime? readAt;
  final String? routeTarget;

  NotificationInboxItem copyWith({Object? readAt = _readAtUnchanged}) {
    return NotificationInboxItem(
      notificationRecipientId: notificationRecipientId,
      eventType: eventType,
      eventVersion: eventVersion,
      payload: payload,
      createdAt: createdAt,
      readAt:
          identical(readAt, _readAtUnchanged)
              ? this.readAt
              : readAt as DateTime?,
      routeTarget: routeTarget,
    );
  }

  factory NotificationInboxItem.fromJson(Map<String, dynamic> json) {
    return NotificationInboxItem(
      notificationRecipientId:
          (json['notificationRecipientId'] ?? '') as String,
      eventType: (json['eventType'] ?? 'unknown') as String,
      eventVersion: ((json['eventVersion'] as num?) ?? 1).toInt(),
      payload: Map<String, dynamic>.from((json['payload'] ?? const {}) as Map),
      createdAt: _parseDateTime(json['createdAt']),
      readAt: _parseDateTime(json['readAt']),
      routeTarget: json['routeTarget'] as String?,
    );
  }
}

class NotificationReadAckRequest {
  const NotificationReadAckRequest({required this.notificationRecipientIds});

  final List<String> notificationRecipientIds;

  Map<String, dynamic> toJson() {
    return {'notification_recipient_ids': notificationRecipientIds};
  }
}

class NotificationPreferenceItem {
  const NotificationPreferenceItem({
    required this.eventType,
    required this.channel,
    required this.enabled,
  });

  final String eventType;
  final String channel;
  final bool enabled;

  NotificationPreferenceItem copyWith({bool? enabled}) {
    return NotificationPreferenceItem(
      eventType: eventType,
      channel: channel,
      enabled: enabled ?? this.enabled,
    );
  }

  Map<String, dynamic> toJson() {
    return {'eventType': eventType, 'channel': channel, 'enabled': enabled};
  }

  factory NotificationPreferenceItem.fromJson(Map<String, dynamic> json) {
    return NotificationPreferenceItem(
      eventType: (json['eventType'] ?? 'unknown') as String,
      channel: (json['channel'] ?? 'push') as String,
      enabled: (json['enabled'] as bool?) ?? true,
    );
  }
}

class NotificationPreferencesUpdateRequest {
  const NotificationPreferencesUpdateRequest({required this.preferences});

  final List<NotificationPreferenceItem> preferences;

  Map<String, dynamic> toJson() {
    return {'preferences': preferences.map((entry) => entry.toJson()).toList()};
  }
}

// ============================================================================
// REPORTS DTOs (Read-Model Only)
// ============================================================================

class FinancialSummary {
  const FinancialSummary({
    required this.totalFees,
    required this.totalBaseAmount,
    required this.totalCollected,
    required this.totalOutstanding,
    required this.totalFixedDiscounts,
    required this.totalPercentageDiscounts,
  });

  final int totalFees;
  final double totalBaseAmount;
  final double totalCollected;
  final double totalOutstanding;
  final double totalFixedDiscounts;
  final double totalPercentageDiscounts;

  factory FinancialSummary.fromJson(Map<String, dynamic> json) {
    return FinancialSummary(
      totalFees: (json['total_fees'] as num?)?.toInt() ?? 0,
      totalBaseAmount: (json['total_base_amount'] as num?)?.toDouble() ?? 0.0,
      totalCollected: (json['total_collected'] as num?)?.toDouble() ?? 0.0,
      totalOutstanding: (json['total_outstanding'] as num?)?.toDouble() ?? 0.0,
      totalFixedDiscounts:
          (json['total_fixed_discounts'] as num?)?.toDouble() ?? 0.0,
      totalPercentageDiscounts:
          (json['total_percentage_discounts'] as num?)?.toDouble() ?? 0.0,
    );
  }
}

class InstallmentStatus {
  const InstallmentStatus({
    required this.installmentId,
    required this.ledgerId,
    required this.studentId,
    required this.sequence,
    required this.dueDate,
    required this.amount,
    required this.paidAmount,
    required this.status,
    required this.outstandingAmount,
    required this.computedStatus,
  });

  final String installmentId;
  final String ledgerId;
  final String studentId;
  final int sequence;
  final DateTime dueDate;
  final double amount;
  final double paidAmount;
  final String status;
  final double outstandingAmount;
  final String computedStatus;

  factory InstallmentStatus.fromJson(Map<String, dynamic> json) {
    return InstallmentStatus(
      installmentId: (json['installment_id'] ?? '') as String,
      ledgerId: (json['ledger_id'] ?? '') as String,
      studentId: (json['student_id'] ?? '') as String,
      sequence: (json['sequence'] as num?)?.toInt() ?? 0,
      dueDate: _parseDateTime(json['due_date']) ?? DateTime.now(),
      amount: (json['amount'] as num?)?.toDouble() ?? 0.0,
      paidAmount: (json['paid_amount'] as num?)?.toDouble() ?? 0.0,
      status: (json['status'] ?? 'pending') as String,
      outstandingAmount:
          (json['outstanding_amount'] as num?)?.toDouble() ?? 0.0,
      computedStatus: (json['computed_status'] ?? 'pending') as String,
    );
  }
}

class StudentLedger {
  const StudentLedger({
    required this.studentId,
    required this.fullName,
    required this.firstName,
    required this.lastName,
    required this.feeCount,
    required this.totalFeeAmount,
    required this.totalPaidAmount,
    required this.totalOutstanding,
    required this.installmentCount,
    required this.paidInstallmentsAmount,
    required this.outstandingInstallmentsAmount,
    required this.totalPayments,
    required this.totalRefunds,
    required this.transactionCount,
    required this.allocationCount,
    this.lastFeeUpdate,
    this.lastTransactionDate,
  });

  final String studentId;
  final String fullName;
  final String firstName;
  final String lastName;
  final int feeCount;
  final double totalFeeAmount;
  final double totalPaidAmount;
  final double totalOutstanding;
  final int installmentCount;
  final double paidInstallmentsAmount;
  final double outstandingInstallmentsAmount;
  final double totalPayments;
  final double totalRefunds;
  final int transactionCount;
  final int allocationCount;
  final DateTime? lastFeeUpdate;
  final DateTime? lastTransactionDate;

  factory StudentLedger.fromJson(Map<String, dynamic> json) {
    return StudentLedger(
      studentId: (json['student_id'] ?? '') as String,
      fullName: (json['full_name'] ?? '') as String,
      firstName: (json['first_name'] ?? '') as String,
      lastName: (json['last_name'] ?? '') as String,
      feeCount: (json['fee_count'] as num?)?.toInt() ?? 0,
      totalFeeAmount: (json['total_fee_amount'] as num?)?.toDouble() ?? 0.0,
      totalPaidAmount: (json['total_paid_amount'] as num?)?.toDouble() ?? 0.0,
      totalOutstanding: (json['total_outstanding'] as num?)?.toDouble() ?? 0.0,
      installmentCount: (json['installment_count'] as num?)?.toInt() ?? 0,
      paidInstallmentsAmount:
          (json['paid_installments_amount'] as num?)?.toDouble() ?? 0.0,
      outstandingInstallmentsAmount:
          (json['outstanding_installments_amount'] as num?)?.toDouble() ?? 0.0,
      totalPayments: (json['total_payments'] as num?)?.toDouble() ?? 0.0,
      totalRefunds: (json['total_refunds'] as num?)?.toDouble() ?? 0.0,
      transactionCount: (json['transaction_count'] as num?)?.toInt() ?? 0,
      allocationCount: (json['allocation_count'] as num?)?.toInt() ?? 0,
      lastFeeUpdate: _parseDateTime(json['last_fee_update']),
      lastTransactionDate: _parseDateTime(json['last_transaction_date']),
    );
  }
}

class DailyCollection {
  const DailyCollection({
    required this.collectionDate,
    required this.paymentMethod,
    required this.transactionCount,
    required this.totalCollected,
    required this.totalRefunded,
    required this.netCollected,
  });

  final DateTime collectionDate;
  final String paymentMethod;
  final int transactionCount;
  final double totalCollected;
  final double totalRefunded;
  final double netCollected;

  factory DailyCollection.fromJson(Map<String, dynamic> json) {
    return DailyCollection(
      collectionDate: _parseDateTime(json['collection_date']) ?? DateTime.now(),
      paymentMethod: (json['payment_method'] ?? 'unknown') as String,
      transactionCount: (json['transaction_count'] as num?)?.toInt() ?? 0,
      totalCollected: (json['total_collected'] as num?)?.toDouble() ?? 0.0,
      totalRefunded: (json['total_refunded'] as num?)?.toDouble() ?? 0.0,
      netCollected: (json['net_collected'] as num?)?.toDouble() ?? 0.0,
    );
  }
}

DateTime? _parseDateTime(Object? value) {
  if (value is! String || value.trim().isEmpty) return null;
  return DateTime.tryParse(value)?.toLocal();
}

class StudentMutationRequest {
  const StudentMutationRequest({
    required this.fullName,
    required this.admissionNumber,
    required this.rollNumber,
    this.gender = 'OTHER',
    this.academicYear = '2025-26',
  });

  final String fullName;
  final String admissionNumber;
  final String rollNumber;
  final String gender;
  final String academicYear;

  Map<String, dynamic> toJson() {
    return {
      'fullName': fullName,
      'admissionNumber': admissionNumber,
      'rollNumber': rollNumber,
      'gender': gender,
      'academicYear': academicYear,
    };
  }
}

class StudentMutationResult {
  const StudentMutationResult({required this.studentId});

  final String studentId;

  factory StudentMutationResult.fromJson(Map<String, dynamic> json) {
    return StudentMutationResult(
      studentId: (json['studentId'] ?? '') as String,
    );
  }
}

class StaffMutationRequest {
  const StaffMutationRequest({
    required this.fullName,
    required this.staffRole,
    required this.designation,
    required this.department,
    required this.contactPhone,
    required this.contactEmail,
  });

  final String fullName;
  final String staffRole;
  final String designation;
  final String department;
  final String contactPhone;
  final String contactEmail;

  Map<String, dynamic> toJson() {
    return {
      'fullName': fullName,
      'staffRole': staffRole,
      'designation': designation,
      'department': department,
      'contactPhone': contactPhone,
      'contactEmail': contactEmail,
    };
  }
}

class StaffMutationResult {
  const StaffMutationResult({required this.staffId});

  final String staffId;

  factory StaffMutationResult.fromJson(Map<String, dynamic> json) {
    return StaffMutationResult(staffId: (json['staffId'] ?? '') as String);
  }
}

class MobileAdminApi {
  MobileAdminApi({
    required String baseUrl,
    SupabaseClient? supabase,
    String? tokenOverride,
  }) : _baseUri = Uri.parse(baseUrl.endsWith('/') ? baseUrl : '$baseUrl/'),
       _supabase = supabase,
       _tokenOverride = tokenOverride {
    if (_supabase == null && _tokenOverride == null) {
      _supabase = Supabase.instance.client;
    }
  }

  final Uri _baseUri;
  SupabaseClient? _supabase;
  final String? _tokenOverride;

  static const _connectTimeout = Duration(seconds: 10);
  static const _responseTimeout = Duration(seconds: 30);
  static const _responsePreviewLength = 100;

  Future<Map<String, dynamic>> submitAttendanceByQr(
    AttendanceQrRequest payload,
  ) {
    return _request(
      method: 'POST',
      path: 'api/attendance/qr',
      body: payload.toJson(),
      idempotencyKey: payload.idempotencyKey,
    );
  }

  Future<CommunicationResult> sendCommunication(
    CommunicationRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/communications',
      body: payload.toJson(),
    );
    return CommunicationResult.fromJson(response);
  }

  Future<PushTokenRegistrationResult> registerPushToken(
    PushTokenRegistrationRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/notifications/tokens',
      body: payload.toJson(),
    );
    return PushTokenRegistrationResult.fromJson(response);
  }

  Future<List<NotificationInboxItem>> fetchNotificationInbox() async {
    final response = await _request(
      method: 'GET',
      path: 'api/notifications/inbox',
    );

    final rawItems = (response['items'] as List?) ?? const [];
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(NotificationInboxItem.fromJson)
        .toList(growable: false);
  }

  Future<void> markNotificationsRead(NotificationReadAckRequest payload) async {
    await _request(
      method: 'PATCH',
      path: 'api/notifications/read',
      body: payload.toJson(),
    );
  }

  Future<List<NotificationPreferenceItem>>
  fetchNotificationPreferences() async {
    final response = await _request(
      method: 'GET',
      path: 'api/notifications/preferences',
    );

    final rawItems = (response['preferences'] as List?) ?? const [];
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(NotificationPreferenceItem.fromJson)
        .toList(growable: false);
  }

  Future<List<NotificationPreferenceItem>> updateNotificationPreferences(
    NotificationPreferencesUpdateRequest payload,
  ) async {
    final response = await _request(
      method: 'PATCH',
      path: 'api/notifications/preferences',
      body: payload.toJson(),
    );

    final rawItems = (response['preferences'] as List?) ?? const [];
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(NotificationPreferenceItem.fromJson)
        .toList(growable: false);
  }

  // ============================================================================
  // REPORTS (Read-Model Only)
  // ============================================================================

  Future<FinancialSummary> fetchFinancialSummary() async {
    final response = await _request(method: 'GET', path: 'api/reports/summary');
    final data = (response['data'] as Map?) ?? <String, dynamic>{};
    return FinancialSummary.fromJson(data.cast<String, dynamic>());
  }

  Future<List<InstallmentStatus>> fetchInstallments({
    String? studentId,
    DateTime? startDate,
    DateTime? endDate,
  }) async {
    final queryParts = <String>[];
    if (studentId != null) {
      queryParts.add('studentId=$studentId');
    }
    if (startDate != null) {
      queryParts.add(
        'startDate=${startDate.toIso8601String().split('T').first}',
      );
    }
    if (endDate != null) {
      queryParts.add('endDate=${endDate.toIso8601String().split('T').first}');
    }

    final query = queryParts.isNotEmpty ? '?${queryParts.join('&')}' : '';

    final response = await _request(
      method: 'GET',
      path: 'api/reports/installments$query',
    );

    final rawItems = (response['data'] as List?) ?? const [];
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(InstallmentStatus.fromJson)
        .toList(growable: false);
  }

  Future<StudentLedger> fetchStudentLedger(String studentId) async {
    final response = await _request(
      method: 'GET',
      path: 'api/reports/student-ledger?studentId=$studentId',
    );
    final data = (response['data'] as Map?) ?? <String, dynamic>{};
    return StudentLedger.fromJson(data.cast<String, dynamic>());
  }

  Future<List<DailyCollection>> fetchDailyCollection({
    DateTime? startDate,
    DateTime? endDate,
  }) async {
    final queryParts = <String>[];
    if (startDate != null) {
      queryParts.add(
        'startDate=${startDate.toIso8601String().split('T').first}',
      );
    }
    if (endDate != null) {
      queryParts.add('endDate=${endDate.toIso8601String().split('T').first}');
    }

    final query = queryParts.isNotEmpty ? '?${queryParts.join('&')}' : '';

    final response = await _request(
      method: 'GET',
      path: 'api/reports/daily-collection$query',
    );

    final rawItems = (response['data'] as List?) ?? const [];
    return rawItems
        .whereType<Map<String, dynamic>>()
        .map(DailyCollection.fromJson)
        .toList(growable: false);
  }

  Future<StudentMutationResult> createStudent(
    StudentMutationRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/students',
      body: payload.toJson(),
    );
    return StudentMutationResult.fromJson(response);
  }

  Future<StudentMutationResult> updateStudent(
    String studentId,
    StudentMutationRequest payload,
  ) async {
    final response = await _request(
      method: 'PUT',
      path: 'api/students/${Uri.encodeComponent(studentId)}',
      body: payload.toJson(),
    );
    return StudentMutationResult.fromJson(response);
  }

  Future<StaffMutationResult> createStaff(StaffMutationRequest payload) async {
    final response = await _request(
      method: 'POST',
      path: 'api/staff',
      body: payload.toJson(),
    );
    return StaffMutationResult.fromJson(response);
  }

  Future<StaffMutationResult> updateStaff(
    String staffId,
    StaffMutationRequest payload,
  ) async {
    final response = await _request(
      method: 'PUT',
      path: 'api/staff/${Uri.encodeComponent(staffId)}',
      body: payload.toJson(),
    );
    return StaffMutationResult.fromJson(response);
  }

  Future<String?> _resolveToken(String method, String path) async {
    if (_tokenOverride != null) return _tokenOverride;
    if (_supabase == null) return null;

    var session = _supabase!.auth.currentSession;
    if (session == null) {
      await FileLogger.instance.error(
        '[API] no session found for $method $path',
      );
      return null;
    }

    if (session.isExpired) {
      try {
        final response = await _supabase!.auth.refreshSession();
        session = response.session;
        if (session == null) {
          await FileLogger.instance.error(
            '[API] session refresh returned null for $method $path',
          );
          return null;
        }
      } catch (e) {
        await FileLogger.instance.error(
          '[API] session refresh failed for $method $path',
          error: e,
        );
        return null;
      }
    }

    return session.accessToken;
  }

  Future<Map<String, dynamic>> _request({
    required String method,
    required String path,
    Map<String, dynamic>? body,
    String? idempotencyKey,
  }) async {
    final token = await _resolveToken(method, path);
    if (token == null || token.isEmpty) {
      throw MobileAdminApiException(
        message: 'Authentication required.',
        statusCode: 401,
        code: 'auth_required',
      );
    }

    final uri = _baseUri.resolve(path);
    final client = HttpClient()..connectionTimeout = _connectTimeout;

    try {
      final request = await client.openUrl(method, uri);
      request.headers.set(HttpHeaders.contentTypeHeader, 'application/json');
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      if (idempotencyKey != null && idempotencyKey.trim().isNotEmpty) {
        request.headers.set('x-idempotency-key', idempotencyKey.trim());
      }

      if (body != null) {
        request.add(utf8.encode(jsonEncode(body)));
      }

      final response = await request.close().timeout(_responseTimeout);
      final responseText = await response
          .transform(utf8.decoder)
          .join()
          .timeout(_responseTimeout);
      final contentType =
          response.headers.value(HttpHeaders.contentTypeHeader) ?? '';
      final preview = responseText.replaceAll(RegExp(r'\s+'), ' ').trim();
      final preview100 =
          preview.length <= _responsePreviewLength
              ? preview
              : preview.substring(0, _responsePreviewLength);
      final isJsonContentType = contentType.toLowerCase().contains(
        'application/json',
      );
      final looksLikeHtml = responseText.toLowerCase().contains('<html');

      if (!isJsonContentType || looksLikeHtml) {
        await FileLogger.instance.error(
          '[INVALID_API_RESPONSE] url=$uri status=${response.statusCode} content-type=${contentType.isEmpty ? 'missing' : contentType} preview=$preview100',
        );
        throw MobileAdminApiException(
          message: 'INVALID_API_RESPONSE_HTML',
          statusCode: response.statusCode,
          code: 'invalid_api_response_html',
        );
      }

      final decoded =
          responseText.trim().isEmpty
              ? <String, dynamic>{}
              : Map<String, dynamic>.from(jsonDecode(responseText) as Map);

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw MobileAdminApiException(
          message: (decoded['error'] ?? 'Request failed.') as String,
          statusCode: response.statusCode,
          code: decoded['code'] as String?,
        );
      }

      return decoded;
    } on SocketException catch (e) {
      await FileLogger.instance.error(
        'API $method $path network error',
        error: e,
      );
      throw MobileAdminApiException(
        message:
            'Unable to reach the server. Check your internet connection and try again.',
        statusCode: 0,
        code: 'network_error',
      );
    } on HttpException catch (e) {
      await FileLogger.instance.error('API $method $path HTTP error', error: e);
      throw MobileAdminApiException(
        message: 'The server returned an invalid response.',
        statusCode: 0,
        code: 'http_error',
      );
    } on TimeoutException catch (e) {
      await FileLogger.instance.error('API $method $path timeout', error: e);
      throw MobileAdminApiException(
        message: 'The request timed out. Please try again.',
        statusCode: 0,
        code: 'timeout',
      );
    } finally {
      client.close(force: true);
    }
  }
}
