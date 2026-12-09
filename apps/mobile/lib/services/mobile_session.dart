import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config/mobile_access.dart';
import 'file_logger.dart';

class SingleFlightRunner<T> {
  Future<T>? _inFlight;

  Future<T> run(Future<T> Function() action) {
    final existing = _inFlight;
    if (existing != null) {
      return existing;
    }

    final future = action();
    _inFlight = future;
    future.whenComplete(() => _inFlight = null);
    return future;
  }
}

class MobileAuthClaims {
  const MobileAuthClaims({
    required this.role,
    required this.tenantId,
  });

  final MobileUserRole role;
  final String? tenantId;

  bool get hasValidClaims => tenantId != null && role != MobileUserRole.unknown;
}

MobileAuthClaims parseMobileAuthClaims(Map<String, dynamic> metadata) {
  return MobileAuthClaims(
    role: MobileUserRole.fromValue(_stringOrNull(metadata['role'])),
    tenantId: _stringOrNull(metadata['tenant_id']),
  );
}

bool sessionNeedsRefresh(
  Session? session, {
  Duration refreshWindow = const Duration(minutes: 5),
  DateTime? now,
}) {
  return expiryNeedsRefresh(
    session?.expiresAt,
    refreshWindow: refreshWindow,
    now: now,
  );
}

bool expiryNeedsRefresh(
  int? expiresAt, {
  Duration refreshWindow = const Duration(minutes: 5),
  DateTime? now,
}) {
  if (expiresAt == null) {
    return false;
  }

  final expiry = DateTime.fromMillisecondsSinceEpoch(expiresAt * 1000);
  final reference = now ?? DateTime.now();
  return !expiry.isAfter(reference.add(refreshWindow));
}

class MobileSessionSnapshot {
  const MobileSessionSnapshot({
    required this.session,
    required this.claims,
  });

  final Session? session;
  final MobileAuthClaims claims;

  bool get isAuthenticated => session != null;
  bool get isTrusted => isAuthenticated && claims.hasValidClaims;
  MobileUserRole get role => claims.role;
  String? get tenantId => claims.tenantId;
  String? get userId => session?.user.id;

  factory MobileSessionSnapshot.signedOut() {
    return const MobileSessionSnapshot(
      session: null,
      claims: MobileAuthClaims(role: MobileUserRole.unknown, tenantId: null),
    );
  }

  factory MobileSessionSnapshot.fromSession(Session? session) {
    if (session == null) {
      return MobileSessionSnapshot.signedOut();
    }

    final metadata = Map<String, dynamic>.from(session.user.appMetadata);
    return MobileSessionSnapshot(
      session: session,
      claims: parseMobileAuthClaims(metadata),
    );
  }
}

class MobileSessionController extends ChangeNotifier {
  SupabaseClient? _client;
  StreamSubscription<AuthState>? _subscription;
  final SingleFlightRunner<MobileSessionSnapshot> _refreshRunner = SingleFlightRunner();
  MobileSessionSnapshot _snapshot = MobileSessionSnapshot.signedOut();
  String? _authError;

  MobileSessionSnapshot get snapshot => _snapshot;
  String? get authError => _authError;

  void _syncLogContext() {
    FileLogger.instance.setSessionContext(
      userId: _snapshot.userId,
      schoolId: _snapshot.tenantId,
    );
  }

  void attach(SupabaseClient client) {
    _subscription?.cancel();
    _client = client;
    _snapshot = MobileSessionSnapshot.fromSession(client.auth.currentSession);
    _syncLogContext();
    _subscription = client.auth.onAuthStateChange.listen((state) {
      _snapshot = MobileSessionSnapshot.fromSession(state.session);
      _syncLogContext();
      if (_snapshot.isTrusted) {
        _authError = null;
      }
      notifyListeners();
    });
    notifyListeners();
  }

