import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../config/env.dart';
import '../services/mobile_admin_api.dart';

class ComposeMessageScreen extends StatefulWidget {
  const ComposeMessageScreen({super.key});

  @override
  State<ComposeMessageScreen> createState() => _ComposeMessageScreenState();
}

class _ComposeMessageScreenState extends State<ComposeMessageScreen> {
  final _formKey = GlobalKey<FormState>();
  final _titleCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();
  bool _isDemo = false;
  bool _sending = false;
  String _channel = 'in_app';
  String _targetType = 'all';
  late final MobileAdminApi _adminApi;

  @override
  void initState() {
    super.initState();
    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _adminApi = MobileAdminApi(baseUrl: apiBase);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
    });
  }

  Future<void> _send() async {
    if (!_formKey.currentState!.validate()) return;

    if (_isDemo) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: message not sent')),
      );
      return;
    }

    setState(() => _sending = true);
    try {
      await _adminApi.sendCommunication(
        CommunicationRequest(
          title: _titleCtrl.text.trim(),
          body: _bodyCtrl.text.trim(),
          targetType: _targetType,
          channel: _channel,
        ),
      );

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Message sent')));
      context.go('/parents');
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Send failed: $e')));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _bodyCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Compose Message')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Form(
          key: _formKey,
          child: ListView(
            children: [
              DropdownButtonFormField<String>(
                value: _targetType,
                decoration: const InputDecoration(labelText: 'Audience'),
                items: const [
                  DropdownMenuItem(value: 'all', child: Text('All Parents')),
                  DropdownMenuItem(
                    value: 'class',
                    child: Text('Specific Class'),
                  ),
                  DropdownMenuItem(value: 'role', child: Text('By Role')),
                ],
                onChanged: (v) => setState(() => _targetType = v ?? 'all'),
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                value: _channel,
                decoration: const InputDecoration(labelText: 'Channel'),
                items: const [
                  DropdownMenuItem(value: 'in_app', child: Text('In-app')),
                  DropdownMenuItem(value: 'sms', child: Text('SMS')),
                  DropdownMenuItem(value: 'email', child: Text('Email')),
                ],
                onChanged: (v) => setState(() => _channel = v ?? 'in_app'),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _titleCtrl,
                decoration: const InputDecoration(labelText: 'Subject'),
                validator:
                    (v) =>
                        (v == null || v.trim().isEmpty)
                            ? 'Subject is required'
                            : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _bodyCtrl,
                minLines: 5,
                maxLines: 8,
                decoration: const InputDecoration(labelText: 'Message'),
                validator:
                    (v) =>
                        (v == null || v.trim().isEmpty)
                            ? 'Message is required'
                            : null,
              ),
              const SizedBox(height: 20),
              ElevatedButton.icon(
                onPressed: _sending ? null : _send,
                icon: const Icon(Icons.send_rounded),
                label: Text(_sending ? 'Sending...' : 'Send Message'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
