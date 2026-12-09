# QR-Ashram Mobile

Flutter mobile client for QR-Ashram operational workflows (teacher access, parent notifications, gate security QR scanning).

## Layer Contribution

The mobile app implements **INTERFACE LAYER** — screens, mobile DTOs, notification inbox UI, and API delegation.

## Screens & Workflows

| Screen | Purpose | Layer |
|--------|---------|-------|
| Attendance QR Scanner | Capture session attendance, mark students present/absent | INTERFACE (CORE read-only) |
| Fee List | View student fee ledgers | INTERFACE (VISIBILITY read-only) |
| Installment Schedule | View payment schedule with due dates | INTERFACE (VISIBILITY read-only) |
| Notification Inbox | Append-only event history with read/dismiss state | INTERFACE (EVENT read-only) |
| Notification Preferences | Toggle push/in_app notifications per event-type | INTERFACE (CONTROL R/W) |
| Communication View | Read school broadcasts | INTERFACE (EVENT read-only) |

## Notification Architecture (Mobile Perspective)

### 1. FCM Token Registration
- On app launch: `NotificationService.initialize()` → Bootstrap Firebase, get FCM token
- POST token to `/api/notifications/tokens` → Web API stores in Supabase `push_device_tokens` table
- Tracks token per (profile, device, platform) for worker multicast targeting

### 2. Push Reception
- Firebase Messaging receives push from delivery worker
- Local notification displayed with title, body, and route target
- User tap → Navigate to relevant entity (deep link)

### 3. Inbox UI (`NotificationInbox` screen)
- GET `/api/notifications/inbox` → Fetch all events for authenticated user
- Render paginated list with event title, message, timestamp, read status
- No filtering on mobile; all filtering happened in Supabase at delivery job creation

### 4. Read Acknowledgment
- User swipes/taps notification → Optimistic UI update (mark read immediately)
- PATCH `/api/notifications/read` with `recipientId` → Backend persists
- Updates `notification_recipients.read_at` timestamp

### 5. Preferences Control (`NotificationPreferences` screen)
- GET `/api/notifications/preferences` → Current preferences
- Toggle per event-type per-channel (push/in_app)
- PATCH `/api/notifications/preferences` → Save changes
- **Critical**: Changes apply **only to future delivery jobs**, not retroactively to existing events

## Key Architectural Principles

1. **No Business Logic**
   - Mobile is thin UI layer; all complex logic lives in Supabase RPCs
   - Mobile only validates input format, not business rules

2. **Authenticated Requests**
   - All API calls include Bearer token (JWT from Supabase Auth)
   - Tenant context + profile ID derived from token claims

3. **Preferences are Non-Retroactive**
   - Mobile provides UI for preference management
   - Preferences applied in Supabase RPC (`create_notification_fanout`) at delivery job creation time
   - Mobile has **no visibility** into this filtering; it just hosts the settings UI

4. **Push Reception is Best-Effort**
   - FCM delivery is not guaranteed (network, user permission, etc.)
   - Inbox UI is source of truth for event history
   - Read state persisted in Supabase; offline local cache syncs on reconnect

5. **Token Freshness**
   - Register new token on each app launch (may change)
   - Delivery worker marks stale tokens on permanent errors
   - Worker stops targeting stale tokens; mobile will get new token on next launch

## Technology Stack

- **Framework**: Flutter 3.x (Dart)
- **Language**: Dart with null safety
- **Firebase**: Firebase Messaging (FCM), Firebase Auth
- **HTTP**: `http` package with custom wrapper
- **State**: Provider for simple local state management
- **Navigation**: GoRouter with role-based access gates
- **Storage**: Encrypted local storage for tokens/preferences

## Setup

```bash
cd apps/mobile
flutter pub get
flutter analyze
flutter test
flutter run                  # Local device/emulator
flutter build apk            # Production build
```

## Module Organization

```
apps/mobile/lib/
 config/
   ├── router.dart                      # Role-based navigation gates
   └── mobile_access.dart               # Per-role module visibility
 services/
   ├── mobile_admin_api.dart            # Typed HTTP client for all API calls
   ├── notification_service.dart        # FCM bootstrap + token registration
   ├── financial_api.dart               # Read-only fee/report APIs
   ├── attendance_write_service.dart    # Attendance QR writes
   └── secure_storage.dart              # Token + preference caching
 screens/
   ├── notifications_screen.dart        # Inbox with read acknowledgment
   ├── preferences_screen.dart          # Preference settings UI
   ├── attendance_qr_screen.dart
   ├── fee_list_screen.dart
   └── [other operational screens]
 widgets/
   ├── notification_card.dart           # Inbox item display
   ├── preference_toggle.dart           # Event-type/channel toggle
   └── [other shared UI]
 models/
   ├── notification_recipient.dart      # Inbox DTO
   ├── notification_preference.dart     # Preference DTO
   ├── fee_ledger.dart
   └── [other DTOs]
 main.dart
```

## API Client Pattern

```dart
class MobileAdminApi {
  final String _baseUrl;
  final String _bearerToken;

  Future<List<NotificationRecipient>> fetchNotificationInbox() async {
    final resp = await _authenticatedGet('/api/notifications/inbox');
    return (resp as List).map((j) => NotificationRecipient.fromJson(j)).toList();
  }

  Future<void> markNotificationRead(String id) async {
    await _authenticatedPatch(
      '/api/notifications/read',
      {'recipientId': id},
    );
  }

  Future<void> updatePreferences(List<NotificationPreference> prefs) async {
    await _authenticatedPatch(
      '/api/notifications/preferences',
      {'preferences': prefs.map((p) => p.toJson()).toList()},
    );
  }
}
```

## Notification Flow (Mobile)

```
1. App Launch
   → NotificationService.initialize()
   → Get FCM token
   → POST /api/notifications/tokens

2. Push Reception
   → Firebase Messaging onMessage handler
   → Show local notification
   → User tap → deep link navigation

3. Open Inbox
   → GET /api/notifications/inbox
   → Paginated event list

4. Read Notification
   → Optimistic UI update (read immediately)
   → PATCH /api/notifications/read

5. Adjust Preferences
   → GET /api/notifications/preferences (current)
   → Toggle checkboxes
   → PATCH /api/notifications/preferences (save)
   → (Applies to future jobs only; existing events unaffected)
```

## Key Notes

- **Inbox is source of truth**: Push notifications are delivery hints; inbox persists actual history
- **Preferences are applied at delivery job creation**: Mobile UI manages prefs; Supabase RPC applies them
- **No local filtering**: Mobile receives all events (web API/Supabase already filtered if user disabled channel)
- **Token registration on launch**: Handles token refresh and device changes
- **Optimistic reads**: UI updates immediately; backend confirms asynchronously
- **RLS protects data**: Bearer token ensures user only sees own tenant/profile data

## Conventions

- All API calls through `MobileAdminApi` service
- All DTOs strongly typed with `fromJson` / `toJson`
- All screens use authenticated client (token in headers)
- All mutations require explicit user action
- All reads are non-blocking (no forced waits)
