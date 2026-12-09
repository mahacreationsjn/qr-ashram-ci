import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/services/biometric_lock_service.dart';

class _InMemorySecureStorage extends FlutterSecureStorage {
  _InMemorySecureStorage();
  final Map<String, String> _values = {};

  @override
  Future<String?> read({
    required String key,
    IOSOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    MacOsOptions? mOptions,
    WindowsOptions? wOptions,
  }) async => _values[key];

  @override
  Future<void> write({
    required String key,
    required String? value,
    IOSOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    MacOsOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    if (value == null) {
      _values.remove(key);
    } else {
      _values[key] = value;
    }
  }
}

void main() {
  test('biometric lock requires unlock when enabled and authenticated', () async {
    final storage = _InMemorySecureStorage();
    final policy = BiometricLockPolicy(
      storage: storage,
      authenticator: () async => true,
    );

    expect(await policy.isEnabled(), isFalse);
    await policy.setEnabled(true);
    expect(await policy.isEnabled(), isTrue);
    expect(await policy.requiresUnlock(isAuthenticated: true), isTrue);

    final unlocked = await policy.unlock();
    expect(unlocked, isTrue);
    expect(await policy.requiresUnlock(isAuthenticated: true), isFalse);

    policy.lock();
    expect(await policy.requiresUnlock(isAuthenticated: true), isTrue);
  });

  test('failed biometric prompt keeps session locked', () async {
    final storage = _InMemorySecureStorage();
    final policy = BiometricLockPolicy(
      storage: storage,
      authenticator: () async => false,
    );

    await policy.setEnabled(true);
    expect(await policy.unlock(), isFalse);
    expect(policy.isUnlockedForSession, isFalse);
  });
}
