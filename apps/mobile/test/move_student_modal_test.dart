import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:qr_ashram_mobile/widgets/move_student_modal.dart';

/// Pumps MoveStudentModal inside a minimal MaterialApp dialog.
Future<void> _pumpModal(
  WidgetTester tester, {
  required List<ClassOption> classOptions,
  Future<void> Function(MoveStudentPayload)? onSubmit,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (context) {
            // Launch modal immediately once the frame settles.
            WidgetsBinding.instance.addPostFrameCallback((_) {
              MoveStudentModal.show(
                context,
                currentClassName: 'Class 1-A',
                currentAcademicYear: '2025-26',
                classOptions: classOptions,
                onSubmit: onSubmit ?? (_) async {},
              );
            });
            return const SizedBox.shrink();
          },
        ),
      ),
    ),
  );
  // Let the post-frame callback fire and the dialog animation settle.
  await tester.pumpAndSettle();
}

/// Helper: selects movement type and advances past step 0.
Future<void> _selectTypeAndAdvance(WidgetTester tester, String radioKey) async {
  await tester.tap(find.byKey(ValueKey(radioKey)));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const ValueKey('button_next')));
  await tester.pumpAndSettle();
}

/// Helper: picks a class from the dropdown and advances past step 1.
Future<void> _selectClassAndAdvance(WidgetTester tester, String displayText) async {
  // Open the dropdown
  await tester.tap(find.byKey(const ValueKey('dropdown_target_class')));
  await tester.pumpAndSettle();

  // In Flutter's dropdown overlay, items may be duplicated (button + overlay).
  final matches = find.text(displayText);
  final matchCount = matches.evaluate().length;

  if (matchCount > 1) {
    await tester.tap(matches.last);
  } else if (matchCount == 1) {
    await tester.tap(matches.first);
  } else {
    fail('Could not find dropdown item with text "$displayText"');
  }
  await tester.pumpAndSettle();

  await tester.tap(find.byKey(const ValueKey('button_next')));
  await tester.pumpAndSettle();
}

/// Helper: enters reason and advances past step 2.
Future<void> _enterReasonAndAdvance(WidgetTester tester, String reason) async {
  await tester.enterText(find.byKey(const ValueKey('input_reason')), reason);
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const ValueKey('button_next')));
  await tester.pumpAndSettle();
}

final _sampleClasses = [
  ClassOption(id: 'cls-1a', name: 'Class 1', section: 'A', academicYear: '2025-26'),
  ClassOption(id: 'cls-1b', name: 'Class 1', section: 'B', academicYear: '2025-26'),
  ClassOption(id: 'cls-2a', name: 'Class 2', section: 'A', academicYear: '2025-26'),
  ClassOption(id: 'cls-2b', name: 'Class 2', section: 'B', academicYear: '2025-26'),
];