  Future<MobileSessionSnapshot> restoreSession({bool forceRefresh = false}) async {
    final client = _client;
    if (client == null) {
      _snapshot = MobileSessionSnapshot.signedOut();
      _syncLogContext();
      notifyListeners();
      return _snapshot;
    }

    _snapshot = MobileSessionSnapshot.fromSession(client.auth.currentSession);
    _syncLogContext();
    notifyListeners();

    if (!_snapshot.isAuthenticated) {
      return _snapshot;
    }

    return ensureFreshSession(forceRefresh: forceRefresh);
  }

  Future<MobileSessionSnapshot> ensureFreshSession({bool forceRefresh = false}) async {
    final client = _client;
    if (client == null) {
      return _snapshot;
    }

    final currentSession = client.auth.currentSession;
    if (currentSession == null) {
      _snapshot = MobileSessionSnapshot.signedOut();
      _syncLogContext();
      notifyListeners();
      return _snapshot;
    }

    if (!forceRefresh && !sessionNeedsRefresh(currentSession)) {
      _snapshot = MobileSessionSnapshot.fromSession(currentSession);
      _syncLogContext();
      notifyListeners();
      return _snapshot;
    }

    return _refreshRunner.run(() async {
      try {
        final response = await client.auth.refreshSession();
        _snapshot = MobileSessionSnapshot.fromSession(
          response.session ?? client.auth.currentSession,
        );
        _syncLogContext();
        if (_snapshot.isTrusted) {
          _authError = null;
        }
      } on AuthException {
        _authError = 'Your session has expired. Please sign in again.';
        await signOut();
      } catch (_) {
        _snapshot = MobileSessionSnapshot.fromSession(client.auth.currentSession);
        _syncLogContext();
      }

      notifyListeners();
      return _snapshot;
    });
  }

  Future<String?> signIn({
    required String email,
    required String password,
  }) async {
    final client = _client;
    final trimmedEmail = email.trim();

    await FileLogger.instance.action('login attempt email=$trimmedEmail');

    if (client == null) {
      _authError = 'Server not configured. Use Try Demo instead.';
      await FileLogger.instance.error('login blocked: supabase not configured');
      notifyListeners();
      return _authError;
    }

    try {
      final response = await client.auth.signInWithPassword(
        email: email,
        password: password,
      );

      _snapshot = MobileSessionSnapshot.fromSession(
        response.session ?? client.auth.currentSession,
      );
      _syncLogContext();

      if (_snapshot.isAuthenticated && !_snapshot.isTrusted) {
        _authError = 'This account is missing required tenant or role claims.';
        await FileLogger.instance.error(
          'login rejected missing claims userId=${_snapshot.userId ?? 'unknown'}',
        );
        await client.auth.signOut();
        _snapshot = MobileSessionSnapshot.signedOut();
        _syncLogContext();
      } else {
        _authError = null;
        await FileLogger.instance.api(
          'login success userId=${_snapshot.userId ?? 'unknown'}',
        );
      }

      notifyListeners();
      return _authError;
    } on AuthException {
      _authError = 'Invalid email or password.';
      await FileLogger.instance.api(
        'login failed invalid credentials email=$trimmedEmail',
      );
      notifyListeners();
      return _authError;
    } catch (e) {
      _authError = 'Connection error. Check your internet and try again.';
      await FileLogger.instance.error(
        'login connection failure email=$trimmedEmail',
        error: e,
      );
      notifyListeners();
      return _authError;
    }
  }

  Future<void> signOut() async {
    final client = _client;
    _authError = null;
    if (client != null) {
      try {
        await client.auth.signOut();
      } catch (_) {}
    }
    _snapshot = MobileSessionSnapshot.signedOut();
    _syncLogContext();
    notifyListeners();
  }

  void clearAuthError() {
    if (_authError == null) {
      return;
    }
    _authError = null;
    notifyListeners();
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }
}

String? _stringOrNull(Object? value) {
  if (value is! String) {
    return null;
  }
  final trimmed = value.trim();
  return trimmed.isEmpty ? null : trimmed;
}
