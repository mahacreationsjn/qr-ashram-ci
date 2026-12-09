import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../widgets/app_nav.dart';

class ParentsScreen extends StatefulWidget {
  const ParentsScreen({super.key});

  @override
  State<ParentsScreen> createState() => _ParentsScreenState();
}

class _ParentsScreenState extends State<ParentsScreen> {
  bool _loading = true;
  bool _isDemo = false;
  List<_Communication> _messages = [];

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
        _messages = _demoMessages;
        _loading = false;
      });
      return;
    }

    try {
      final data = await Supabase.instance.client
          .from('communications')
          .select('id, title, channel, status, sent_at')
          .order('sent_at', ascending: false)
          .limit(30);

      final list = (data as List)
          .map((e) => _Communication(
                id: e['id'] as String,
                title: (e['title'] as String?) ?? 'Untitled',
                channel: (e['channel'] as String?) ?? 'in_app',
                status: (e['status'] as String?) ?? 'draft',
                sentAt: (e['sent_at'] as String?) ?? '',
              ))
          .toList();

      if (!mounted) return;
      setState(() {
        _messages = list;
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

    return Scaffold(
      appBar: AppBar(title: const Text('Parents & Communication')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => context.push('/parents/compose$demoQ'),
        icon: const Icon(Icons.send_rounded),
        label: const Text('Compose'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  ..._messages.map((m) => Card(
                        child: ListTile(
                          title: Text(m.title),
                          subtitle: Text('${m.channel.toUpperCase()} • ${m.status.toUpperCase()}'),
                          trailing: Text(m.sentAt.isEmpty ? '-' : m.sentAt.split('T').first,
                              style: const TextStyle(fontSize: 12)),
                        ),
                      )),
                ],
              ),
            ),
      bottomNavigationBar: AppNav(selectedIndex: 4, isDemo: _isDemo),
    );
  }
}

class _Communication {
  final String id;
  final String title;
  final String channel;
  final String status;
  final String sentAt;

  _Communication({
    required this.id,
    required this.title,
    required this.channel,
    required this.status,
    required this.sentAt,
  });
}

final _demoMessages = <_Communication>[
  _Communication(id: 'demo-c1', title: 'Parent-Teacher Meeting', channel: 'in_app', status: 'sent', sentAt: '2026-03-01'),
  _Communication(id: 'demo-c2', title: 'Fee Reminder', channel: 'sms', status: 'sent', sentAt: '2026-03-02'),
  _Communication(id: 'demo-c3', title: 'Holiday Notice', channel: 'email', status: 'draft', sentAt: ''),
];
