import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../widgets/app_nav.dart';

class ReportsScreen extends StatefulWidget {
  const ReportsScreen({super.key});

  @override
  State<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends State<ReportsScreen> {
  bool _loading = true;
  bool _isDemo = false;
  int _totalStudents = 0;
  int _totalStaff = 0;
  int _pendingFees = 0;
  int _sentComms = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _load();
    });
  }

  Future<void> _load() async {
    if (_isDemo) {
      setState(() {
        _totalStudents = 248;
        _totalStaff = 24;
        _pendingFees = 37;
        _sentComms = 94;
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final students = await supabase.from('profiles').select('id').eq('role', 'student').count(CountOption.exact);
      final staff = await supabase.from('profiles').select('id').inFilter('role', ['teacher', 'staff', 'school_admin']).count(CountOption.exact);
      final fees = await supabase.from('fee_ledgers').select('id').or('status.eq.pending,status.eq.overdue').count(CountOption.exact);
      final comms = await supabase.from('communications').select('id').eq('status', 'sent').count(CountOption.exact);

      if (!mounted) return;
      setState(() {
        _totalStudents = students.count;
        _totalStaff = staff.count;
        _pendingFees = fees.count;
        _sentComms = comms.count;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Reports')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  _ReportTile(title: 'Enrollment', value: _totalStudents.toString(), subtitle: 'Total students'),
                  _ReportTile(title: 'Staffing', value: _totalStaff.toString(), subtitle: 'Active staff members'),
                  _ReportTile(title: 'Fee Dues', value: _pendingFees.toString(), subtitle: 'Pending or overdue ledgers'),
                  _ReportTile(title: 'Communications', value: _sentComms.toString(), subtitle: 'Messages sent'),
                  const SizedBox(height: 8),
                  Text('Detailed charts and exports can be added in next increment.',
                      style: TextStyle(color: Colors.grey[600], fontSize: 12)),
                ],
              ),
            ),
      bottomNavigationBar: AppNav(selectedIndex: 4, isDemo: _isDemo),
    );
  }
}

class _ReportTile extends StatelessWidget {
  final String title;
  final String value;
  final String subtitle;

  const _ReportTile({required this.title, required this.value, required this.subtitle});

  @override
  Widget build(BuildContext context) {
    return Card(
      child: ListTile(
        title: Text(title),
        subtitle: Text(subtitle),
        trailing: Text(value, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
      ),
    );
  }
}
