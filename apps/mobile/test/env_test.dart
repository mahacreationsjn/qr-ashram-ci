import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/config/env.dart';

void main() {
  test('Env defaults separate Next.js webBaseUrl from Supabase supabaseUrl', () {
    expect(Env.supabaseUrl, 'https://ashram-api.quantum-rishi.com');
    expect(Env.webBaseUrl, 'https://ashram.quantum-rishi.com');
    expect(Env.enableDemoMode, isFalse);
  });
}
