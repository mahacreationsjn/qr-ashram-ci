import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../config/env.dart';
import '../config/mobile_access.dart';
import '../main.dart' show mobileSessionController, supabaseReady;

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  bool _loading = false;
  String? _error;

  Future<void> _signIn() async {
    if (!_formKey.currentState!.validate()) return;

    if (!supabaseReady) {
      setState(
        () =>
            _error =
                'Server not configured. Please check Supabase environment values.',
      );
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final error = await mobileSessionController.signIn(
        email: _emailCtrl.text.trim(),
        password: _passwordCtrl.text,
      );

      if (error == null && mounted) {
        final nextRoute = initialRouteForRole(
          mobileSessionController.snapshot.role,
        );
        context.go(nextRoute);
      } else if (mounted) {
        setState(() => _error = error);
      }
    } catch (_) {
      setState(() => _error = 'Connection error. Check your internet.');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _tryDemo() {
    if (!Env.enableDemoMode) {
      return;
    }

    // Demo mode — navigate directly to dashboard without auth.
    // This must ALWAYS work, even offline, even without Supabase.
    try {
      context.go('/dashboard?demo=true');
    } catch (e) {
      // Fallback: use Navigator if GoRouter fails for any reason
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => const _DemoFallbackDashboard()),
      );
    }
  }

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reason = GoRouterState.of(context).uri.queryParameters['reason'];
    final routeError = switch (reason) {
      'claims' => 'This account is missing required tenant or role claims.',
      _ => null,
    };

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 32),
            child: Form(
              key: _formKey,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  // Logo
                  Icon(
                    Icons.school_rounded,
                    size: 64,
                    color: Theme.of(context).colorScheme.primary,
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'QR-Ashram',
                    style: Theme.of(context).textTheme.headlineLarge,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Institutional Governance Portal',
                    style: Theme.of(
                      context,
                    ).textTheme.bodyMedium?.copyWith(color: Colors.grey[600]),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Version 0.1',
                    style: Theme.of(
                      context,
                    ).textTheme.bodySmall?.copyWith(color: Colors.grey[400]),
                  ),
                  const SizedBox(height: 40),

                  // Email
                  TextFormField(
                    key: const ValueKey('login_email'),
                    controller: _emailCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Email',
                      hintText: 'admin@school.edu.in',
                      prefixIcon: Icon(Icons.email_outlined),
                    ),
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    validator:
                        (v) =>
                            (v == null || !v.contains('@'))
                                ? 'Enter a valid email'
                                : null,
                  ),
                  const SizedBox(height: 16),

                  // Password
                  TextFormField(
                    key: const ValueKey('login_password'),
                    controller: _passwordCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Password',
                      prefixIcon: Icon(Icons.lock_outline),
                    ),
                    obscureText: true,
                    textInputAction: TextInputAction.done,
                    onFieldSubmitted: (_) => _signIn(),
                    validator:
                        (v) =>
                            (v == null || v.isEmpty)
                                ? 'Password is required'
                                : null,
                  ),
                  const SizedBox(height: 24),

                  // Error
                  if ((_error ?? routeError) != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(
                        _error ?? routeError!,
                        style: const TextStyle(color: Colors.red, fontSize: 13),
                      ),
                    ),

                  // Sign In
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: _loading ? null : _signIn,
                      child:
                          _loading
                              ? const SizedBox(
                                height: 20,
                                width: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                              : const Text('Sign In'),
                    ),
                  ),
                  const SizedBox(height: 24),

                  if (Env.enableDemoMode) ...[
                    // Divider
                    Row(
                      children: [
                        const Expanded(child: Divider()),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          child: Text(
                            'or',
                            style: TextStyle(
                              color: Colors.grey[400],
                              fontSize: 13,
                            ),
                          ),
                        ),
                        const Expanded(child: Divider()),
                      ],
                    ),
                    const SizedBox(height: 24),

                    // Demo
                    OutlinedButton(
                      onPressed: _tryDemo,
                      child: const Text('Try Demo'),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'Explore with sample data — no account needed',
                      style: TextStyle(color: Colors.grey[500], fontSize: 12),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Emergency fallback if GoRouter navigation fails in demo mode.
class _DemoFallbackDashboard extends StatelessWidget {
  const _DemoFallbackDashboard();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('QR Ashram — Demo')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.amber.shade50,
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Text('Demo mode — viewing sample data'),
          ),
          const SizedBox(height: 24),
          Text('Dashboard', style: Theme.of(context).textTheme.headlineLarge),
          const SizedBox(height: 24),
          _tile('Total Students', '248'),
          _tile('Attendance Today', '212'),
          _tile('Pending Fees', '37'),
          _tile('Staff Count', '24'),
        ],
      ),
    );
  }

  Widget _tile(String label, String value) => Card(
    child: ListTile(
      title: Text(
        value,
        style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
      ),
      subtitle: Text(label),
    ),
  );
}
