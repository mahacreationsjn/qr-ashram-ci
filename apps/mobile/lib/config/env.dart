/// Environment configuration — replace with real values before building.
class Env {
  Env._();

  static const String _anonPlaceholder = 'your-anon-key-here';

  static const String supabaseUrl =
      String.fromEnvironment('SUPABASE_URL', defaultValue: 'https://ashram-api.quantum-rishi.com');

  static const String supabaseAnonKey =
      String.fromEnvironment('SUPABASE_ANON_KEY', defaultValue: '');

  /// Base URL for the Next.js web API (class movement, fees, notifications, etc.).
  /// On a real device this MUST be the public web origin or LAN IP — NOT 10.0.2.2.
  static const String webBaseUrl = String.fromEnvironment(
    'QR_WEB_BASE_URL',
    defaultValue: 'https://ashram.quantum-rishi.com',
  );

  // Release safety: demo mode is OFF unless explicitly enabled for local testing.
  static const bool enableDemoMode =
      bool.fromEnvironment('ENABLE_DEMO_MODE', defaultValue: false);

  static bool get hasValidSupabaseConfig {
    return supabaseUrl.trim().isNotEmpty &&
        supabaseAnonKey.trim().isNotEmpty &&
        supabaseAnonKey != _anonPlaceholder;
  }
}
