import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../services/attendance_write_service.dart';
import '../services/offline_attendance_db.dart';
import '../widgets/app_nav.dart';

class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});

  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> {
  final MobileScannerController _scanCtrl = MobileScannerController();
  final _offlineDb = OfflineAttendanceDb.instance;
  final AttendanceWriteService _writeService = const AttendanceWriteService();
  bool _isDemo = false;
  bool _processing = false;
  bool _isOffline = false;
  int _pendingOffline = 0;
  int _failedOffline = 0;
  bool _loadingClasses = true;
  String? _selectedClassId;
  final List<_ClassOption> _classes = [];
  final List<_ScanResult> _results = [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _loadInitialState();
    });
  }

  Future<void> _loadInitialState() async {
    await _checkConnectivity();
    if (_isDemo) {
      if (mounted) {
        setState(() => _loadingClasses = false);
      }
      return;
    }

    await _loadClasses();
  }

  Future<void> _checkConnectivity() async {
    final online = await _offlineDb.isOnline();
    final counts = await _offlineDb.getQueueStatusCounts();
    if (mounted) {
      setState(() {
        _isOffline = !online;
        _pendingOffline = counts.pending + counts.retrying + counts.failed;
        _failedOffline = counts.failed;
      });
    }
  }

  Future<void> _loadClasses() async {
    try {
      final supabase = Supabase.instance.client;
      final rows = await supabase
          .from('classes')
          .select('id, name, section')
          .filter('deleted_at', 'is', null)
          .order('name')
          .order('section');

      final mapped =
          (rows as List)
              .map((row) => Map<String, dynamic>.from(row as Map))
              .map(
                (row) => _ClassOption(
                  id: row['id'] as String,
                  label: [
                    (row['name'] as String?) ?? '',
                    (row['section'] as String?) ?? '',
                  ].where((value) => value.trim().isNotEmpty).join(' - '),
                ),
              )
              .toList();

      if (!mounted) return;
      setState(() {
        _classes
          ..clear()
          ..addAll(mapped);
        _selectedClassId = mapped.isNotEmpty ? mapped.first.id : null;
        _loadingClasses = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loadingClasses = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Unable to load classes for attendance')),
      );
    }
  }

  Future<void> _syncNow() async {
    final synced = await _offlineDb.syncToSupabase();
    if (!mounted) return;

    await _checkConnectivity();
    if (!mounted) return;

    if (synced > 0) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Synced $synced offline records')));
    }
  }

  Future<void> _retryFailedNow() async {
    await _offlineDb.retryFailedNow();
    await _syncNow();
  }

  Future<void> _discardFailed() async {
    final removed = await _offlineDb.discardFailedItems();
    await _checkConnectivity();
    if (!mounted) return;
    if (removed > 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Discarded $removed blocked offline records')),
      );
    }
  }

  @override
  void dispose() {
    _scanCtrl.dispose();
    super.dispose();
  }

  Future<void> _onDetect(BarcodeCapture capture) async {
    if (_processing) return;
    final barcode = capture.barcodes.firstOrNull;
    if (barcode == null || barcode.rawValue == null) return;

    final code = barcode.rawValue!;

    // Skip if already scanned this session
    if (_results.any((r) => r.qrCode == code)) return;

    setState(() => _processing = true);

    if (_isDemo) {
      // Simulate a successful scan in demo mode
      await Future.delayed(const Duration(milliseconds: 500));
      if (mounted) {
        setState(() {
          _results.insert(
            0,
            _ScanResult(
              qrCode: code,
              studentName: 'Demo Student (${_results.length + 1})',
              success: true,
              time: TimeOfDay.now().format(context),
            ),
          );
          _processing = false;
        });
      }
      return;
    }

    try {
      final classId = _selectedClassId;
      if (classId == null || classId.isEmpty) {
        _addResult(code, 'Select a class before scanning', false);
        return;
      }

      final now = DateTime.now();
      final request = AttendanceWriteRequest(
        classId: classId,
        sessionDate: now.toIso8601String().split('T').first,
        sessionType: 'regular',
        qrHash: code,
        statusCode: 'P',
        recordedAt: now,
        idempotencyKey: AttendanceIdempotency.generateKey(),
      );
      final result = await _writeService.submitByQr(request);

      if (result.success) {
        _addResult(code, result.studentName ?? 'Attendance recorded', true);
        await _checkConnectivity();
        return;
      }

      final online = await _offlineDb.isOnline();
      if (!online || result.code == 'network_error') {
        await _offlineDb.enqueueAttendanceForRetry(
          request,
          lastError: result.error,
        );
        _addResult(
          code,
          'Saved offline — will sync later',
          true,
          offline: true,
        );
        await _checkConnectivity();
        return;
      }

      _addResult(code, result.error ?? 'Unable to submit attendance', false);
    } catch (e) {
      final online = await _offlineDb.isOnline();
      if (!online) {
        final now = DateTime.now();
        await _offlineDb.enqueueAttendanceForRetry(
          AttendanceWriteRequest(
            classId: _selectedClassId ?? '',
            sessionDate: now.toIso8601String().split('T').first,
            sessionType: 'regular',
            qrHash: code,
            statusCode: 'P',
            recordedAt: now,
            idempotencyKey: AttendanceIdempotency.generateKey(),
          ),
          lastError: e.toString(),
        );
        _addResult(
          code,
          'Saved offline — will sync later',
          true,
          offline: true,
        );
        await _checkConnectivity();
      } else {
        _addResult(code, e.toString(), false);
      }
    }
  }

  void _addResult(
    String qr,
    String name,
    bool success, {
    bool offline = false,
  }) {
    if (!mounted) return;
    setState(() {
      _results.insert(
        0,
        _ScanResult(
          qrCode: qr,
          studentName: name,
          success: success,
          time: TimeOfDay.now().format(context),
          offline: offline,
        ),
      );
      _processing = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Mark Attendance'),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed:
              () => context.go('/dashboard${_isDemo ? "?demo=true" : ""}'),
        ),
        actions: [
          if (_pendingOffline > 0 && !_isOffline)
            TextButton.icon(
              onPressed: _syncNow,
              icon: const Icon(
                Icons.cloud_upload_rounded,
                color: Colors.white,
                size: 18,
              ),
              label: Text(
                'Sync $_pendingOffline',
                style: const TextStyle(color: Colors.white, fontSize: 12),
              ),
            ),
        ],
      ),
      body: Column(
        children: [
          if (_loadingClasses) const LinearProgressIndicator(minHeight: 2),
          if (_isDemo)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              color: Colors.amber.shade50,
              child: Text(
                'Demo mode — scan any QR code to simulate attendance',
                style: TextStyle(color: Colors.amber.shade800, fontSize: 12),
                textAlign: TextAlign.center,
              ),
            ),
          if (!_isDemo)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: DropdownButtonFormField<String>(
                value: _selectedClassId,
                decoration: const InputDecoration(
                  labelText: 'Attendance Class',
                ),
                items:
                    _classes
                        .map(
                          (item) => DropdownMenuItem<String>(
                            value: item.id,
                            child: Text(item.label),
                          ),
                        )
                        .toList(),
                onChanged:
                    _loadingClasses
                        ? null
                        : (value) => setState(() => _selectedClassId = value),
              ),
            ),
          if (_failedOffline > 0)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              color: Colors.red.shade50,
              child: Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    '$_failedOffline blocked scans need action',
                    style: TextStyle(color: Colors.red.shade800, fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                  TextButton(
                    onPressed: _retryFailedNow,
                    child: const Text('Retry Now'),
                  ),
                  TextButton(
                    onPressed: _discardFailed,
                    child: const Text('Discard'),
                  ),
                  TextButton(
                    onPressed: () => context.go('/login'),
                    child: const Text('Sign In'),
                  ),
                ],
              ),
            ),
          if (_isOffline)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              color: Colors.orange.shade50,
              child: Row(
                children: [
                  Icon(
                    Icons.cloud_off_rounded,
                    size: 16,
                    color: Colors.orange.shade800,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Offline mode — scans will be saved and synced later',
                      style: TextStyle(
                        color: Colors.orange.shade800,
                        fontSize: 12,
                      ),
                    ),
                  ),
                ],
              ),
            ),

          // Scanner viewport
          SizedBox(
            height: 280,
            child: Stack(
              children: [
                MobileScanner(controller: _scanCtrl, onDetect: _onDetect),
                // Overlay frame
                Center(
                  child: Container(
                    width: 220,
                    height: 220,
                    decoration: BoxDecoration(
                      border: Border.all(color: Colors.white, width: 2),
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ),
                ),
                if (_processing)
                  Container(
                    color: Colors.black26,
                    child: const Center(
                      child: CircularProgressIndicator(color: Colors.white),
                    ),
                  ),
              ],
            ),
          ),

          // Results list
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: Row(
              children: [
                Text(
                  'Scanned (${_results.length})',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const Spacer(),
                if (_results.isNotEmpty)
                  TextButton(
                    onPressed: () => setState(() => _results.clear()),
                    child: const Text('Clear'),
                  ),
              ],
            ),
          ),

          Expanded(
            child:
                _results.isEmpty
                    ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.qr_code_2_rounded,
                            size: 48,
                            color: Colors.grey[300],
                          ),
                          const SizedBox(height: 12),
                          Text(
                            'Point camera at a student QR code',
                            style: TextStyle(color: Colors.grey[500]),
                          ),
                        ],
                      ),
                    )
                    : ListView.separated(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      itemCount: _results.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 8),
                      itemBuilder: (_, i) {
                        final r = _results[i];
                        return Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color:
                                  r.success
                                      ? Colors.green.shade200
                                      : Colors.red.shade200,
                            ),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                r.success
                                    ? Icons.check_circle_rounded
                                    : Icons.error_rounded,
                                color: r.success ? Colors.green : Colors.red,
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      r.studentName,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                    Text(
                                      r.time,
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: Colors.grey[500],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        );
                      },
                    ),
          ),
        ],
      ),
      bottomNavigationBar: AppNav(selectedIndex: 1, isDemo: _isDemo),
    );
  }
}

class _ScanResult {
  final String qrCode;
  final String studentName;
  final bool success;
  final String time;
  final bool offline;

  _ScanResult({
    required this.qrCode,
    required this.studentName,
    required this.success,
    required this.time,
    this.offline = false,
  });
}

class _ClassOption {
  const _ClassOption({required this.id, required this.label});

  final String id;
  final String label;
}
