import 'package:flutter_test/flutter_test.dart';
import 'package:qr_ashram_mobile/config/mobile_access.dart';

void main() {
  test('school admin sees full primary mobile nav', () {
    final items = primaryNavEntriesForRole(
      MobileUserRole.schoolAdmin,
      isDemo: false,
    );

    expect(items.map((item) => item.label), [
      'Dashboard',
      'Attendance',
      'Students',
      'Staff',
      'More',
    ]);
  });

  test('student is limited to settings entry point', () {
    final items = primaryNavEntriesForRole(
      MobileUserRole.student,
      isDemo: false,
    );

    expect(items.map((item) => item.route), ['/settings']);
    expect(initialRouteForRole(MobileUserRole.student), '/settings');
  });

  test('route authorization follows role constraints', () {
    expect(isRouteAllowedForRole('/attendance', MobileUserRole.teacher), isTrue);
    expect(isRouteAllowedForRole('/fees', MobileUserRole.staff), isFalse);
    expect(isRouteAllowedForRole('/dashboard', MobileUserRole.parent), isFalse);
    expect(isRouteAllowedForRole('/settings', MobileUserRole.parent), isTrue);
  });
}
