import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

class FileLogger {
  FileLogger._();

  static final FileLogger instance = FileLogger._();

  static const String _logcatTag = 'QR_FILE_LOG';
  static const String _logDirName = 'qr_logs';
  static const String _logFileName = 'app.log';
  static const int _maxLogBytes = 1024 * 1024;

  String? _userId;
  String? _schoolId;

  File? _logFile;
  Future<void>? _initFuture;
  Future<void> _writeQueue = Future<void>.value();

  String? get logFilePath => _logFile?.path;

  void setSessionContext({String? userId, String? schoolId}) {
    _userId = _normalizeContext(userId);
    _schoolId = _normalizeContext(schoolId);
  }

  Future<void> init() {
    _initFuture ??= _initialize();
    return _initFuture!;
  }

  Future<void> start(String message) => _write('START', message);

  Future<void> action(String message) => _write('ACTION', message);

  Future<void> api(String message) => _write('API', message);

  Future<void> error(String message, {Object? error}) {
    final fullMessage =
        error == null ? message : '$message | ${error.toString()}';
    return _write('ERROR', fullMessage);
  }

  Future<void> _initialize() async {
    Directory? logDir;

    try {
      final externalDir = await getExternalStorageDirectory();
      if (externalDir != null) {
        logDir = Directory('${externalDir.path}/$_logDirName');
        try {
          if (!await logDir.exists()) {
            await logDir.create(recursive: true);
          }
        } catch (e) {
          _logcat(
            'Failed to create external log directory ${logDir.path}: ${e.toString()}',
          );
          logDir = null;
        }
      } else {
        _logcat('External storage unavailable for log directory');
      }

      if (logDir == null) {
        final documentsDir = await getApplicationDocumentsDirectory();
        logDir = Directory('${documentsDir.path}/$_logDirName');
        if (!await logDir.exists()) {
          await logDir.create(recursive: true);
        }
        _logcat('Using fallback log directory ${logDir.path}');
      }

      _logFile = File('${logDir.path}/$_logFileName');
      if (!await _logFile!.exists()) {
        await _logFile!.create(recursive: true);
      }

      await _appendRaw(_composeLine('START', 'App launched'));
      _logcat('File logging initialized at ${_logFile!.path}');
    } catch (e) {
      _logcat('Logger init failed: ${e.toString()}');
    }
  }

  Future<void> _write(String level, String message) async {
    await init();
    final cleanMessage = message.replaceAll('\n', ' ').trim();
    final line = _composeLine(level, cleanMessage);
    _writeQueue = _writeQueue.then((_) => _appendRaw(line));
    await _writeQueue;
  }

  Future<void> _appendRaw(String line) async {
    await _rotateIfNeeded(utf8.encode('$line\n').length);

    final file = _logFile;
    if (file == null) {
      _logcat('File logger unavailable. Dropped line: $line');
      return;
    }

    try {
      await file.writeAsString('$line\n', mode: FileMode.append, flush: true);
    } catch (e) {
      _logcat('Failed to append log line: ${e.toString()}');
    }
  }

  Future<void> _rotateIfNeeded(int incomingBytes) async {
    final file = _logFile;
    if (file == null) {
      return;
    }

    try {
      if (!await file.exists()) {
        return;
      }

      final currentSize = await file.length();
      if (currentSize + incomingBytes <= _maxLogBytes) {
        return;
      }

      final backupOne = File('${file.path}.1');
      final backupTwo = File('${file.path}.2');

      if (await backupTwo.exists()) {
        await backupTwo.delete();
      }
      if (await backupOne.exists()) {
        await backupOne.rename(backupTwo.path);
      }

      await file.rename(backupOne.path);
      _logFile = File(file.path);
      await _logFile!.create(recursive: true);
      _logcat('Rotated log file at ${_logFile!.path}');
    } catch (e) {
      _logcat('Log rotation failed: ${e.toString()}');
    }
  }

  String _composeLine(String level, String message) {
    final userId = _userId ?? 'unknown';
    final schoolId = _schoolId ?? 'unknown';
    return '${DateTime.now().toIso8601String()} [$level] [userId=$userId] [schoolId=$schoolId] $message';
  }

  String? _normalizeContext(String? value) {
    if (value == null) {
      return null;
    }
    final trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }

  void _logcat(String message) {
    debugPrint('[$_logcatTag] $message');
  }
}
