import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config/env.dart';
import '../services/mobile_admin_api.dart';

class StaffFormScreen extends StatefulWidget {
  final String? staffId;
  const StaffFormScreen({super.key, this.staffId});

  @override
  State<StaffFormScreen> createState() => _StaffFormScreenState();
}

class _StaffFormScreenState extends State<StaffFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _nameCtrl = TextEditingController();
  final _designationCtrl = TextEditingController();
  final _departmentCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  String _staffRole = 'teacher';
  bool _loading = false;
  bool _isDemo = false;
  late final MobileAdminApi _adminApi;

  bool get _isEdit => widget.staffId != null && widget.staffId!.isNotEmpty;

  @override
  void initState() {
    super.initState();
    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _adminApi = MobileAdminApi(baseUrl: apiBase);
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      if (_isEdit && !_isDemo) {
        await _loadExisting();
      }
    });
  }

  Future<void> _loadExisting() async {
    setState(() => _loading = true);
    try {
      final supabase = Supabase.instance.client;
      final profile =
          await supabase
              .from('profiles')
              .select('full_name, contact_phone, contact_email')
              .eq('id', widget.staffId!)
              .single();

      final ext =
          await supabase
              .from('staff_extensions')
              .select('staff_role, designation, department')
              .eq('profile_id', widget.staffId!)
              .maybeSingle();

      if (!mounted) return;
      _nameCtrl.text = (profile['full_name'] as String?) ?? '';
      _phoneCtrl.text = (profile['contact_phone'] as String?) ?? '';
      _emailCtrl.text = (profile['contact_email'] as String?) ?? '';
      _designationCtrl.text = (ext?['designation'] as String?) ?? '';
      _departmentCtrl.text = (ext?['department'] as String?) ?? '';
      _staffRole = ((ext?['staff_role'] as String?) ?? 'teacher').toLowerCase();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to load staff details')),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;

    if (_isDemo) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: changes are not saved')),
      );
      return;
    }

    setState(() => _loading = true);
    try {
      if (_isEdit) {
        await _adminApi.updateStaff(
          widget.staffId!,
          StaffMutationRequest(
            fullName: _nameCtrl.text.trim(),
            staffRole: _staffRole,
            designation: _designationCtrl.text.trim(),
            department: _departmentCtrl.text.trim(),
            contactPhone: _phoneCtrl.text.trim(),
            contactEmail: _emailCtrl.text.trim(),
          ),
        );
      } else {
        await _adminApi.createStaff(
          StaffMutationRequest(
            fullName: _nameCtrl.text.trim(),
            staffRole: _staffRole,
            designation: _designationCtrl.text.trim(),
            department: _departmentCtrl.text.trim(),
            contactPhone: _phoneCtrl.text.trim(),
            contactEmail: _emailCtrl.text.trim(),
          ),
        );
      }

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(_isEdit ? 'Staff updated' : 'Staff created')),
      );
      final demoQ = _isDemo ? '?demo=true' : '';
      context.go('/staff$demoQ');
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Save failed: $e')));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _designationCtrl.dispose();
    _departmentCtrl.dispose();
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_isEdit ? 'Edit Staff' : 'New Staff')),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : Padding(
                padding: const EdgeInsets.all(16),
                child: Form(
                  key: _formKey,
                  child: ListView(
                    children: [
                      TextFormField(
                        controller: _nameCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Full Name',
                        ),
                        validator:
                            (v) =>
                                (v == null || v.trim().isEmpty)
                                    ? 'Name required'
                                    : null,
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        value: _staffRole,
                        items: const [
                          DropdownMenuItem(
                            value: 'teacher',
                            child: Text('Teacher'),
                          ),
                          DropdownMenuItem(
                            value: 'staff',
                            child: Text('Staff'),
                          ),
                          DropdownMenuItem(
                            value: 'school_admin',
                            child: Text('School Admin'),
                          ),
                        ],
                        onChanged:
                            (v) => setState(() => _staffRole = v ?? 'teacher'),
                        decoration: const InputDecoration(labelText: 'Role'),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _designationCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Designation',
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _departmentCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Department',
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _phoneCtrl,
                        decoration: const InputDecoration(labelText: 'Phone'),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _emailCtrl,
                        decoration: const InputDecoration(labelText: 'Email'),
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton(
                        onPressed: _save,
                        child: Text(_isEdit ? 'Update Staff' : 'Create Staff'),
                      ),
                    ],
                  ),
                ),
              ),
    );
  }
}
