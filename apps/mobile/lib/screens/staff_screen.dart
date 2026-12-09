import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../widgets/app_nav.dart';

class StaffScreen extends StatefulWidget {
  const StaffScreen({super.key});

  @override
  State<StaffScreen> createState() => _StaffScreenState();
}

class _StaffScreenState extends State<StaffScreen> {
  bool _loading = true;
  bool _isDemo = false;
  String _search = '';
  final _searchCtrl = TextEditingController();
  List<_Staff> _staff = [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _loadStaff();
    });
  }

  Future<void> _loadStaff() async {
    if (_isDemo) {
      setState(() {
        _staff = _demoStaff;
        _loading = false;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final profiles = await supabase
          .from('profiles')
          .select('id, full_name, contact_phone, role, status')
          .inFilter('role', ['teacher', 'staff', 'school_admin'])
          .order('full_name');

      final ids = (profiles as List).map((e) => e['id'] as String).toList();
      final extensions = ids.isEmpty
          ? <Map<String, dynamic>>[]
          : (await supabase
                  .from('staff_extensions')
                  .select('profile_id, designation, department')
                  .inFilter('profile_id', ids) as List)
              .cast<Map<String, dynamic>>();

      final extById = <String, Map<String, dynamic>>{};
      for (final e in extensions) {
        extById[e['profile_id'] as String] = e;
      }

      final loaded = (profiles)
          .map((row) {
            final ext = extById[row['id'] as String];
            return _Staff(
              id: row['id'] as String,
              name: row['full_name'] as String? ?? 'Unknown',
              role: row['role'] as String? ?? '',
              status: row['status'] as String? ?? 'ACTIVE',
              phone: row['contact_phone'] as String? ?? '',
              designation: ext?['designation'] as String? ?? '',
              department: ext?['department'] as String? ?? '',
            );
          })
          .toList()
          .cast<_Staff>();

      if (!mounted) return;
      setState(() {
        _staff = loaded;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  List<_Staff> get _filtered => _staff.where((s) {
        final q = _search.toLowerCase();
        return q.isEmpty ||
            s.name.toLowerCase().contains(q) ||
            s.designation.toLowerCase().contains(q) ||
            s.department.toLowerCase().contains(q);
      }).toList();

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _filtered;
    final demoQ = _isDemo ? '?demo=true' : '';

    return Scaffold(
      appBar: AppBar(title: const Text('Staff')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => context.push('/staff/new$demoQ'),
        icon: const Icon(Icons.add),
        label: const Text('Add Staff'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadStaff,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  TextField(
                    controller: _searchCtrl,
                    decoration: InputDecoration(
                      hintText: 'Search staff by name/designation...',
                      prefixIcon: const Icon(Icons.search),
                      suffixIcon: _search.isEmpty
                          ? null
                          : IconButton(
                              icon: const Icon(Icons.clear),
                              onPressed: () {
                                _searchCtrl.clear();
                                setState(() => _search = '');
                              },
                            ),
                    ),
                    onChanged: (v) => setState(() => _search = v),
                  ),
                  const SizedBox(height: 12),
                  Text('${filtered.length} staff members', style: TextStyle(color: Colors.grey[600])),
                  const SizedBox(height: 8),
                  if (filtered.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 64),
                      child: Center(child: Text('No staff found')),
                    )
                  else
                    ...filtered.map((s) => Card(
                          child: ListTile(
                            title: Text(s.name),
                            subtitle: Text('${s.designation.isEmpty ? 'No designation' : s.designation} • ${s.department.isEmpty ? 'No department' : s.department}'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => context.push('/staff/${s.id}/edit$demoQ'),
                          ),
                        )),
                ],
              ),
            ),
      bottomNavigationBar: AppNav(selectedIndex: 3, isDemo: _isDemo),
    );
  }
}

class _Staff {
  final String id;
  final String name;
  final String role;
  final String status;
  final String phone;
  final String designation;
  final String department;

  _Staff({
    required this.id,
    required this.name,
    required this.role,
    required this.status,
    required this.phone,
    required this.designation,
    required this.department,
  });
}

final _demoStaff = <_Staff>[
  _Staff(id: 'demo-t1', name: 'Dr. Priya Mehta', role: 'school_admin', status: 'ACTIVE', phone: '9988776650', designation: 'Principal', department: 'Administration'),
  _Staff(id: 'demo-t2', name: 'Rajendra Kumar', role: 'teacher', status: 'ACTIVE', phone: '9988776651', designation: 'Senior Teacher', department: 'Mathematics'),
  _Staff(id: 'demo-t3', name: 'Sunita Deshmukh', role: 'teacher', status: 'ACTIVE', phone: '9988776652', designation: 'Teacher', department: 'Science'),
];
