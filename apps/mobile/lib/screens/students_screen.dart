import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../widgets/app_nav.dart';

class StudentsScreen extends StatefulWidget {
  const StudentsScreen({super.key});

  @override
  State<StudentsScreen> createState() => _StudentsScreenState();
}

class _StudentsScreenState extends State<StudentsScreen> {
  bool _loading = true;
  bool _isDemo = false;
  String? _error;
  String _searchQuery = '';
  String _selectedClass = 'All';

  List<_Student> _allStudents = [];
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _loadStudents();
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadStudents() async {
    if (mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    if (_isDemo) {
      setState(() {
        _allStudents = _demoStudents;
        _loading = false;
        _error = null;
      });
      return;
    }

    try {
      final supabase = Supabase.instance.client;
      final profiles = await supabase
          .from('profiles')
          .select('id, full_name, created_at')
          .eq('role', 'student')
          .isFilter('deleted_at', null)
          .order('created_at', ascending: false);

      final profileRows = (profiles as List)
          .map((row) => Map<String, dynamic>.from(row as Map))
          .toList();

      final studentIds = profileRows
          .map((row) => row['id'] as String)
          .toList(growable: false);

      final extRows = studentIds.isEmpty
          ? <Map<String, dynamic>>[]
          : ((await supabase
                      .from('student_extensions')
                      .select('profile_id, roll_number')
                      .inFilter('profile_id', studentIds) as List)
                  .map((row) => Map<String, dynamic>.from(row as Map))
                  .toList());

      final classRows = studentIds.isEmpty
          ? <Map<String, dynamic>>[]
          : ((await supabase
                      .from('class_students')
                      .select('student_profile_id, class_id, classes(name, section)')
                      .inFilter('student_profile_id', studentIds) as List)
                  .map((row) => Map<String, dynamic>.from(row as Map))
                  .toList());

      final rollByStudent = <String, String>{};
      for (final row in extRows) {
        final id = row['profile_id'] as String?;
        if (id == null) continue;
        rollByStudent[id] = (row['roll_number'] as String?) ?? '';
      }

      final classByStudent = <String, String>{};
      for (final row in classRows) {
        final id = row['student_profile_id'] as String?;
        if (id == null) continue;
        final cls = row['classes'] as Map<String, dynamic>?;
        if (cls == null) continue;
        final name = (cls['name'] as String?)?.trim() ?? '';
        final section = (cls['section'] as String?)?.trim() ?? '';
        if (name.isEmpty && section.isEmpty) continue;
        classByStudent[id] = [name, section].where((v) => v.isNotEmpty).join('-');
      }

      if (mounted) {
        setState(() {
          _allStudents = profileRows
              .map((row) => _Student(
                    id: row['id'] as String,
                    name: row['full_name'] as String,
                    classSection: classByStudent[row['id'] as String] ?? 'N/A',
                    rollNumber: rollByStudent[row['id'] as String] ?? '',
                  ))
              .toList();
          _loading = false;
          _error = null;
        });
      }
    } catch (e, st) {
      debugPrint('Students query failed: $e');
      debugPrint('$st');
      if (mounted) {
        setState(() {
          _allStudents = [];
          _loading = false;
          _error = 'Students query failed';
        });
      }
    }
  }

  List<String> get _classes {
    final classes = _allStudents.map((s) => s.classSection).toSet().toList();
    classes.sort();
    return ['All', ...classes];
  }

  List<_Student> get _filteredStudents {
    return _allStudents.where((s) {
      final matchesClass = _selectedClass == 'All' || s.classSection == _selectedClass;
      final matchesSearch = _searchQuery.isEmpty ||
          s.name.toLowerCase().contains(_searchQuery.toLowerCase()) ||
          s.rollNumber.toLowerCase().contains(_searchQuery.toLowerCase());
      return matchesClass && matchesSearch;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final filtered = _filteredStudents;

    return Scaffold(
      appBar: AppBar(title: const Text('Students')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => context.push('/students/new${_isDemo ? "?demo=true" : ""}'),
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: const Text('Add Student'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                if (_isDemo)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    color: Colors.amber.shade50,
                    child: Text(
                      'Demo mode — viewing sample student data',
                      style: TextStyle(color: Colors.amber.shade800, fontSize: 12),
                      textAlign: TextAlign.center,
                    ),
                  ),

                if (_error != null)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.red.shade50,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: Colors.red.shade200),
                    ),
                    child: Text(
                      'Debug: $_error',
                      style: TextStyle(color: Colors.red.shade800, fontSize: 12),
                    ),
                  ),

                // Search bar
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                  child: TextField(
                    controller: _searchCtrl,
                    decoration: InputDecoration(
                      hintText: 'Search by name or roll number...',
                      prefixIcon: const Icon(Icons.search_rounded),
                      suffixIcon: _searchQuery.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.clear),
                              onPressed: () {
                                _searchCtrl.clear();
                                setState(() => _searchQuery = '');
                              },
                            )
                          : null,
                    ),
                    onChanged: (v) => setState(() => _searchQuery = v),
                  ),
                ),