void main() {
  group('MoveStudentModal', () {
    testWidgets('Step 0: renders movement type radio options', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      // Modal title
      expect(find.text('Move Student'), findsOneWidget);
      expect(find.text('Step 1 of 5'), findsOneWidget);

      // Three radio tiles found by ValueKey
      expect(find.byKey(const ValueKey('radio_section_change')), findsOneWidget);
      expect(find.byKey(const ValueKey('radio_class_change')), findsOneWidget);
      expect(find.byKey(const ValueKey('radio_academic_promotion')), findsOneWidget);

      // Next button exists but disabled (no type selected)
      final nextButton = find.byKey(const ValueKey('button_next'));
      expect(nextButton, findsOneWidget);
      expect(
        tester.widget<ElevatedButton>(nextButton).onPressed,
        isNull,
        reason: 'Next should be disabled until a type is selected',
      );
    });

    testWidgets('Step 0 → 1: selecting type enables Next and advances', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      // Tap "Class change" radio
      await tester.tap(find.byKey(const ValueKey('radio_class_change')));
      await tester.pumpAndSettle();

      // Next should now be enabled
      final nextButton = find.byKey(const ValueKey('button_next'));
      expect(tester.widget<ElevatedButton>(nextButton).onPressed, isNotNull);

      // Advance to step 1
      await tester.tap(nextButton);
      await tester.pumpAndSettle();

      expect(find.text('Step 2 of 5'), findsOneWidget);
      expect(find.byKey(const ValueKey('dropdown_target_class')), findsOneWidget);
    });

    testWidgets('Step 1: class dropdown renders all options', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      // Select type and advance
      await tester.tap(find.byKey(const ValueKey('radio_class_change')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('button_next')));
      await tester.pumpAndSettle();

      // Open the dropdown
      await tester.tap(find.byKey(const ValueKey('dropdown_target_class')));
      await tester.pumpAndSettle();

      // All 4 class options visible in the overlay
      expect(find.text('Class 1-A (2025-26)'), findsWidgets);
      expect(find.text('Class 2-A (2025-26)'), findsWidgets);
    });

    testWidgets('Step 2: reason input and effective date visible', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      await _selectTypeAndAdvance(tester, 'radio_class_change');
      await _selectClassAndAdvance(tester, 'Class 2-A (2025-26)');

      // Step 2
      expect(find.text('Step 3 of 5'), findsOneWidget);
      expect(find.byKey(const ValueKey('input_reason')), findsOneWidget);
      expect(find.byKey(const ValueKey('input_effective_date')), findsOneWidget);

      // Next disabled until reason entered
      final nextButton = find.byKey(const ValueKey('button_next'));
      expect(tester.widget<ElevatedButton>(nextButton).onPressed, isNull);

      // Enter reason
      await tester.enterText(find.byKey(const ValueKey('input_reason')), 'Test movement reason');
      await tester.pumpAndSettle();

      // Now Next is enabled
      expect(tester.widget<ElevatedButton>(nextButton).onPressed, isNotNull);
    });

    testWidgets('Step 3: preview shows correct summary', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      await _selectTypeAndAdvance(tester, 'radio_class_change');
      await _selectClassAndAdvance(tester, 'Class 2-A (2025-26)');
      await _enterReasonAndAdvance(tester, 'Performance upgrade');

      // Step 3 — preview
      expect(find.text('Step 4 of 5'), findsOneWidget);
      expect(find.text('Class Change'), findsOneWidget);
      expect(find.text('Class 1-A'), findsOneWidget);
      expect(find.text('Class 2-A'), findsOneWidget);
      expect(find.text('Performance upgrade'), findsOneWidget);
    });

    testWidgets('Step 4: confirm calls onSubmit with correct payload', (tester) async {
      MoveStudentPayload? captured;

      await _pumpModal(
        tester,
        classOptions: _sampleClasses,
        onSubmit: (payload) async {
          captured = payload;
        },
      );

      await _selectTypeAndAdvance(tester, 'radio_class_change');
      await _selectClassAndAdvance(tester, 'Class 2-A (2025-26)');
      await _enterReasonAndAdvance(tester, 'Student advanced');

      // Step 3 → advance to step 4
      await tester.tap(find.byKey(const ValueKey('button_next')));
      await tester.pumpAndSettle();

      // Step 4 — confirm
      expect(find.text('Step 5 of 5'), findsOneWidget);
      final confirmButton = find.byKey(const ValueKey('button_confirm'));
      expect(confirmButton, findsOneWidget);

      await tester.tap(confirmButton);
      await tester.pumpAndSettle();

      // Verify payload
      expect(captured, isNotNull);
      expect(captured!.type, MovementType.classChange);
      expect(captured!.targetClassId, 'cls-2a');
      expect(captured!.reason, 'Student advanced');
      expect(captured!.toAcademicYear, isNull);
    });

    testWidgets('onSubmit error is displayed in step 4', (tester) async {
      await _pumpModal(
        tester,
        classOptions: _sampleClasses,
        onSubmit: (_) async {
          throw 'Class change must stay in the same academic year.';
        },
      );

      await _selectTypeAndAdvance(tester, 'radio_class_change');
      await _selectClassAndAdvance(tester, 'Class 2-A (2025-26)');
      await _enterReasonAndAdvance(tester, 'Test');

      // Step 3 → step 4
      await tester.tap(find.byKey(const ValueKey('button_next')));
      await tester.pumpAndSettle();

      // Confirm — should trigger error
      await tester.tap(find.byKey(const ValueKey('button_confirm')));
      await tester.pumpAndSettle();

      // Error text displayed
      final errorWidget = find.byKey(const ValueKey('movement_error_text'));
      expect(errorWidget, findsOneWidget);
      expect(
        tester.widget<Text>(errorWidget).data,
        contains('Class change must stay in the same academic year'),
      );
    });

    testWidgets('Back button navigates to previous step', (tester) async {
      await _pumpModal(tester, classOptions: _sampleClasses);

      // Step 0 → Back label says "Cancel"
      expect(find.text('Cancel'), findsOneWidget);

      // Advance to step 1
      await tester.tap(find.byKey(const ValueKey('radio_class_change')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('button_next')));
      await tester.pumpAndSettle();

      expect(find.text('Step 2 of 5'), findsOneWidget);
      // Now label says "Back"
      expect(find.text('Back'), findsOneWidget);

      // Tap back
      await tester.tap(find.byKey(const ValueKey('button_back')));
      await tester.pumpAndSettle();

      // Returns to step 0
      expect(find.text('Step 1 of 5'), findsOneWidget);
    });
  });
}
