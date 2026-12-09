import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../config/env.dart';
import '../services/mobile_admin_api.dart';
import '../widgets/app_nav.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  bool _loading = true;
  bool _isDemo = false;
  String? _error;
  List<NotificationInboxItem> _items = [];
  List<NotificationPreferenceItem> _preferences = [];
  final Set<String> _ackInFlight = <String>{};
  final Set<String> _preferenceInFlight = <String>{};

  late final MobileAdminApi _api;

  @override
  void initState() {
    super.initState();
    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _api = MobileAdminApi(baseUrl: apiBase);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      _load();
    });
  }

  Future<void> _load() async {
    if (_isDemo) {
      setState(() {
        _items = _demoNotifications;
        _preferences = _demoPreferences;
        _loading = false;
        _error = null;
      });
      return;
    }

    try {
      final result = await Future.wait([
        _api.fetchNotificationInbox(),
        _api.fetchNotificationPreferences(),
      ]);
      final items = result[0] as List<NotificationInboxItem>;
      final preferences = result[1] as List<NotificationPreferenceItem>;
      if (!mounted) return;
      setState(() {
        _items = items;
        _preferences = preferences;
        _loading = false;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                onRefresh: _load,
                child:
                    _error != null
                        ? ListView(
                          padding: const EdgeInsets.all(16),
                          children: [Text(_error!)],
                        )
                        : ListView(
                          padding: const EdgeInsets.all(16),
                          children: [
                            _buildPreferencesCard(),
                            const SizedBox(height: 12),
                            if (_items.isEmpty)
                              const Padding(
                                padding: EdgeInsets.only(top: 48),
                                child: Center(
                                  child: Text('No notifications yet.'),
                                ),
                              )
                            else
                              ..._items.map(_buildTile),
                          ],
                        ),
              ),
      bottomNavigationBar: AppNav(selectedIndex: 4, isDemo: _isDemo),
    );
  }

  Future<void> _handleTap(NotificationInboxItem item) async {
    if (item.readAt != null ||
        _ackInFlight.contains(item.notificationRecipientId)) {
      return;
    }

    final acknowledgedAt = DateTime.now();
    setState(() {
      _ackInFlight.add(item.notificationRecipientId);
      _items = _items
          .map(
            (entry) =>
                entry.notificationRecipientId == item.notificationRecipientId
                    ? entry.copyWith(readAt: acknowledgedAt)
                    : entry,
          )
          .toList(growable: false);
    });

    if (_isDemo) {
      setState(() {
        _ackInFlight.remove(item.notificationRecipientId);
      });
      return;
    }

    try {
      await _api.markNotificationsRead(
        NotificationReadAckRequest(
          notificationRecipientIds: [item.notificationRecipientId],
        ),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _items = _items
            .map(
              (entry) =>
                  entry.notificationRecipientId == item.notificationRecipientId
                      ? entry.copyWith(readAt: item.readAt)
                      : entry,
            )
            .toList(growable: false);
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to mark notification as read: $error')),
      );
    } finally {
      if (mounted) {
        setState(() {
          _ackInFlight.remove(item.notificationRecipientId);
        });
      }
    }
  }

  Widget _buildTile(NotificationInboxItem item) {
    final title = (item.payload['title'] ?? item.eventType) as String;
    final message = (item.payload['message'] ?? '') as String;
    final createdAt =
        item.createdAt == null
            ? '-'
            : item.createdAt!.toLocal().toIso8601String().split('T').first;

    return Card(
      child: ListTile(
        onTap: () => _handleTap(item),
        title: Text(title),
        subtitle: Text(
          message.isEmpty
              ? '${item.eventType} • $createdAt'
              : '$message\n${item.eventType} • $createdAt',
        ),
        isThreeLine: message.isNotEmpty,
        trailing:
            _ackInFlight.contains(item.notificationRecipientId)
                ? const SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
                : item.readAt == null
                ? const Icon(Icons.mark_email_unread_rounded)
                : const Icon(Icons.done_all_rounded),
      ),
    );
  }

  Widget _buildPreferencesCard() {
    final preferences =
        _preferences.isEmpty ? _defaultPreferences() : _preferences;

    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child: Text(
                'Push Preferences',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
            ...preferences.map((preference) {
              final preferenceKey =
                  '${preference.eventType}:${preference.channel}';
              return SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(_eventTypeLabel(preference.eventType)),
                subtitle: Text(preference.channel),
                value: preference.enabled,
                onChanged:
                    _preferenceInFlight.contains(preferenceKey)
                        ? null
                        : (value) => _togglePreference(preference, value),
              );
            }),
          ],
        ),
      ),
    );
  }

  List<NotificationPreferenceItem> _defaultPreferences() {
    return const [
      NotificationPreferenceItem(
        eventType: 'fee.created',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'fee.discount_applied',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'fee.installment_due',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'fee.installment_overdue',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'fee.payment_recorded',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'fee.payment_completed',
        channel: 'push',
        enabled: true,
      ),
      NotificationPreferenceItem(
        eventType: 'communication.sent',
        channel: 'push',
        enabled: true,
      ),
    ];
  }

  String _eventTypeLabel(String eventType) {
    switch (eventType) {
      case 'fee.created':
        return 'Fee Created';
      case 'fee.discount_applied':
        return 'Fee Discount Applied';
      case 'fee.installment_due':
        return 'Installment Due';
      case 'fee.installment_overdue':
        return 'Installment Overdue';
      case 'fee.payment_recorded':
        return 'Payment Recorded';
      case 'fee.payment_completed':
        return 'Payment Completed';
      case 'communication.sent':
        return 'Communication Sent';
      default:
        return eventType;
    }
  }

  Future<void> _togglePreference(
    NotificationPreferenceItem preference,
    bool enabled,
  ) async {
    final key = '${preference.eventType}:${preference.channel}';
    final previous = _preferences;
    final nextPreferences = (previous.isEmpty
            ? _defaultPreferences()
            : previous)
        .map(
          (entry) =>
              entry.eventType == preference.eventType &&
                      entry.channel == preference.channel
                  ? entry.copyWith(enabled: enabled)
                  : entry,
        )
        .toList(growable: false);

    setState(() {
      _preferenceInFlight.add(key);
      _preferences = nextPreferences;
    });

    if (_isDemo) {
      setState(() {
        _preferenceInFlight.remove(key);
      });
      return;
    }

    try {
      final updated = await _api.updateNotificationPreferences(
        NotificationPreferencesUpdateRequest(
          preferences: [
            NotificationPreferenceItem(
              eventType: preference.eventType,
              channel: preference.channel,
              enabled: enabled,
            ),
          ],
        ),
      );

      if (!mounted) return;
      setState(() {
        _preferences = updated;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _preferences = previous;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to update preference: $error')),
      );
    } finally {
      if (mounted) {
        setState(() {
          _preferenceInFlight.remove(key);
        });
      }
    }
  }
}

final _demoNotifications = <NotificationInboxItem>[
  NotificationInboxItem(
    notificationRecipientId: 'demo-notification-1',
    eventType: 'communication.sent',
    eventVersion: 1,
    payload: {
      'title': 'Fee reminder',
      'message': 'Please review pending dues for this month.',
      'metadata': {'communication_id': 'demo-comm-1'},
    },
    createdAt: DateTime.parse('2026-04-20T09:00:00Z'),
    readAt: null,
    routeTarget: '/communications/demo-comm-1',
  ),
];

final _demoPreferences = <NotificationPreferenceItem>[
  const NotificationPreferenceItem(
    eventType: 'fee.created',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'fee.discount_applied',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'fee.installment_due',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'fee.installment_overdue',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'fee.payment_recorded',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'fee.payment_completed',
    channel: 'push',
    enabled: true,
  ),
  const NotificationPreferenceItem(
    eventType: 'communication.sent',
    channel: 'push',
    enabled: true,
  ),
];