                // Class filter chips
                SizedBox(
                  height: 48,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    itemCount: _classes.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (_, i) {
                      final cls = _classes[i];
                      final selected = cls == _selectedClass;
                      return FilterChip(
                        label: Text(cls),
                        selected: selected,
                        selectedColor: cs.primary.withValues(alpha: 0.15),
                        checkmarkColor: cs.primary,
                        onSelected: (_) => setState(() => _selectedClass = cls),
                      );
                    },
                  ),
                ),

                // Result count
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      '${filtered.length} student${filtered.length == 1 ? '' : 's'}',
                      style: TextStyle(color: Colors.grey[600], fontSize: 13),
                    ),
                  ),
                ),

                // Student list
                Expanded(
                  child: filtered.isEmpty
                      ? Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.search_off_rounded,
                                  size: 48, color: Colors.grey[300]),
                              const SizedBox(height: 12),
                              Text('No students found',
                                  style: TextStyle(color: Colors.grey[500])),
                            ],
                          ),
                        )
                      : RefreshIndicator(
                          onRefresh: _loadStudents,
                          child: ListView.separated(
                            padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
                            itemCount: filtered.length,
                            separatorBuilder: (_, __) => const SizedBox(height: 8),
                            itemBuilder: (_, i) {
                              final s = filtered[i];
                              return Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: Colors.white,
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: Colors.grey.shade200),
                                ),
                                child: Row(
                                  children: [
                                    CircleAvatar(
                                      radius: 22,
                                      backgroundColor: cs.primary.withValues(alpha: 0.1),
                                      child: Text(
                                        s.name.isNotEmpty ? s.name[0].toUpperCase() : '?',
                                        style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          color: cs.primary,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(s.name,
                                              style: const TextStyle(fontWeight: FontWeight.w600)),
                                          const SizedBox(height: 2),
                                          Text(
                                            '${s.classSection}${s.rollNumber.isNotEmpty ? ' • Roll ${s.rollNumber}' : ''}',
                                            style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                                          ),
                                        ],
                                      ),
                                    ),
                                    IconButton(
                                      icon: Icon(Icons.edit_outlined, color: Colors.grey[500]),
                                      onPressed: () => context.push('/students/${s.id}/edit${_isDemo ? "?demo=true" : ""}'),
                                    ),
                                  ],
                                ),
                              );
                            },
                          ),
                        ),
                ),
              ],
            ),
      bottomNavigationBar: AppNav(selectedIndex: 2, isDemo: _isDemo),
    );
  }
}

class _Student {
  final String id;
  final String name;
  final String classSection;
  final String rollNumber;

  _Student({
    required this.id,
    required this.name,
    required this.classSection,
    required this.rollNumber,
  });
}

/// Demo data — 12 sample students across 4 classes.
final _demoStudents = [
  _Student(id: '1', name: 'Aarav Sharma', classSection: 'Class 5-A', rollNumber: '01'),
  _Student(id: '2', name: 'Ananya Patel', classSection: 'Class 5-A', rollNumber: '02'),
  _Student(id: '3', name: 'Vikram Reddy', classSection: 'Class 5-A', rollNumber: '03'),
  _Student(id: '4', name: 'Priya Gupta', classSection: 'Class 5-B', rollNumber: '01'),
  _Student(id: '5', name: 'Rohan Kapoor', classSection: 'Class 5-B', rollNumber: '02'),
  _Student(id: '6', name: 'Meera Iyer', classSection: 'Class 6-A', rollNumber: '01'),
  _Student(id: '7', name: 'Arjun Nair', classSection: 'Class 6-A', rollNumber: '02'),
  _Student(id: '8', name: 'Diya Choudhary', classSection: 'Class 6-A', rollNumber: '03'),
  _Student(id: '9', name: 'Kabir Singh', classSection: 'Class 6-B', rollNumber: '01'),
  _Student(id: '10', name: 'Ishaan Joshi', classSection: 'Class 7-A', rollNumber: '01'),
  _Student(id: '11', name: 'Saanvi Kulkarni', classSection: 'Class 7-A', rollNumber: '02'),
  _Student(id: '12', name: 'Aditya Mehta', classSection: 'Class 7-A', rollNumber: '03'),
];
