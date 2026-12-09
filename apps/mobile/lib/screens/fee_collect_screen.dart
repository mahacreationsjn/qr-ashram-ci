import 'package:flutter/material.dart';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/env.dart';
import '../services/financial_api.dart';

String _generateIdempotencyKey() {
  final random = Random.secure().nextInt(1 << 32).toRadixString(16);
  return 'mobile-fee-${DateTime.now().microsecondsSinceEpoch}-$random';
}

class FeeCollectScreen extends StatefulWidget {
  final String ledgerId;
  const FeeCollectScreen({super.key, required this.ledgerId});

  @override
  State<FeeCollectScreen> createState() => _FeeCollectScreenState();
}

class _FeeCollectScreenState extends State<FeeCollectScreen> {
  final _amountCtrl = TextEditingController();
  bool _loading = true;
  bool _saving = false;
  bool _isDemo = false;
  String _studentName = 'Student';
  String _status = 'pending';
  double _balance = 0;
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

  Future<void> _load() async {
    if (_isDemo) {
      setState(() {
        _studentName = 'Demo Student';
        _balance = 12000;
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final row =
          await supabase
              .from('fee_ledgers')
              .select(
                'amount, paid_amount, status, student_id, student:profiles!fee_ledgers_tenant_id_student_id_fkey(full_name)',
              )
              .eq('id', widget.ledgerId)
              .single();

      final amount = ((row['amount'] as num?) ?? 0).toDouble();
      final paid = ((row['paid_amount'] as num?) ?? 0).toDouble();

      if (!mounted) return;
      setState(() {
        _studentName =
            ((row['student'] as Map<String, dynamic>?)?['full_name']
                as String?) ??
            'Student';
        _status = (row['status'] as String?) ?? 'pending';
        _balance = amount - paid;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  Future<void> _collect() async {
    final amount = double.tryParse(_amountCtrl.text.trim());
    if (amount == null || amount <= 0) return;
    if (_status == 'cancelled') return;

    if (_isDemo) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: payment not saved')),
      );
      return;
    }

    setState(() => _saving = true);
    try {
      final result = await _feeApi.recordPayment(
        RecordPaymentRequest(
          ledgerId: widget.ledgerId,
          amount: amount,
          paymentMethod: 'cash',
          transactionRef: 'MOBILE-${DateTime.now().millisecondsSinceEpoch}',
          idempotencyKey: _generateIdempotencyKey(),
        ),
      );

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result.duplicate ? 'Duplicate payment ignored' : 'Payment recorded',
          ),
        ),
      );
      context.go('/fees');
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Payment failed: $e')));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _amountCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Collect Payment')),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : Padding(
                padding: const EdgeInsets.all(16),
                child: ListView(
                  children: [
                    Text(
                      _studentName,
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 8),
                    Text('Status: ${_status.toUpperCase()}'),
                    const SizedBox(height: 4),
                    Text('Outstanding: INR ${_balance.toStringAsFixed(0)}'),
                    if (_status == 'cancelled') ...[
                      const SizedBox(height: 12),
                      const Text(
                        'Cancelled fees cannot receive payments.',
                        style: TextStyle(color: Colors.redAccent),
                      ),
                    ],
                    const SizedBox(height: 16),
                    TextField(
                      controller: _amountCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Amount to collect (INR)',
                      ),
                    ),
                    const SizedBox(height: 20),
                    ElevatedButton(
                      onPressed:
                          _saving || _status == 'cancelled' ? null : _collect,
                      child: Text(_saving ? 'Saving...' : 'Collect Payment'),
                    ),
                  ],
                ),
              ),
    );
  }
}
