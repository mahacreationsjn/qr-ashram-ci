import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'file_logger.dart';

String _toIsoDate(DateTime date) {
  final year = date.year.toString().padLeft(4, '0');
  final month = date.month.toString().padLeft(2, '0');
  final day = date.day.toString().padLeft(2, '0');
  return '$year-$month-$day';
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
      'dueDate': _toIsoDate(dueDate),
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

class RecordPaymentRequest {
  RecordPaymentRequest({
    required this.ledgerId,
    required this.amount,
    required this.paymentMethod,
    required this.idempotencyKey,
    this.transactionRef,
  });

  final String ledgerId;
  final double amount;
  final String paymentMethod;
  final String idempotencyKey;
  final String? transactionRef;

  Map<String, dynamic> toJson() {
    return {
      'ledgerId': ledgerId,
      'amount': amount,
      'paymentMethod': paymentMethod,
      'idempotencyKey': idempotencyKey,
      if (transactionRef != null && transactionRef!.trim().isNotEmpty)
        'transactionRef': transactionRef,
    };
  }
}

class RecordPaymentResult {
  RecordPaymentResult({
    required this.ledgerId,
    required this.transactionId,
    required this.duplicate,
  });

  final String ledgerId;
  final String transactionId;
  final bool duplicate;

  factory RecordPaymentResult.fromJson(Map<String, dynamic> json) {
    return RecordPaymentResult(
      ledgerId: (json['ledgerId'] ?? '') as String,
      transactionId: (json['transactionId'] ?? '') as String,
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class ApplyDiscountRequest {
  ApplyDiscountRequest({
    required this.ledgerId,
    required this.type,
    required this.value,
    required this.idempotencyKey,
    this.reason,
  });

  final String ledgerId;
  final String type;
  final double value;
  final String idempotencyKey;
  final String? reason;

  Map<String, dynamic> toJson() {
    return {
      'ledgerId': ledgerId,
      'type': type,
      'value': value,
      'idempotencyKey': idempotencyKey,
      if (reason != null && reason!.trim().isNotEmpty) 'reason': reason,
    };
  }
}

class ApplyDiscountResult {
  ApplyDiscountResult({
    required this.ledgerId,
    required this.discountId,
    required this.status,
    required this.finalAmount,
    required this.duplicate,
  });

  final String ledgerId;
  final String discountId;
  final String status;
  final double finalAmount;
  final bool duplicate;

  factory ApplyDiscountResult.fromJson(Map<String, dynamic> json) {
    return ApplyDiscountResult(
      ledgerId: (json['ledgerId'] ?? '') as String,
      discountId: (json['discountId'] ?? '') as String,
      status: (json['status'] ?? 'pending') as String,
      finalAmount: ((json['finalAmount'] as num?) ?? 0).toDouble(),
      duplicate: (json['duplicate'] ?? false) == true,
    );
  }
}

class InstallmentScheduleItem {
  InstallmentScheduleItem({
    required this.sequence,
    required this.amount,
    required this.dueDate,
  });

  final int sequence;
  final double amount;
  final DateTime dueDate;

  Map<String, dynamic> toJson() {
    return {
      'sequence': sequence,
      'amount': amount,
      'dueDate': dueDate.toUtc().toIso8601String(),
    };
  }
}

class CreateInstallmentsRequest {
  CreateInstallmentsRequest({
    required this.ledgerId,
    required this.installments,
  });

  final String ledgerId;
  final List<InstallmentScheduleItem> installments;

  Map<String, dynamic> toJson() {
    return {
      'ledgerId': ledgerId,
      'installments': installments.map((item) => item.toJson()).toList(),
    };
  }
}

class CreateInstallmentsResult {
  CreateInstallmentsResult({
    required this.ledgerId,
    required this.finalAmount,
    required this.itemCount,
  });

  final String ledgerId;
  final double finalAmount;
  final int itemCount;

  factory CreateInstallmentsResult.fromJson(Map<String, dynamic> json) {
    final items = json['items'] as List?;
    return CreateInstallmentsResult(
      ledgerId: (json['ledgerId'] ?? '') as String,
      finalAmount: ((json['finalAmount'] as num?) ?? 0).toDouble(),
      itemCount: items?.length ?? 0,
    );
  }
}

class FinancialApiException implements Exception {
  FinancialApiException({
    required this.message,
    required this.statusCode,
    this.code,
  });

  final String message;
  final int statusCode;
  final String? code;

  @override
  String toString() => 'FinancialApiException($statusCode, $code): $message';
}

class FinancialApi {
  FinancialApi({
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

  Future<RecordPaymentResult> recordPayment(
    RecordPaymentRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/payments',
      body: payload.toJson(),
      idempotencyKey: payload.idempotencyKey,
    );

    return RecordPaymentResult.fromJson(response);
  }

  Future<ApplyDiscountResult> applyDiscount(
    ApplyDiscountRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/discounts',
      body: payload.toJson(),
      idempotencyKey: payload.idempotencyKey,
    );

    return ApplyDiscountResult.fromJson(response);
  }

  Future<CreateInstallmentsResult> createInstallments(
    CreateInstallmentsRequest payload,
  ) async {
    final response = await _request(
      method: 'POST',
      path: 'api/installments',
      body: payload.toJson(),
    );

    return CreateInstallmentsResult.fromJson(response);
  }

  String _requestLabel(String method, String path) {
    switch (path) {
      case 'api/fees':
        return 'createFee';
      case 'api/payments':
        return 'recordPayment';
      case 'api/discounts':
        return 'applyDiscount';
      case 'api/installments':
        return 'createInstallments';
      default:
        if (path.endsWith('/cancel')) {
          return 'cancelFee';
        }
        return '$method $path';
    }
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
      throw FinancialApiException(
        message: 'Authentication required.',
        statusCode: 401,
        code: 'auth_required',
      );
    }

    await FileLogger.instance.api('$requestLabel token=present');

    final uri = _baseUri.resolve(path);
    final client = HttpClient()..connectionTimeout = _connectTimeout;

    debugPrint('[FinancialApi] $method $uri');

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

      debugPrint('[FinancialApi] $method $uri → ${response.statusCode}');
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
        throw FinancialApiException(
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
        final serverMessage = (decoded['error'] ?? 'Request failed.') as String;
        final code = decoded['code'] as String?;
        await FileLogger.instance.error(
          'API $method $path failed status=${response.statusCode} code=${code ?? 'unknown'} message=$serverMessage',
        );
        throw FinancialApiException(
          message: serverMessage,
          statusCode: response.statusCode,
          code: code,
        );
      }

      return decoded;
    } on SocketException catch (e) {
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=network_error',
      );
      await FileLogger.instance.error(
        'API $method $path network error',
        error: e,
      );
      throw FinancialApiException(
        message:
            'Unable to reach the server. Check your internet connection and try again.',
        statusCode: 0,
        code: 'network_error',
      );
    } on HttpException catch (e) {
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=http_error',
      );
      await FileLogger.instance.error('API $method $path HTTP error', error: e);
      throw FinancialApiException(
        message: 'The server returned an invalid response.',
        statusCode: 0,
        code: 'http_error',
      );
    } on TimeoutException catch (e) {
      await FileLogger.instance.api(
        '$requestLabel took ${stopwatch.elapsedMilliseconds}ms status=timeout',
      );
      await FileLogger.instance.error('API $method $path timeout', error: e);
      throw FinancialApiException(
        message: 'The request timed out. Please try again.',
        statusCode: 0,
        code: 'timeout',
      );
    } finally {
      client.close(force: true);
    }
  }
}
