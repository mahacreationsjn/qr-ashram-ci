import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/env.dart';
import '../services/financial_api.dart';

String _generateIdempotencyKey() {
  return 'mobile-fee-create-${DateTime.now().microsecondsSinceEpoch}';
}

class FeeFormScreen extends StatefulWidget {
  const FeeFormScreen({super.key});

  @override
  State<FeeFormScreen> createState() => _FeeFormScreenState();
}

class _FeeFormScreenState extends State<FeeFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _amountCtrl = TextEditingController();
  final _yearCtrl = TextEditingController(text: '2025-26');
  String _feeType = 'Tuition';
  String? _studentId;
  bool _loading = true;
  bool _saving = false;
  bool _isDemo = false;
  List<Map<String, String>> _students = [];
  late final FinancialApi _feeApi;

  @override
  void initState() {
    super.initState();
    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _feeApi = FinancialApi(baseUrl: apiBase);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _loadStudents();
    });
  }

  Future<void> _loadStudents() async {
    if (_isDemo) {
      setState(() {
        _students = [
          {'id': 'demo-s1', 'name': 'Aarav Sharma'},
          {'id': 'demo-s2', 'name': 'Ananya Patel'},
        ];
        _studentId = _students.first['id'];
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final rows = await supabase
          .from('profiles')
          .select('id, full_name')
          .eq('role', 'student')
          .filter('deleted_at', 'is', null)
          .order('full_name');

      final mapped =
          (rows as List)
              .map(
                (e) => {
                  'id': e['id'] as String,
                  'name': (e['full_name'] as String?) ?? 'Unknown',
                },
              )
              .toList();

      if (!mounted) return;
      setState(() {
        _students = mapped;
        _studentId = mapped.isNotEmpty ? mapped.first['id'] : null;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    if (_studentId == null) return;

    if (_isDemo) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: fee entry not saved')),
      );
      return;
    }

    setState(() => _saving = true);
    try {
      final result = await _feeApi.createFee(
        CreateFeeRequest(
          studentId: _studentId!,
          feeType: _feeType,
          amount: double.parse(_amountCtrl.text.trim()),
          dueDate: DateTime.now().add(const Duration(days: 30)),
          academicYear: _yearCtrl.text.trim(),
        ),
        idempotencyKey: _generateIdempotencyKey(),
      );

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result.duplicate ? 'Duplicate fee ignored' : 'Fee entry created',
          ),
        ),
      );
      context.go('/fees');
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Save failed: $e')));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _amountCtrl.dispose();
    _yearCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Create Fee Entry')),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : Padding(
                padding: const EdgeInsets.all(16),
                child: Form(
                  key: _formKey,
                  child: ListView(
                    children: [
                      DropdownButtonFormField<String>(
                        value: _studentId,
                        decoration: const InputDecoration(labelText: 'Student'),
                        items:
                            _students
                                .map(
                                  (s) => DropdownMenuItem(
                                    value: s['id'],
                                    child: Text(s['name']!),
                                  ),
                                )
                                .toList(),
                        onChanged: (v) => setState(() => _studentId = v),
                        validator: (v) => v == null ? 'Select student' : null,
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        value: _feeType,
                        decoration: const InputDecoration(
                          labelText: 'Fee Type',
                        ),
                        items: const [
                          DropdownMenuItem(
                            value: 'Tuition',
                            child: Text('Tuition'),
                          ),
                          DropdownMenuItem(
                            value: 'Transport',
                            child: Text('Transport'),
                          ),
                          DropdownMenuItem(value: 'Exam', child: Text('Exam')),
                          DropdownMenuItem(
                            value: 'Lab Fee',
                            child: Text('Lab Fee'),
                          ),
                        ],
                        onChanged:
                            (v) => setState(() => _feeType = v ?? 'Tuition'),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _amountCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: 'Amount (INR)',
                        ),
                        validator:
                            (v) =>
                                (v == null || double.tryParse(v) == null)
                                    ? 'Enter valid amount'
                                    : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _yearCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Academic Year',
                        ),
                        validator:
                            (v) =>
                                (v == null || v.trim().isEmpty)
                                    ? 'Academic year required'
                                    : null,
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton(
                        onPressed: _saving ? null : _save,
                        child: Text(_saving ? 'Saving...' : 'Create Fee Entry'),
                      ),
                    ],
                  ),
                ),
              ),
    );
  }
}
