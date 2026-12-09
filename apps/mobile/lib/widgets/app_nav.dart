import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

class AppNav extends StatelessWidget {
  final int selectedIndex;
  final bool isDemo;

  const AppNav({
    super.key,
    required this.selectedIndex,
    required this.isDemo,
  });

  @override
  Widget build(BuildContext context) {
    return NavigationBar(
      selectedIndex: selectedIndex,
      onDestinationSelected: (index) {
        final demoQ = isDemo ? '?demo=true' : '';
        switch (index) {
          case 0:
            context.go('/dashboard$demoQ');
          case 1:
            context.go('/attendance$demoQ');
          case 2:
            context.go('/students$demoQ');
          case 3:
            context.go('/staff$demoQ');
          case 4:
            context.go('/settings$demoQ');
        }
      },
      destinations: const [
        NavigationDestination(icon: Icon(Icons.dashboard_rounded), label: 'Dashboard'),
        NavigationDestination(icon: Icon(Icons.qr_code_scanner_rounded), label: 'Attendance'),
        NavigationDestination(icon: Icon(Icons.people_alt_rounded), label: 'Students'),
        NavigationDestination(icon: Icon(Icons.badge_rounded), label: 'Staff'),
        NavigationDestination(icon: Icon(Icons.tune_rounded), label: 'More'),
      ],
    );
  }
}
