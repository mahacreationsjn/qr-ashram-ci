import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../widgets/app_nav.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  bool _loading = true;
  bool _isDemo = false;

  int _totalStudents = 0;
  int _attendanceToday = 0;
  int _pendingFees = 0;
  int _staffCount = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _loadData();
    });
  }

  Future<void> _loadData() async {
    if (_isDemo) {
      // Sample data for demo mode
      setState(() {
        _totalStudents = 248;
        _attendanceToday = 212;
        _pendingFees = 37;
        _staffCount = 24;
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final students =
          await supabase.from('profiles').select('id').eq('role', 'student').count(CountOption.exact);
      final staff =
          await supabase.from('profiles').select('id').neq('role', 'student').neq('role', 'parent').count(CountOption.exact);
      final fees = await supabase
          .from('fee_ledgers')
          .select('id')
          .or('status.eq.pending,status.eq.overdue')
          .count(CountOption.exact);

      if (mounted) {
        setState(() {
          _totalStudents = students.count;
          _staffCount = staff.count;
          _pendingFees = fees.count;
          _attendanceToday = 0; // Will be fetched from attendance_sessions
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _signOut() async {
    try {
      await Supabase.instance.client.auth.signOut();
    } catch (_) {}
    if (mounted) context.go('/login');
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: const Text('QR Ashram'),
        actions: [
          IconButton(
            icon: const Icon(Icons.logout),
            tooltip: _isDemo ? 'Exit Demo' : 'Sign Out',
            onPressed: () {
              if (_isDemo) {
                context.go('/login');
              } else {
                _signOut();
              }
            },
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadData,
              child: ListView(
                padding: const EdgeInsets.all(20),
                children: [
                  if (_isDemo)
                    Container(
                      margin: const EdgeInsets.only(bottom: 16),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.amber.shade50,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: Colors.amber.shade200),
                      ),
                      child: Row(children: [
                        Icon(Icons.info_outline,
                            size: 18, color: Colors.amber.shade800),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Demo mode — viewing sample data',
                            style: TextStyle(
                                color: Colors.amber.shade800, fontSize: 13),
                          ),
                        ),
                      ]),
                    ),

                  Text('Dashboard',
                      style: Theme.of(context).textTheme.headlineLarge),
                  const SizedBox(height: 4),
                  Text('Green Valley Academy',
                      style: TextStyle(color: Colors.grey[600])),
                  const SizedBox(height: 24),

                  // KPI cards — 2x2 grid
                  GridView.count(
                    crossAxisCount: 2,
                    mainAxisSpacing: 16,
                    crossAxisSpacing: 16,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    children: [
                      _KpiCard(
                        icon: Icons.people_alt_rounded,
                        label: 'Total Students',
                        value: _totalStudents.toString(),
                        color: cs.primary,
                      ),
                      _KpiCard(
                        icon: Icons.check_circle_rounded,
                        label: 'Attendance Today',
                        value: _attendanceToday.toString(),
                        color: Colors.green,
                      ),
                      _KpiCard(
                        icon: Icons.receipt_long_rounded,
                        label: 'Pending Fees',
                        value: _pendingFees.toString(),
                        color: Colors.red.shade600,
                      ),
                      _KpiCard(
                        icon: Icons.badge_rounded,
                        label: 'Staff Count',
                        value: _staffCount.toString(),
                        color: cs.secondary,
                      ),
                    ],
                  ),
                  const SizedBox(height: 32),

                  // Quick actions
                  Text('Quick Actions',
                      style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 12),
                  _ActionTile(
                    icon: Icons.qr_code_scanner_rounded,
                    label: 'Mark Attendance',
                    subtitle: 'Scan student QR code',
                    onTap: () => context.go('/attendance${_isDemo ? "?demo=true" : ""}'),
                  ),
                  const SizedBox(height: 8),
                  _ActionTile(
                    icon: Icons.people_alt_rounded,
                    label: 'View Students',
                    subtitle: 'Browse class lists',
                    onTap: () => context.go('/students${_isDemo ? "?demo=true" : ""}'),
                  ),
                  const SizedBox(height: 8),
                  _ActionTile(
                    icon: Icons.badge_rounded,
                    label: 'Manage Staff',
                    subtitle: 'Directory and assignments',
                    onTap: () => context.go('/staff${_isDemo ? "?demo=true" : ""}'),
                  ),
                  const SizedBox(height: 8),
                  _ActionTile(
                    icon: Icons.receipt_long_rounded,
                    label: 'Track Fees',
                    subtitle: 'Ledgers and collections',
                    onTap: () => context.go('/fees${_isDemo ? "?demo=true" : ""}'),
                  ),
                  const SizedBox(height: 8),
                  _ActionTile(
                    icon: Icons.campaign_rounded,
                    label: 'Parent Communication',
                    subtitle: 'Send notices and updates',
                    onTap: () => context.go('/parents${_isDemo ? "?demo=true" : ""}'),
                  ),
                  const SizedBox(height: 8),
                  _ActionTile(
                    icon: Icons.bar_chart_rounded,
                    label: 'Reports',
                    subtitle: 'Enrollment, fees, and communications',
                    onTap: () => context.go('/reports${_isDemo ? "?demo=true" : ""}'),
                  ),
                ],
              ),
            ),
      bottomNavigationBar: AppNav(selectedIndex: 0, isDemo: _isDemo),
    );
  }
}

class _KpiCard extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;
  final Color color;

  const _KpiCard({
    required this.icon,
    required this.label,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.05),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(icon, size: 28, color: color),
          const SizedBox(height: 12),
          Text(value,
              style: TextStyle(
                  fontSize: 28, fontWeight: FontWeight.bold, color: color)),
          const SizedBox(height: 4),
          Text(label,
              style: TextStyle(fontSize: 12, color: Colors.grey[600])),
        ],
      ),
    );
  }
}

class _ActionTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final String subtitle;
  final VoidCallback onTap;

  const _ActionTile({
    required this.icon,
    required this.label,
    required this.subtitle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: Colors.grey.shade200),
      ),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: Theme.of(context).colorScheme.primary.withValues(alpha: 0.1),
          child: Icon(icon, color: Theme.of(context).colorScheme.primary),
        ),
        title: Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(subtitle),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      ),
    );
  }
}
