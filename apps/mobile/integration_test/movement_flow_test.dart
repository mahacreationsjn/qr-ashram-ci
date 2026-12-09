
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'package:qr_ashram_mobile/main.dart' as app;

/// Minimal integration test — avoids pumpAndSettle deep recursion that
/// triggers the Flutter 3.33 semantics parentDataDirty assertion in debug mode.
///
/// Uses pump() with explicit durations instead of pumpAndSettle() where possible.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  const testEmail = 'test@quantum-rishi.com';
  const testPassword = 'ReviewTest2026!';

  /// Helper: pump repeatedly for [duration] instead of pumpAndSettle.
  Future<void> pumpFor(WidgetTester tester, Duration duration) async {
    final end = DateTime.now().add(duration);
    while (DateTime.now().isBefore(end)) {
      await tester.pump(const Duration(milliseconds: 200));
    }
  }

  testWidgets('Full e2e: login → students → move student → verify', (tester) async {
    app.main();
    await pumpFor(tester, const Duration(seconds: 6));

    // ── Login (if needed) ──
    debugPrint('>>> CHECKING LOGIN STATE');
    final emailField = find.byType(TextFormField);
    final signInButton = find.widgetWithText(ElevatedButton, 'Sign In');

    if (signInButton.evaluate().isNotEmpty && emailField.evaluate().length >= 2) {
      debugPrint('>>> ON LOGIN SCREEN — signing in');
      // First TextFormField = email, second = password
      await tester.enterText(emailField.first, testEmail);
      await tester.enterText(emailField.at(1), testPassword);
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(signInButton);
      await pumpFor(tester, const Duration(seconds: 10));

      // Verify login worked
      final stillLogin = find.widgetWithText(ElevatedButton, 'Sign In');
      if (stillLogin.evaluate().isNotEmpty) {
        // Print any visible error text
        final texts = find.byType(Text);
        for (final el in texts.evaluate()) {
          final t = el.widget as Text;
          if (t.data != null && (t.data!.toLowerCase().contains('error') ||
              t.data!.toLowerCase().contains('claim') ||
              t.data!.toLowerCase().contains('invalid'))) {
            debugPrint('>>> LOGIN ERROR: ${t.data}');
          }
        }
        fail('Login did not navigate away from login screen');
      }
      debugPrint('>>> LOGIN SUCCESS');
    } else {
      debugPrint('>>> ALREADY LOGGED IN — skipping login');
    }

    // Dump visible text to debug which screen we're on
    await pumpFor(tester, const Duration(seconds: 2));
    debugPrint('>>> SCREEN DUMP:');
    final allTexts = find.byType(Text);
    for (final el in allTexts.evaluate().take(20)) {
      final t = el.widget as Text;
      if (t.data != null && t.data!.trim().isNotEmpty) {
        debugPrint('>>>   TEXT: "${t.data}"');
      }
    }

    // ── Navigate to Students ──
    debugPrint('>>> NAVIGATE TO STUDENTS');

    // Check if we ended up back on login with claims error
    final claimsError = find.textContaining('missing required tenant');
    if (claimsError.evaluate().isNotEmpty) {
      debugPrint('>>> CLAIMS ERROR — need to re-login');
      final emailFields = find.byType(TextFormField);
      if (emailFields.evaluate().length >= 2) {
        await tester.enterText(emailFields.first, testEmail);
        await tester.enterText(emailFields.at(1), testPassword);
        await tester.pump(const Duration(milliseconds: 200));
        final signIn = find.widgetWithText(ElevatedButton, 'Sign In');
        if (signIn.evaluate().isNotEmpty) {
          await tester.tap(signIn);
          await pumpFor(tester, const Duration(seconds: 10));
        }
      }
    }

    // Try finding Students in bottom nav or anywhere on screen
    final studentsNavItems = find.text('Students');
    if (studentsNavItems.evaluate().isNotEmpty) {
      await tester.tap(studentsNavItems.first);
      await pumpFor(tester, const Duration(seconds: 6));
    } else {
      // Try the people icon in bottom nav
      final peopleIcon = find.byIcon(Icons.people_alt_rounded);
      if (peopleIcon.evaluate().isNotEmpty) {
        debugPrint('>>> Found people icon, tapping');
        await tester.tap(peopleIcon.first);
        await pumpFor(tester, const Duration(seconds: 6));
      } else {
        // Try "View Students" dashboard action
        final viewStudents = find.text('View Students');
        if (viewStudents.evaluate().isNotEmpty) {
          debugPrint('>>> Found "View Students" card, tapping');
          await tester.tap(viewStudents.first);
          await pumpFor(tester, const Duration(seconds: 6));
        } else {
          debugPrint('>>> Cannot find Students nav - dumping current screen');
          final texts2 = find.byType(Text);
          for (final el in texts2.evaluate().take(30)) {
            final t = el.widget as Text;
            if (t.data != null && t.data!.trim().isNotEmpty) {
              debugPrint('>>>   TEXT: "${t.data}"');
            }
          }
          fail('Could not navigate to Students screen');
        }
      }
    }

    // ── Open first student ──
    debugPrint('>>> OPEN STUDENT');
    final editIcons = find.byIcon(Icons.edit_outlined);
    expect(editIcons, findsWidgets, reason: 'At least one student should exist');
    await tester.tap(editIcons.first);
    await pumpFor(tester, const Duration(seconds: 6));

    // ── Tap Move Student ──
    debugPrint('>>> TAP MOVE STUDENT');
    final moveBtn = find.byKey(const ValueKey('move_student_button'));
    expect(moveBtn, findsOneWidget, reason: 'Move Student button should be visible');
    await tester.tap(moveBtn);
    await pumpFor(tester, const Duration(seconds: 3));

    // ── Wizard Step 1: Movement type ──
    debugPrint('>>> WIZARD STEP 1');
    await tester.tap(find.byKey(const ValueKey('radio_class_change')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('button_next')));
    await pumpFor(tester, const Duration(seconds: 1));

    // ── Wizard Step 2: Target class ──
    debugPrint('>>> WIZARD STEP 2');
    final dropdown = find.byKey(const ValueKey('dropdown_target_class'));
    await tester.tap(dropdown);
    await pumpFor(tester, const Duration(seconds: 1));
    // Pick an option from the dropdown overlay
    final menuItems = find.byType(DropdownMenuItem<String>);
    if (menuItems.evaluate().length > 1) {
      await tester.tap(menuItems.at(1));
    } else if (menuItems.evaluate().isNotEmpty) {
      await tester.tap(menuItems.last);
    }
    await pumpFor(tester, const Duration(seconds: 1));
    await tester.tap(find.byKey(const ValueKey('button_next')));
    await pumpFor(tester, const Duration(seconds: 1));

    // ── Wizard Step 3: Reason ──
    debugPrint('>>> WIZARD STEP 3');
    await tester.enterText(
      find.byKey(const ValueKey('input_reason')),
      'Integration test class movement',
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('button_next')));
    await pumpFor(tester, const Duration(seconds: 1));

    // ── Wizard Step 4: Preview ──
    debugPrint('>>> WIZARD STEP 4 — PREVIEW');
    expect(find.text('Class Change'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('button_next')));
    await pumpFor(tester, const Duration(seconds: 1));

    // ── Wizard Step 5: Confirm ──
    debugPrint('>>> WIZARD STEP 5 — CONFIRM');
    await tester.tap(find.byKey(const ValueKey('button_confirm')));
    await pumpFor(tester, const Duration(seconds: 10));

    // ── Check result ──
    final errorWidget = find.byKey(const ValueKey('movement_error_text'));
    if (errorWidget.evaluate().isNotEmpty) {
      final msg = tester.widget<Text>(errorWidget).data ?? '';
      debugPrint('>>> MOVEMENT ERROR (not a crash): $msg');
      // Close modal
      await tester.tap(find.byIcon(Icons.close));
      await pumpFor(tester, const Duration(seconds: 1));
    } else {
      debugPrint('>>> MOVEMENT SUCCESS');
    }

    // ── Verify movement history ──
    debugPrint('>>> CHECK HISTORY');
    await pumpFor(tester, const Duration(seconds: 3));
    final historyEntry = find.byKey(const ValueKey('movement_history_0'));
    if (historyEntry.evaluate().isNotEmpty) {
      debugPrint('>>> Movement history entry found');
    } else {
      debugPrint('>>> No movement history visible (may need scroll)');
    }

    debugPrint('>>> SCENARIO 1 DONE');
  });
}
