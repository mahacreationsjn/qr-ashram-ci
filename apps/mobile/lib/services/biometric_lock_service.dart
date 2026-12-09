import 'package:flutter_secure_storage/flutter_secure_storage.dart';

typedef BiometricAuthenticator = Future<bool> Function();

/// Gate 2 biometric lock policy persisted in secure device storage.
class BiometricLockPolicy {
  BiometricLockPolicy({
    FlutterSecureStorage? storage,
    BiometricAuthenticator? authenticator,
  }) : _storage = storage ?? const FlutterSecureStorage(),
       _authenticator = authenticator;

  static const String _storageKey = 'qr_biometric_lock_enabled_v1';

  final FlutterSecureStorage _storage;
  final BiometricAuthenticator? _authenticator;
  bool _unlockedForSession = false;

  bool get isUnlockedForSession => _unlockedForSession;

  Future<bool> isEnabled() async {
    try {
      return (await _storage.read(key: _storageKey)) == 'true';
    } catch (_) {
      return false;
    }
  }

  Future<void> setEnabled(bool enabled) async {
    await _storage.write(
      key: _storageKey,
      value: enabled ? 'true' : 'false',
    );
    if (!enabled) {
      _unlockedForSession = true;
    }
  }

  Future<bool> requiresUnlock({required bool isAuthenticated}) async {
    if (!isAuthenticated) return false;
    if (_unlockedForSession) return false;
    return isEnabled();
  }

  Future<bool> unlock() async {
    final auth = _authenticator;
    if (auth == null) {
      return false;
    }
    final ok = await auth();
    if (ok) {
      _unlockedForSession = true;
    }
    return ok;
  }

  void lock() {
    _unlockedForSession = false;
  }
}
