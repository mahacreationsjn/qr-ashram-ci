import 'dart:math';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../config/env.dart';
import 'file_logger.dart';
import 'mobile_admin_api.dart';

/// Handles FCM push notifications for attendance alerts,
/// fee reminders, and school announcements.
class NotificationService {
  NotificationService._();
  static final instance = NotificationService._();

  static const _deviceIdStorageKey = 'push_device_installation_id';

  final _messaging = FirebaseMessaging.instance;
  final _secureStorage = const FlutterSecureStorage();

  /// Initialize FCM — request permissions and register handlers.
  Future<void> init() async {
    // Request permission (iOS + Android 13+)
    final settings = await _messaging.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );

    if (settings.authorizationStatus == AuthorizationStatus.denied) {
      debugPrint('FCM: permission denied');
      await FileLogger.instance.api(
        'FCM permission denied; skipping token registration',
      );
      return;
    }

    // Get FCM token for server-side targeting
    final token = await _messaging.getToken();
    debugPrint('FCM token: $token');

    // Listen for token refresh
    _messaging.onTokenRefresh.listen((newToken) {
      debugPrint('FCM token refreshed: $newToken');
      _saveTokenToServer(newToken, settings.authorizationStatus);
    });

    if (token != null) {
      await _saveTokenToServer(token, settings.authorizationStatus);
    }

    // Foreground messages
    FirebaseMessaging.onMessage.listen(_handleForeground);

    // Background / terminated tap
    FirebaseMessaging.onMessageOpenedApp.listen(_handleTap);
  }

  /// Save the FCM token to Supabase so the backend can send targeted pushes.
  Future<void> _saveTokenToServer(
    String token,
    AuthorizationStatus authorizationStatus,
  ) async {
    try {
      final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
      final api = MobileAdminApi(baseUrl: apiBase);
      final deviceId = await _getOrCreateDeviceId();
      final permissionState = _mapPermissionState(authorizationStatus);

      await api.registerPushToken(
        PushTokenRegistrationRequest(
          token: token,
          deviceId: deviceId,
          platform: _platformName(),
          permissionState: permissionState,
        ),
      );

      await FileLogger.instance.api(
        'Registered push token for device $deviceId (${_platformName()})',
      );
    } catch (error) {
      await FileLogger.instance.error(
        'Push token registration failed',
        error: error,
      );
      debugPrint('FCM registration failed: $error');
    }
  }

  Future<String> _getOrCreateDeviceId() async {
    final existing = await _secureStorage.read(key: _deviceIdStorageKey);
    if (existing != null && existing.trim().isNotEmpty) {
      return existing;
    }

    const alphabet = 'abcdef0123456789';
    final random = Random.secure();
    final buffer = StringBuffer('mob-');
    for (var index = 0; index < 32; index += 1) {
      buffer.write(alphabet[random.nextInt(alphabet.length)]);
    }

    final value = buffer.toString();
    await _secureStorage.write(key: _deviceIdStorageKey, value: value);
    return value;
  }

  String _mapPermissionState(AuthorizationStatus status) {
    switch (status) {
      case AuthorizationStatus.authorized:
        return 'granted';
      case AuthorizationStatus.provisional:
        return 'provisional';
      case AuthorizationStatus.denied:
        return 'denied';
      case AuthorizationStatus.notDetermined:
        return 'not_determined';
    }
  }

  String _platformName() {
    if (kIsWeb) return 'web';

    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'android';
      case TargetPlatform.iOS:
        return 'ios';
      case TargetPlatform.macOS:
        return 'macos';
      case TargetPlatform.linux:
        return 'linux';
      case TargetPlatform.windows:
        return 'windows';
      case TargetPlatform.fuchsia:
        return 'unknown';
    }
  }

  /// Handle a foreground message — show in-app banner via callback.
  void _handleForeground(RemoteMessage message) {
    debugPrint('FCM foreground: ${message.notification?.title}');
    final cb = onForegroundMessage;
    if (cb != null) cb(message);
  }

  /// Handle tap on a notification (app was in background / terminated).
  void _handleTap(RemoteMessage message) {
    debugPrint('FCM tap: ${message.data}');
    final cb = onNotificationTap;
    if (cb != null) cb(message);
  }

  /// Callback set by the app to show in-app notification UI.
  void Function(RemoteMessage)? onForegroundMessage;

  /// Callback set by the app to navigate on notification tap.
  void Function(RemoteMessage)? onNotificationTap;
}

/// Top-level background handler — must be a top-level function.
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  debugPrint('FCM background: ${message.notification?.title}');
}
