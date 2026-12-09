import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'file_logger.dart';

class MoveStudentRequest {
  MoveStudentRequest({
    required this.type,
    required this.targetClassId,
    required this.reason,
    required this.effectiveDate,
    this.toAcademicYear,
  });

  final String type;
  final String targetClassId;
  final String reason;
  final DateTime effectiveDate;
  final String? toAcademicYear;

  Map<String, dynamic> toJson() {
    return {
      'type': type,
      'targetClassId': targetClassId,
      'reason': reason,
      'effectiveDate': _toIsoDate(effectiveDate),
      if (toAcademicYear != null && toAcademicYear!.trim().isNotEmpty)
        'toAcademicYear': toAcademicYear,
    };
  }

  static String _toIsoDate(DateTime date) {
    final y = date.year.toString().padLeft(4, '0');
    final m = date.month.toString().padLeft(2, '0');
    final d = date.day.toString().padLeft(2, '0');
    return '$y-$m-$d';
  }
}

class MoveStudentResult {
  MoveStudentResult({
    required this.movementId,
    required this.previousClass,
    required this.currentClass,
    required this.duplicate,
  });

  final String movementId;
  final Map<String, dynamic> previousClass;
  final Map<String, dynamic> currentClass;
  final bool duplicate;

  factory MoveStudentResult.fromJson(Map<String, dynamic> json) {
    return MoveStudentResult(
      movementId: (json['movementId'] ?? '') as String,
      previousClass: Map<String, dynamic>.from(
        (json['previousClass'] as Map?)?.cast<String, dynamic>() ??
            <String, dynamic>{},
      ),
      currentClass: Map<String, dynamic>.from(
        (json['currentClass'] as Map?)?.cast<String, dynamic>() ??
            <String, dynamic>{},
      ),
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class ChangeLifecycleRequest {
  ChangeLifecycleRequest({
    required this.targetStatus,
    required this.reason,
    required this.effectiveDate,
  });

  final String targetStatus;
  final String reason;
  final DateTime effectiveDate;

  Map<String, dynamic> toJson() {
    return {
      'targetStatus': targetStatus,
      'reason': reason,
      'effectiveDate': MoveStudentRequest._toIsoDate(effectiveDate),
    };
  }
}

class ChangeLifecycleResult {
  ChangeLifecycleResult({
    required this.previousStatus,
    required this.currentStatus,
    required this.effectiveDate,
    required this.classAssignmentCleared,
    required this.duplicate,
  });

  final String previousStatus;
  final String currentStatus;
  final String effectiveDate;
  final bool classAssignmentCleared;
  final bool duplicate;

  factory ChangeLifecycleResult.fromJson(Map<String, dynamic> json) {
    return ChangeLifecycleResult(
      previousStatus: (json['previousStatus'] ?? '') as String,
      currentStatus: (json['currentStatus'] ?? '') as String,
      effectiveDate: (json['effectiveDate'] ?? '') as String,
      classAssignmentCleared: (json['classAssignmentCleared'] ?? false) == true,
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class CreateFeeRequest {
  CreateFeeRequest({
    required this.studentId,
    required this.feeType,
    required this.amount,
    required this.dueDate,
    required this.academicYear,
  });

  final String studentId;
  final String feeType;
  final double amount;
  final DateTime dueDate;
  final String academicYear;

  Map<String, dynamic> toJson() {
    return {
      'studentId': studentId,
      'feeType': feeType,
      'amount': amount,
      'dueDate': MoveStudentRequest._toIsoDate(dueDate),
      'academicYear': academicYear,
    };
  }
}

class CreateFeeResult {
  CreateFeeResult({
    required this.ledgerId,
    required this.status,
    required this.duplicate,
  });

  final String ledgerId;
  final String status;
  final bool duplicate;

  factory CreateFeeResult.fromJson(Map<String, dynamic> json) {
    return CreateFeeResult(
      ledgerId: (json['ledgerId'] ?? '') as String,
      status: (json['status'] ?? 'pending') as String,
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class CancelFeeResult {
  CancelFeeResult({
    required this.ledgerId,
    required this.status,
    required this.duplicate,
  });

  final String ledgerId;
  final String status;
  final bool duplicate;

  factory CancelFeeResult.fromJson(Map<String, dynamic> json) {
    return CancelFeeResult(
      ledgerId: (json['ledgerId'] ?? '') as String,
      status: (json['status'] ?? 'cancelled') as String,
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class StudentMovementItem {
  StudentMovementItem({
    required this.movementId,
    required this.type,
    required this.fromClass,
    required this.toClass,
    required this.reason,
    required this.effectiveDate,
    required this.createdAt,
    required this.actor,
  });

  final String movementId;
  final String type;
  final Map<String, dynamic> fromClass;
  final Map<String, dynamic> toClass;
  final String reason;
  final String effectiveDate;
  final String createdAt;
  final Map<String, dynamic> actor;

  factory StudentMovementItem.fromJson(Map<String, dynamic> json) {
    return StudentMovementItem(
      movementId: (json['movementId'] ?? '') as String,
      type: (json['type'] ?? '') as String,
      fromClass: Map<String, dynamic>.from(
        (json['fromClass'] as Map?)?.cast<String, dynamic>() ??
            <String, dynamic>{},
      ),
      toClass: Map<String, dynamic>.from(
        (json['toClass'] as Map?)?.cast<String, dynamic>() ??
            <String, dynamic>{},
      ),
      reason: (json['reason'] ?? '') as String,
      effectiveDate: (json['effectiveDate'] ?? '') as String,
      createdAt: (json['createdAt'] ?? '') as String,
      actor: Map<String, dynamic>.from(
        (json['actor'] as Map?)?.cast<String, dynamic>() ?? <String, dynamic>{},
      ),
    );
  }
}

class ClassMovementApiException implements Exception {
  ClassMovementApiException({
    required this.message,
    required this.statusCode,
    this.code,
  });

  final String message;
  final int statusCode;
  final String? code;

  @override
  String toString() =>
      'ClassMovementApiException($statusCode, $code): $message';
}

class ClassMovementApi {
  ClassMovementApi({
    required String baseUrl,
    SupabaseClient? supabase,
    String? tokenOverride,
  }) : _baseUri = Uri.parse(baseUrl.endsWith('/') ? baseUrl : '$baseUrl/'),
       _supabase = supabase,
       _tokenOverride = tokenOverride {
    // Only fall back to Supabase.instance when no supabase client and no token override given.
    if (_supabase == null && _tokenOverride == null) {
      _supabase = Supabase.instance.client;
    }
  }

  final Uri _baseUri;
  SupabaseClient? _supabase;
  final String? _tokenOverride;

  Future<MoveStudentResult> moveStudent(
    String studentId,
    MoveStudentRequest payload, {
    String? idempotencyKey,
  }) async {
    final response = await _request(
      method: 'POST',
      path: 'api/students/${Uri.encodeComponent(studentId)}/move',
      body: payload.toJson(),
      idempotencyKey: idempotencyKey,
    );

    return MoveStudentResult.fromJson(response);
  }

  Future<List<StudentMovementItem>> getMovements(String studentId) async {
    final response = await _request(
      method: 'GET',
      path: 'api/students/${Uri.encodeComponent(studentId)}/movements',
    );

    final items = (response['items'] as List?) ?? const [];
    return items
        .map(
          (item) => StudentMovementItem.fromJson(
            Map<String, dynamic>.from(item as Map),
          ),
        )
        .toList(growable: false);
  }

  Future<ChangeLifecycleResult> changeLifecycleStatus(
    String studentId,
    ChangeLifecycleRequest payload, {
    String? idempotencyKey,
  }) async {
    final response = await _request(
      method: 'POST',
      path: 'api/students/${Uri.encodeComponent(studentId)}/lifecycle',
      body: payload.toJson(),
      idempotencyKey: idempotencyKey,
    );

    return ChangeLifecycleResult.fromJson(response);
  }

  Future<CreateFeeResult> createFee(
    CreateFeeRequest payload, {
    String? idempotencyKey,
  }) async {
    final response = await _request(
      method: 'POST',
      path: 'api/fees',
      body: payload.toJson(),
      idempotencyKey: idempotencyKey,
    );

    return CreateFeeResult.fromJson(response);
  }

  Future<CancelFeeResult> cancelFee(String ledgerId) async {
    final response = await _request(
      method: 'POST',
      path: 'api/fees/${Uri.encodeComponent(ledgerId)}/cancel',
      body: const <String, dynamic>{},
    );

    return CancelFeeResult.fromJson(response);
  }

  /// Connection timeout for opening the TCP socket.
  static const _connectTimeout = Duration(seconds: 10);

  /// Read timeout for the full response body.
  static const _responseTimeout = Duration(seconds: 30);

  static const _responsePreviewLength = 100;

  String _requestLabel(String method, String path) {
    if (path.endsWith('/move')) {
      return 'moveStudent';
    }
    if (path.endsWith('/movements')) {
      return 'getMovements';
    }
    if (path.endsWith('/lifecycle')) {
      return 'changeLifecycleStatus';
    }
    if (path == 'api/fees') {
      return 'createFee';
    }
    if (path.endsWith('/cancel')) {
      return 'cancelFee';
    }
    return '$method $path';
  }

  /// Resolves a valid access token, refreshing the Supabase session if expired.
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
      await FileLogger.instance.api(
        'token expired, refreshing session for $method $path',
      );
      try {
        final response = await _supabase!.auth.refreshSession();
        session = response.session;
        if (session == null) {
          await FileLogger.instance.error(
            '[API] session refresh returned null for $method $path',
          );
          return null;
        }
        await FileLogger.instance.api('session refreshed successfully');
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
    final requestLabel = _requestLabel(method, path);
    final stopwatch = Stopwatch()..start();

    if (token == null || token.isEmpty) {
      await FileLogger.instance.error(
        '[API] $requestLabel blocked — no valid token available',
      );
      throw ClassMovementApiException(
        message: 'Authentication required.',
        statusCode: 401,
        code: 'auth_required',
      );
    }

    await FileLogger.instance.api('$requestLabel token=present');

    final uri = _baseUri.resolve(path);
    if (path.endsWith('/lifecycle')) {
      await FileLogger.instance.api('[API] lifecycle URL = $uri');
      debugPrint('[API] lifecycle URL = $uri');
    }
    final client = HttpClient()..connectionTimeout = _connectTimeout;

    debugPrint('[ClassMovementApi] $method $uri');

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

      debugPrint('[ClassMovementApi] $method $uri → ${response.statusCode}');
      await FileLogger.instance.api(
        '[HEADERS] status=${response.statusCode} content-type=${contentType.isEmpty ? 'missing' : contentType}',
      );

      if (!isJsonContentType || looksLikeHtml) {
        await FileLogger.instance.api(
          '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=invalid_api_response_html',
        );
        await FileLogger.instance.error(
          '[INVALID_API_RESPONSE] url=$uri status=${response.statusCode} content-type=${contentType.isEmpty ? 'missing' : contentType} preview=$preview100',
        );
        throw ClassMovementApiException(
          message: 'INVALID_API_RESPONSE_HTML',
          statusCode: response.statusCode,
          code: 'invalid_api_response_html',
        );
      }

      final decoded =
          responseText.trim().isEmpty
              ? <String, dynamic>{}
              : Map<String, dynamic>.from(jsonDecode(responseText) as Map);

      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=${response.statusCode}',
      );

      if (response.statusCode < 200 || response.statusCode >= 300) {
        final serverMsg = (decoded['error'] ?? 'Request failed.') as String;
        final code = decoded['code'] as String?;
        debugPrint(
          '[ClassMovementApi] ERROR $method $uri → '
          '${response.statusCode} $code: $serverMsg',
        );
        await FileLogger.instance.error(
          'API $method $path failed status=${response.statusCode} code=${code ?? 'unknown'} message=$serverMsg',
        );
        throw ClassMovementApiException(
          message: serverMsg,
          statusCode: response.statusCode,
          code: code,
        );
      }

      return decoded;
    } on SocketException catch (e) {
      debugPrint('[ClassMovementApi] NETWORK ERROR $method $uri → $e');
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=network_error',
      );
      await FileLogger.instance.error(
        'API $method $path network error',
        error: e,
      );
      throw ClassMovementApiException(
        message:
            'Unable to reach the server. Check your internet connection and try again.',
        statusCode: 0,
        code: 'network_error',
      );
    } on HttpException catch (e) {
      debugPrint('[ClassMovementApi] HTTP ERROR $method $uri → $e');
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=http_error',
      );
      await FileLogger.instance.error('API $method $path http error', error: e);
      throw ClassMovementApiException(
        message: 'Invalid server response. Please try again later.',
        statusCode: 0,
        code: 'http_error',
      );
    } on TimeoutException catch (_) {
      debugPrint('[ClassMovementApi] TIMEOUT $method $uri');
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=timeout',
      );
      await FileLogger.instance.error('API $method $path timeout');
      throw ClassMovementApiException(
        message: 'The request timed out. Check your network and try again.',
        statusCode: 0,
        code: 'timeout',
      );
    } on FormatException catch (e) {
      debugPrint('[ClassMovementApi] PARSE ERROR $method $uri → $e');
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=parse_error',
      );
      await FileLogger.instance.error(
        'API $method $path parse error',
        error: e,
      );
      throw ClassMovementApiException(
        message: 'Received an unexpected response from the server.',
        statusCode: 0,
        code: 'parse_error',
      );
    } on ClassMovementApiException {
      rethrow;
    } catch (e) {
      debugPrint('[ClassMovementApi] UNEXPECTED $method $uri → $e');
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=unknown_error',
      );
      await FileLogger.instance.error(
        'API $method $path unexpected error',
        error: e,
      );
      throw ClassMovementApiException(
        message: 'Something went wrong. Please try again.',
        statusCode: 0,
        code: 'unknown',
      );
    } finally {
      client.close(force: true);
    }
  }
}
