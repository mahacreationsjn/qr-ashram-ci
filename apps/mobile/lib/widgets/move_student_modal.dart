import 'package:flutter/material.dart';

enum MovementType { sectionChange, classChange, academicPromotion }

class ClassOption {
  ClassOption({
    required this.id,
    required this.name,
    required this.section,
    required this.academicYear,
  });

  final String id;
  final String name;
  final String section;
  final String academicYear;

  String get label => '$name-$section';
}

class MoveStudentPayload {
  MoveStudentPayload({
    required this.type,
    required this.targetClassId,
    required this.reason,
    required this.effectiveDate,
    this.toAcademicYear,
  });

  final MovementType type;
  final String targetClassId;
  final String reason;
  final DateTime effectiveDate;
  final String? toAcademicYear;
}

class MoveStudentModal extends StatefulWidget {
  const MoveStudentModal({
    super.key,
    required this.currentClassName,
    required this.currentAcademicYear,
    required this.classOptions,
    required this.onSubmit,
  });

  final String currentClassName;
  final String currentAcademicYear;
  final List<ClassOption> classOptions;
  final Future<void> Function(MoveStudentPayload payload) onSubmit;

  static Future<void> show(
    BuildContext context, {
    required String currentClassName,
    required String currentAcademicYear,
    required List<ClassOption> classOptions,
    required Future<void> Function(MoveStudentPayload payload) onSubmit,
  }) {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => Dialog(
        insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 20),
        child: MoveStudentModal(
          currentClassName: currentClassName,
          currentAcademicYear: currentAcademicYear,
          classOptions: classOptions,
          onSubmit: onSubmit,
        ),
      ),
    );
  }

  @override
  State<MoveStudentModal> createState() => _MoveStudentModalState();
}

