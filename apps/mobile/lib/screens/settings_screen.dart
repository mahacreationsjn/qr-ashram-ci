import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../services/biometric_lock_service.dart';
import '../widgets/app_nav.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _biometricPolicy = BiometricLockPolicy();
  bool _isDemo = false;
  bool _biometricEnabled = false;
  String _language = 'en';
  String _schoolName = 'QR-Ashram School';
  String? _teluguName;
  String? _udiseCode;
  String? _boardAffiliation;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      setState(() {
        _isDemo = uri.queryParameters['demo'] == 'true';
        if (_isDemo) {
          _schoolName = 'Demo Public School';
          _teluguName = 'డెమో పబ్లిక్ స్కూల్';
          _udiseCode = '28000000001';
          _boardAffiliation = 'CBSE / State';
        }
      });
      _loadSettings();
    });
  }

  Future<void> _loadSettings() async {
    final bioEnabled = await _biometricPolicy.isEnabled();
    if (mounted) {
      setState(() => _biometricEnabled = bioEnabled);
    }
    if (_isDemo) return;
    try {
      final supabase = Supabase.instance.client;
      final school = await supabase
          .from('schools')
          .select('name, telugu_name, udise_code, board_affiliation')
          .maybeSingle();
      final langRow = await supabase
          .from('school_settings')
          .select('value')
          .eq('section', 'language')
          .maybeSingle();
      if (!mounted) return;
      setState(() {
        if (school != null) {
          _schoolName = (school['name'] as String?) ?? _schoolName;
          _teluguName = school['telugu_name'] as String?;
          _udiseCode = school['udise_code'] as String?;
          _boardAffiliation = school['board_affiliation'] as String?;
        }
        if (langRow != null && langRow['value'] == 'te') {
          _language = 'te';
        }
      });
    } catch (_) {}
  }

  Future<void> _toggleBiometric(bool value) async {
    await _biometricPolicy.setEnabled(value);
    if (!mounted) return;
    setState(() => _biometricEnabled = value);
  }

  Future<void> _setLanguage(String value) async {
    setState(() => _language = value);
    if (_isDemo) return;
    try {
      await Supabase.instance.client
          .from('school_settings')
          .upsert({'section': 'language', 'value': value});
    } catch (_) {}
  }

  Future<void> _logout() async {
    if (_isDemo) {
      if (!mounted) return;
      context.go('/login');
      return;
    }

    try {
      await Supabase.instance.client.auth.signOut();
    } catch (_) {}
    if (!mounted) return;
    context.go('/login');
  }

  @override
  Widget build(BuildContext context) {
    final demoQ = _isDemo ? '?demo=true' : '';

    return Scaffold(
      appBar: AppBar(title: const Text('Settings & More')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ListTile(
            leading: const Icon(Icons.school_rounded),
            title: Text(_schoolName),
            subtitle: Text(
              [
                if (_teluguName != null && _teluguName!.isNotEmpty) _teluguName!,
                if (_udiseCode != null && _udiseCode!.isNotEmpty) 'UDISE: $_udiseCode',
                if (_boardAffiliation != null && _boardAffiliation!.isNotEmpty) _boardAffiliation!,
              ].join(' · '),
            ),
          ),
          ListTile(
            leading: const Icon(Icons.translate_rounded),
            title: const Text('School Language'),
            trailing: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'en', label: Text('EN')),
                ButtonSegment(value: 'te', label: Text('తెలుగు')),
              ],
              selected: {_language},
              onSelectionChanged: (sel) => _setLanguage(sel.first),
            ),
          ),
          SwitchListTile(
            secondary: const Icon(Icons.fingerprint_rounded),
            title: const Text('Biometric App Lock'),
            subtitle: const Text('Require device lock on resume'),
            value: _biometricEnabled,
            onChanged: _toggleBiometric,
          ),
          const Divider(height: 24),
          const ListTile(
            leading: Icon(Icons.info_outline),
            title: Text('QR Ashram Mobile'),
            subtitle: Text('Version 0.1'),
          ),
          const SizedBox(height: 8),
          const Text('Modules', style: TextStyle(fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          ListTile(
            leading: const Icon(Icons.notifications_active_rounded),
            title: const Text('Notifications'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/notifications$demoQ'),
          ),
          ListTile(
            leading: const Icon(Icons.receipt_long_rounded),
            title: const Text('Fees'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/fees$demoQ'),
          ),
          ListTile(
            leading: const Icon(Icons.campaign_rounded),
            title: const Text('Parents & Communication'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/parents$demoQ'),
          ),
          ListTile(
            leading: const Icon(Icons.bar_chart_rounded),
            title: const Text('Reports'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/reports$demoQ'),
          ),
          const Divider(height: 24),
          ListTile(
            leading: const Icon(Icons.logout),
            title: Text(_isDemo ? 'Exit Demo' : 'Sign Out'),
            onTap: _logout,
          ),
        ],
      ),
      bottomNavigationBar: AppNav(selectedIndex: 4, isDemo: _isDemo),
    );
  }
}
