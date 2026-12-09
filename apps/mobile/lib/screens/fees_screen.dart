import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/env.dart';
import '../services/financial_api.dart';
import '../widgets/app_nav.dart';

class FeesScreen extends StatefulWidget {
  const FeesScreen({super.key});

  @override
  State<FeesScreen> createState() => _FeesScreenState();
}

class _FeesScreenState extends State<FeesScreen> {
  bool _loading = true;
  bool _isDemo = false;
  String? _cancelingId;
  List<_FeeLedger> _ledgers = [];
  late final FinancialApi _feeApi;

  @override
  void initState() {
    super.initState();
    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _feeApi = FinancialApi(baseUrl: apiBase);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _load();
    });
  }

  Future<void> _cancelFee(_FeeLedger ledger) async {
    if (_isDemo) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: cancellation not saved')),
      );
      return;
    }

    setState(() => _cancelingId = ledger.id);
    try {
      final result = await _feeApi.cancelFee(ledger.id);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result.duplicate ? 'Fee already cancelled' : 'Fee cancelled',
          ),
        ),
      );
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Cancel failed: $e')));
    } finally {
      if (mounted) setState(() => _cancelingId = null);
    }
  }

  bool _canCancel(_FeeLedger ledger) {
    return ledger.status != 'cancelled' && ledger.paidAmount <= 0;
  }

  Color _statusTextColor(String status) {
    switch (status) {
      case 'paid':
        return Colors.green.shade700;
      case 'partial':
        return Colors.orange.shade800;
      case 'overdue':
        return Colors.red.shade700;
      case 'cancelled':
        return Colors.grey.shade700;
      default:
        return Colors.blueGrey.shade700;
    }
  }

  Color _statusBackgroundColor(String status) {
    switch (status) {
      case 'paid':
        return Colors.green.shade50;
      case 'partial':
        return Colors.orange.shade50;
      case 'overdue':
        return Colors.red.shade50;
      case 'cancelled':
        return Colors.grey.shade300;
      default:
        return Colors.blueGrey.shade50;
    }
  }

  String _statusLabel(String status) {
    switch (status) {
      case 'paid':
        return 'Paid';
      case 'partial':
        return 'Partial';
      case 'overdue':
        return 'Overdue';
      case 'cancelled':
        return 'Cancelled';
      default:
        return 'Pending';
    }
  }

  Future<void> _load() async {
    if (_isDemo) {
      setState(() {
        _ledgers = _demoLedgers;
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final data = await supabase
          .from('fee_ledgers')
          .select(
            'id, fee_type, amount, paid_amount, status, due_date, student_id, student:profiles!fee_ledgers_tenant_id_student_id_fkey(full_name)',
          )
          .order('created_at', ascending: false);

      final rows =
          (data as List)
              .map(
                (e) => _FeeLedger(
                  id: e['id'] as String,
                  studentName:
                      ((e['student'] as Map<String, dynamic>?)?['full_name']
                          as String?) ??
                      'Unknown',
                  feeType: (e['fee_type'] as String?) ?? '',
                  amount: ((e['amount'] as num?) ?? 0).toDouble(),
                  paidAmount: ((e['paid_amount'] as num?) ?? 0).toDouble(),
                  status: (e['status'] as String?) ?? 'pending',
                  dueDate: (e['due_date'] as String?) ?? '',
                ),
              )
              .toList();

      if (!mounted) return;
      setState(() {
        _ledgers = rows;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final demoQ = _isDemo ? '?demo=true' : '';
    final total = _ledgers.fold<double>(0, (sum, e) => sum + e.amount);
    final collected = _ledgers.fold<double>(0, (sum, e) => sum + e.paidAmount);

    return Scaffold(
      appBar: AppBar(title: const Text('Fees')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => context.push('/fees/new$demoQ'),
        icon: const Icon(Icons.add),
        label: const Text('Create Fee'),
      ),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                onRefresh: _load,
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: _MetricCard(
                            label: 'Demand',
                            value: 'INR ${total.toStringAsFixed(0)}',
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _MetricCard(
                            label: 'Collected',
                            value: 'INR ${collected.toStringAsFixed(0)}',
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    ..._ledgers.map(
                      (f) => Card(
                        child: ListTile(
                          title: Text(f.studentName),
                          subtitle: Text('${f.feeType} • Due ${f.dueDate}'),
                          trailing: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                'INR ${f.amount.toStringAsFixed(0)}',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: _statusBackgroundColor(f.status),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  _statusLabel(f.status),
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: _statusTextColor(f.status),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          onTap:
                              f.status == 'cancelled'
                                  ? null
                                  : () => context.push(
                                    '/fees/${f.id}/collect$demoQ',
                                  ),
                          onLongPress:
                              _canCancel(f) && _cancelingId != f.id
                                  ? () => _cancelFee(f)
                                  : null,
                        ),
                      ),
                    ),
                    if (_ledgers.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text(
                          'Long press a pending fee with no payments to cancel it.',
                          style: TextStyle(
                            fontSize: 12,
                            color: Colors.grey.shade600,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
      bottomNavigationBar: AppNav(selectedIndex: 4, isDemo: _isDemo),
    );
  }
}

class _MetricCard extends StatelessWidget {
  final String label;
  final String value;
  const _MetricCard({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.grey.shade200),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: TextStyle(color: Colors.grey[600], fontSize: 12)),
          const SizedBox(height: 6),
          Text(value, style: const TextStyle(fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

class _FeeLedger {
  final String id;
  final String studentName;
  final String feeType;
  final double amount;
  final double paidAmount;
  final String status;
  final String dueDate;

  _FeeLedger({
    required this.id,
    required this.studentName,
    required this.feeType,
    required this.amount,
    required this.paidAmount,
    required this.status,
    required this.dueDate,
  });
}

final _demoLedgers = <_FeeLedger>[
  _FeeLedger(
    id: 'demo-fl1',
    studentName: 'Aarav Sharma',
    feeType: 'tuition',
    amount: 45000,
    paidAmount: 45000,
    status: 'paid',
    dueDate: '2026-03-31',
  ),
  _FeeLedger(
    id: 'demo-fl2',
    studentName: 'Ananya Patel',
    feeType: 'tuition',
    amount: 48000,
    paidAmount: 24000,
    status: 'partial',
    dueDate: '2026-03-31',
  ),
  _FeeLedger(
    id: 'demo-fl3',
    studentName: 'Ishaan Reddy',
    feeType: 'transport',
    amount: 12000,
    paidAmount: 0,
    status: 'pending',
    dueDate: '2026-03-31',
  ),
  _FeeLedger(
    id: 'demo-fl4',
    studentName: 'Diya Gupta',
    feeType: 'exam',
    amount: 5000,
    paidAmount: 0,
    status: 'cancelled',
    dueDate: '2026-03-15',
  ),
];