class _MoveStudentModalState extends State<MoveStudentModal> {
  int _step = 0;
  MovementType? _type;
  ClassOption? _target;
  DateTime _effectiveDate = DateTime.now();
  final TextEditingController _reasonCtrl = TextEditingController();
  final TextEditingController _promotionYearCtrl = TextEditingController();

  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _reasonCtrl.addListener(_onFieldChanged);
    _promotionYearCtrl.addListener(_onFieldChanged);
  }

  void _onFieldChanged() {
    setState(() {});
  }

  @override
  void dispose() {
    _reasonCtrl.removeListener(_onFieldChanged);
    _promotionYearCtrl.removeListener(_onFieldChanged);
    _reasonCtrl.dispose();
    _promotionYearCtrl.dispose();
    super.dispose();
  }

  String get _typeLabel {
    switch (_type) {
      case MovementType.sectionChange:
        return 'Section Change';
      case MovementType.classChange:
        return 'Class Change';
      case MovementType.academicPromotion:
        return 'Academic Promotion';
      default:
        return '';
    }
  }

  bool get _canContinue {
    if (_step == 0) return _type != null;
    if (_step == 1) return _target != null;
    if (_step == 2) {
      if (_reasonCtrl.text.trim().isEmpty) return false;
      if (_type == MovementType.academicPromotion &&
          _promotionYearCtrl.text.trim().isEmpty) {
        return false;
      }
      return true;
    }
    if (_step == 3) return true;
    return !_submitting;
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _effectiveDate,
      firstDate: DateTime(DateTime.now().year - 2, 1, 1),
      lastDate: DateTime(DateTime.now().year + 2, 12, 31),
    );
    if (picked != null) {
      setState(() => _effectiveDate = picked);
    }
  }

  Future<void> _submit() async {
    if (_type == null || _target == null) {
      setState(() => _error = 'Please complete all required steps.');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      await widget.onSubmit(
        MoveStudentPayload(
          type: _type!,
          targetClassId: _target!.id,
          reason: _reasonCtrl.text.trim(),
          effectiveDate: _effectiveDate,
          toAcademicYear: _type == MovementType.academicPromotion
              ? _promotionYearCtrl.text.trim()
              : null,
        ),
      );

      if (!mounted) return;
      Navigator.of(context).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Student moved successfully.')),
      );
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Widget _buildStepBody() {
    switch (_step) {
      case 0:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Step 1: Select movement type',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            RadioListTile<MovementType>(
              key: const ValueKey('radio_section_change'),
              value: MovementType.sectionChange,
              groupValue: _type,
              onChanged: (value) => setState(() => _type = value),
              title: const Text('Section change'),
              subtitle: const Text('Same class, different section'),
            ),
            RadioListTile<MovementType>(
              key: const ValueKey('radio_class_change'),
              value: MovementType.classChange,
              groupValue: _type,
              onChanged: (value) => setState(() => _type = value),
              title: const Text('Class change'),
              subtitle: const Text('Mid-year class change'),
            ),
            RadioListTile<MovementType>(
              key: const ValueKey('radio_academic_promotion'),
              value: MovementType.academicPromotion,
              groupValue: _type,
              onChanged: (value) => setState(() => _type = value),
              title: const Text('Academic promotion'),
              subtitle: const Text('Promotion to next academic year'),
            ),
          ],
        );
      case 1:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Step 2: Select target class',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              key: const ValueKey('dropdown_target_class'),
              value: _target?.id,
              items: widget.classOptions
                  .map(
                    (c) => DropdownMenuItem<String>(
                      value: c.id,
                      child: Text('${c.label} (${c.academicYear})'),
                    ),
                  )
                  .toList(),
              onChanged: (value) {
                final selected = widget.classOptions
                    .where((c) => c.id == value)
                    .firstOrNull;
                setState(() => _target = selected);
              },
              decoration: const InputDecoration(labelText: 'Target class'),
            ),
          ],
        );
      case 2:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Step 3: Enter reason',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('input_reason'),
              controller: _reasonCtrl,
              onChanged: (_) => setState(() {}),
              minLines: 3,
              maxLines: 5,
              decoration: const InputDecoration(
                labelText: 'Reason',
                hintText: 'Enter movement reason',
              ),
            ),
            const SizedBox(height: 12),
            InkWell(
              key: const ValueKey('input_effective_date'),
              onTap: _pickDate,
              child: InputDecorator(
                decoration: const InputDecoration(labelText: 'Effective date'),
                child: Text(_formatDate(_effectiveDate)),
              ),
            ),
            if (_type == MovementType.academicPromotion) ...[
              const SizedBox(height: 12),
              TextField(
                key: const ValueKey('input_promotion_year'),
                controller: _promotionYearCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  labelText: 'To academic year',
                  hintText: 'YYYY-YY',
                ),
              ),
            ],
          ],
        );
      case 3:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Step 4: Movement Preview',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            _previewRow('Type', _typeLabel),
            _previewRow('From class', widget.currentClassName),
            _previewRow('To class', _target?.label ?? ''),
            _previewRow(
              'Academic year',
              '${widget.currentAcademicYear} -> ${_target?.academicYear ?? ''}',
            ),
            _previewRow('Reason', _reasonCtrl.text.trim()),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: Colors.amber.shade50,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.amber.shade300),
              ),
              child: const Text(
                'Warning: This action will be recorded permanently',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        );
      default:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Step 5: Confirm',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            const Text('Click confirm to complete student movement.'),
            const SizedBox(height: 8),
            if (_error != null)
              Text(
                key: const ValueKey('movement_error_text'),
                _error!,
                style: const TextStyle(color: Colors.red),
              ),
          ],
        );
    }
  }

  Widget _previewRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(
              label,
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
          ),
          Expanded(child: Text(value)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 560,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Move Student',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                  ),
                ),
                IconButton(
                  onPressed: _submitting
                      ? null
                      : () => Navigator.of(context).pop(),
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerLeft,
              child: Text('Step ${_step + 1} of 5'),
            ),
            const SizedBox(height: 12),
            _buildStepBody(),
            const SizedBox(height: 20),
            Row(
              children: [
                TextButton(
                  key: const ValueKey('button_back'),
                  onPressed: _submitting
                      ? null
                      : () {
                          if (_step == 0) {
                            Navigator.of(context).pop();
                          } else {
                            setState(() => _step -= 1);
                          }
                        },
                  child: Text(_step == 0 ? 'Cancel' : 'Back'),
                ),
                const Spacer(),
                if (_step < 4)
                  ElevatedButton(
                    key: const ValueKey('button_next'),
                    onPressed: !_canContinue || _submitting
                        ? null
                        : () => setState(() => _step += 1),
                    child: const Text('Next'),
                  ),
                if (_step == 4)
                  ElevatedButton(
                    key: const ValueKey('button_confirm'),
                    onPressed: _submitting ? null : _submit,
                    child: _submitting
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Confirm'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  static String _formatDate(DateTime date) {
    final y = date.year.toString().padLeft(4, '0');
    final m = date.month.toString().padLeft(2, '0');
    final d = date.day.toString().padLeft(2, '0');
    return '$y-$m-$d';
  }
}

extension _FirstWhereOrNullExtension<E> on Iterable<E> {
  E? get firstOrNull {
    final iterator = this.iterator;
    if (iterator.moveNext()) {
      return iterator.current;
    }
    return null;
  }
}
