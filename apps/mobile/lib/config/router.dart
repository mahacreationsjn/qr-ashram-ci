import 'package:go_router/go_router.dart';
import '../main.dart' show mobileSessionController, supabaseReady;
import 'env.dart';
import 'mobile_access.dart';
import '../screens/login_screen.dart';
import '../screens/dashboard_screen.dart';
import '../screens/attendance_screen.dart';
import '../screens/students_screen.dart';
import '../screens/staff_screen.dart';
import '../screens/fees_screen.dart';
import '../screens/fee_form_screen.dart';
import '../screens/fee_collect_screen.dart';
import '../screens/parents_screen.dart';
import '../screens/notifications_screen.dart';
import '../screens/compose_message_screen.dart';
import '../screens/reports_screen.dart';
import '../screens/settings_screen.dart';
import '../screens/student_form_screen.dart';
import '../screens/staff_form_screen.dart';

final router = GoRouter(
  initialLocation: '/login',
  refreshListenable: mobileSessionController,
  redirect: (context, state) {
    final isOnLogin = state.matchedLocation == '/login';
    final isDemo =
        Env.enableDemoMode && state.uri.queryParameters['demo'] == 'true';

    // Always allow demo mode navigation — no Supabase needed
    if (isDemo) return null;

    // If Supabase isn't ready, stay on login.
    if (!supabaseReady) {
      return isOnLogin ? null : '/login';
    }

    final snapshot = mobileSessionController.snapshot;

    if (!snapshot.isAuthenticated) {
      return isOnLogin ? null : '/login';
    }

    if (!snapshot.isTrusted) {
      return isOnLogin ? null : '/login?reason=claims';
    }

    if (isOnLogin) {
      return initialRouteForRole(snapshot.role);
    }

    if (!isRouteAllowedForRole(state.uri.path, snapshot.role)) {
      return initialRouteForRole(snapshot.role);
    }

    return null;
  },
  routes: [
    GoRoute(path: '/login', builder: (context, state) => const LoginScreen()),
    GoRoute(
      path: '/dashboard',
      builder: (context, state) => const DashboardScreen(),
    ),
    GoRoute(
      path: '/attendance',
      builder: (context, state) => const AttendanceScreen(),
    ),
    GoRoute(
      path: '/students',
      builder: (context, state) => const StudentsScreen(),
    ),
    GoRoute(
      path: '/students/new',
      builder: (context, state) => const StudentFormScreen(),
    ),
    GoRoute(
      path: '/students/:studentId/edit',
      builder:
          (context, state) =>
              StudentFormScreen(studentId: state.pathParameters['studentId']),
    ),
    GoRoute(path: '/staff', builder: (context, state) => const StaffScreen()),
    GoRoute(
      path: '/staff/new',
      builder: (context, state) => const StaffFormScreen(),
    ),
    GoRoute(
      path: '/staff/:staffId/edit',
      builder:
          (context, state) =>
              StaffFormScreen(staffId: state.pathParameters['staffId']),
    ),
    GoRoute(path: '/fees', builder: (context, state) => const FeesScreen()),
    GoRoute(
      path: '/fees/new',
      builder: (context, state) => const FeeFormScreen(),
    ),
    GoRoute(
      path: '/fees/:ledgerId/collect',
      builder:
          (context, state) =>
              FeeCollectScreen(ledgerId: state.pathParameters['ledgerId']!),
    ),
    GoRoute(
      path: '/parents',
      builder: (context, state) => const ParentsScreen(),
    ),
    GoRoute(
      path: '/notifications',
      builder: (context, state) => const NotificationsScreen(),
    ),
    GoRoute(
      path: '/parents/compose',
      builder: (context, state) => const ComposeMessageScreen(),
    ),
    GoRoute(
      path: '/reports',
      builder: (context, state) => const ReportsScreen(),
    ),
    GoRoute(
      path: '/settings',
      builder: (context, state) => const SettingsScreen(),
    ),
  ],
);
