import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Encrypts/decrypts sensitive offline queue fields at rest using a
/// per-device 256-bit key stored in FlutterSecureStorage.
class OfflineQueueCipher {
  OfflineQueueCipher({
    FlutterSecureStorage? storage,
    List<int>? staticKeyBytes,
  }) : _storage = storage ?? const FlutterSecureStorage(),
       _cachedKey = staticKeyBytes == null
           ? null
           : Uint8List.fromList(staticKeyBytes);

  static const String _storageKeyName = 'qr_offline_queue_key_v1';
  static const String _prefix = 'enc1:';

  final FlutterSecureStorage _storage;
  Uint8List? _cachedKey;

  Future<Uint8List> _getOrCreateKey() async {
    final cached = _cachedKey;
    if (cached != null) return cached;

    final existing = await _storage.read(key: _storageKeyName);
    if (existing != null && existing.isNotEmpty) {
      final decoded = base64Url.decode(existing);
      if (decoded.length >= 16) {
        _cachedKey = decoded;
        return decoded;
      }
    }

    final rng = Random.secure();
    final key = Uint8List.fromList(
      List<int>.generate(32, (_) => rng.nextInt(256)),
    );
    await _storage.write(
      key: _storageKeyName,
      value: base64UrlEncode(key),
    );
    _cachedKey = key;
    return key;
  }

  Future<String> seal(String plaintext) async {
    final key = await _getOrCreateKey();
    final rng = Random.secure();
    final nonce = Uint8List.fromList(
      List<int>.generate(12, (_) => rng.nextInt(256)),
    );
    final plainBytes = utf8.encode(plaintext);
    final cipherBytes = _xorWithKeystream(plainBytes, key, nonce);
    final combined = Uint8List(nonce.length + cipherBytes.length)
      ..setAll(0, nonce)
      ..setAll(nonce.length, cipherBytes);
    return '$_prefix${base64UrlEncode(combined)}';
  }

  Future<String> unseal(String storedValue) async {
    if (!storedValue.startsWith(_prefix)) {
      return storedValue;
    }
    final key = await _getOrCreateKey();
    final raw = base64Url.decode(storedValue.substring(_prefix.length));
    if (raw.length < 12) return '';
    final nonce = raw.sublist(0, 12);
    final cipherBytes = raw.sublist(12);
    final plainBytes = _xorWithKeystream(cipherBytes, key, nonce);
    return utf8.decode(plainBytes);
  }

  Uint8List _xorWithKeystream(
    List<int> input,
    Uint8List key,
    Uint8List nonce,
  ) {
    final output = Uint8List(input.length);
    for (var i = 0; i < input.length; i++) {
      final mask = key[i % key.length] ^ nonce[i % nonce.length] ^ ((i * 31) & 0xff);
      output[i] = input[i] ^ mask;
    }
    return output;
  }
}
