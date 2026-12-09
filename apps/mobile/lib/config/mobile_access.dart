import 'package:flutter/material.dart';

enum MobileUserRole {
  platformAdmin('platform_admin'),
  schoolAdmin('school_admin'),
  teacher('teacher'),
  staff('staff'),
  parent('parent'),
  student('student'),
  unknown('unknown');

  const MobileUserRole(this.value);

  final String value;

  static MobileUserRole fromValue(String? value) {
    return MobileUserRole.values.firstWhere(
      (role) => role.value == value,
      orElse: () => MobileUserRole.unknown,
    );
  }

  String get label {
    switch (this) {
      case MobileUserRole.platformAdmin:
        return 'Platform Admin';
      case MobileUserRole.schoolAdmin:
        return 'School Admin';
      case MobileUserRole.teacher:
        return 'Teacher';
      case MobileUserRole.staff:
        return 'Staff';
      case MobileUserRole.parent:
        return 'Parent';
      case MobileUserRole.student:
        return 'Student';
      case MobileUserRole.unknown:
        return 'Unknown';
    }
  }
}

class MobileNavEntry {
  const MobileNavEntry({
    required this.label,
    required this.route,
    required this.icon,
    required this.roles,
    this.subtitle,
  });

  final String label;
  final String route;
  final IconData icon;
  final Set<MobileUserRole> roles;
  final String? subtitle;
}

const Set<MobileUserRole> _adminsAndTeachers = {
  MobileUserRole.platformAdmin,
  MobileUserRole.schoolAdmin,
  MobileUserRole.teacher,
};

const Set<MobileUserRole> _dashboardRoles = {
  MobileUserRole.platformAdmin,
  MobileUserRole.schoolAdmin,
  MobileUserRole.teacher,
  MobileUserRole.staff,
};

const Set<MobileUserRole> _staffRoles = {
  MobileUserRole.platformAdmin,
  MobileUserRole.schoolAdmin,
  MobileUserRole.teacher,
  MobileUserRole.staff,
};

const Set<MobileUserRole> _parentDirectoryRoles = {
  MobileUserRole.platformAdmin,
  MobileUserRole.schoolAdmin,
  MobileUserRole.teacher,
  MobileUserRole.staff,
};

const Set<MobileUserRole> _settingsRoles = {
  MobileUserRole.platformAdmin,
  MobileUserRole.schoolAdmin,
  MobileUserRole.teacher,
  MobileUserRole.staff,
  MobileUserRole.parent,
  MobileUserRole.student,
};

const List<MobileNavEntry> _primaryNavEntries = [
  MobileNavEntry(
    label: 'Dashboard',
    route: '/dashboard',
    icon: Icons.dashboard_rounded,
    roles: _dashboardRoles,
  ),
  MobileNavEntry(
    label: 'Attendance',
    route: '/attendance',
    icon: Icons.qr_code_scanner_rounded,
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'Students',
    route: '/students',
    icon: Icons.people_alt_rounded,
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'Staff',
    route: '/staff',
    icon: Icons.badge_rounded,
    roles: _staffRoles,
  ),
  MobileNavEntry(
    label: 'More',
    route: '/settings',
    icon: Icons.tune_rounded,
    roles: _settingsRoles,
  ),
];

const List<MobileNavEntry> _dashboardActions = [
  MobileNavEntry(
    label: 'Mark Attendance',
    route: '/attendance',
    icon: Icons.qr_code_scanner_rounded,
    subtitle: 'Scan student QR code',
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'View Students',
    route: '/students',
    icon: Icons.people_alt_rounded,
    subtitle: 'Browse class lists',
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'Manage Staff',
    route: '/staff',
    icon: Icons.badge_rounded,
    subtitle: 'Directory and assignments',
    roles: _staffRoles,
  ),
  MobileNavEntry(
    label: 'Track Fees',
    route: '/fees',
    icon: Icons.receipt_long_rounded,
    subtitle: 'Ledgers and collections',
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'Parent Communication',
    route: '/parents',
    icon: Icons.campaign_rounded,
    subtitle: 'Send notices and updates',
    roles: _parentDirectoryRoles,
  ),
  MobileNavEntry(
    label: 'Reports',
    route: '/reports',
    icon: Icons.bar_chart_rounded,
    subtitle: 'Enrollment, fees, and communications',
    roles: _adminsAndTeachers,
  ),
];

const List<MobileNavEntry> _settingsModules = [
  MobileNavEntry(
    label: 'Notifications',
    route: '/notifications',
    icon: Icons.notifications_active_rounded,
    roles: _settingsRoles,
  ),
  MobileNavEntry(
    label: 'Fees',
    route: '/fees',
    icon: Icons.receipt_long_rounded,
    roles: _adminsAndTeachers,
  ),
  MobileNavEntry(
    label: 'Parents & Communication',
    route: '/parents',
    icon: Icons.campaign_rounded,
    roles: _parentDirectoryRoles,
  ),
  MobileNavEntry(
    label: 'Reports',
    route: '/reports',
    icon: Icons.bar_chart_rounded,
    roles: _adminsAndTeachers,
  ),
];

List<MobileNavEntry> primaryNavEntriesForRole(
  MobileUserRole? role, {
  required bool isDemo,
}) {
  if (isDemo) {
    return _primaryNavEntries;
  }
  if (role == null || role == MobileUserRole.unknown) {
    return const [];
  }
  return _primaryNavEntries
      .where((entry) => entry.roles.contains(role))
      .toList(growable: false);
}

List<MobileNavEntry> dashboardActionsForRole(
  MobileUserRole? role, {
  required bool isDemo,
}) {
  if (isDemo) {
    return _dashboardActions;
  }
  if (role == null || role == MobileUserRole.unknown) {
    return const [];
  }
  return _dashboardActions
      .where((entry) => entry.roles.contains(role))
      .toList(growable: false);
}

List<MobileNavEntry> settingsModulesForRole(
  MobileUserRole? role, {
  required bool isDemo,
}) {
  if (isDemo) {
    return _settingsModules;
  }
  if (role == null || role == MobileUserRole.unknown) {
    return const [];
  }
  return _settingsModules
      .where((entry) => entry.roles.contains(role))
      .toList(growable: false);
}

bool isRouteAllowedForRole(String location, MobileUserRole role) {
  for (final entry in [
    ..._primaryNavEntries,
    ..._dashboardActions,
    ..._settingsModules,
  ]) {
    final isMatch =
        location == entry.route || location.startsWith('${entry.route}/');
    if (isMatch) {
      return entry.roles.contains(role);
    }
  }
  return false;
}

String initialRouteForRole(MobileUserRole role) {
  switch (role) {
    case MobileUserRole.platformAdmin:
    case MobileUserRole.schoolAdmin:
    case MobileUserRole.teacher:
    case MobileUserRole.staff:
      return '/dashboard';
    case MobileUserRole.parent:
    case MobileUserRole.student:
    case MobileUserRole.unknown:
      return '/settings';
  }
}
