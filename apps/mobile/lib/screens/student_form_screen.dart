import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/env.dart';
import '../services/class_movement_api.dart';
import '../services/file_logger.dart';
import '../services/mobile_admin_api.dart';
import '../widgets/move_student_modal.dart';

class StudentFormScreen extends StatefulWidget {
  final String? studentId;
  const StudentFormScreen({super.key, this.studentId});

  @override
  State<StudentFormScreen> createState() => _StudentFormScreenState();
}

class _StudentFormScreenState extends State<StudentFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _nameCtrl = TextEditingController();
  final _admissionCtrl = TextEditingController();
  final _rollCtrl = TextEditingController();

  late final ClassMovementApi _movementApi;
  late final MobileAdminApi _adminApi;

  bool _loading = false;
  bool _isDemo = false;
  bool _movementLoading = false;
  String _currentClassName = 'Unassigned';
  String _currentAcademicYear = '';
  String _enrollmentStatus = 'ACTIVE';
  String? _enrollmentStatusReason;
  String? _enrollmentStatusDate;
  String? _movementError;

  List<ClassOption> _classOptions = [];
  List<StudentMovementItem> _movementHistory = [];

  bool get _isEdit => widget.studentId != null && widget.studentId!.isNotEmpty;

  @override
  void initState() {
    super.initState();

    final apiBase = kIsWeb ? Uri.base.origin : Env.webBaseUrl;
    _movementApi = ClassMovementApi(baseUrl: apiBase);
    _adminApi = MobileAdminApi(baseUrl: apiBase);

    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final uri = GoRouterState.of(context).uri;
      _isDemo = uri.queryParameters['demo'] == 'true';
      if (_isEdit && !_isDemo) {
        await _loadExisting();
      }
    });
  }

  Future<void> _loadExisting() async {
    setState(() => _loading = true);

    try {
      final supabase = Supabase.instance.client;

      final profile =
          await supabase
              .from('profiles')
              .select('id, full_name')
              .eq('id', widget.studentId!)
              .eq('role', 'student')
              .single();

      final ext =
          await supabase
              .from('student_extensions')
              .select(
                'admission_number, roll_number, enrollment_status, enrollment_status_reason, enrollment_status_date',
              )
              .eq('profile_id', widget.studentId!)
              .maybeSingle();

      if (!mounted) return;
      _nameCtrl.text = (profile['full_name'] as String?) ?? '';
      _admissionCtrl.text = (ext?['admission_number'] as String?) ?? '';
      _rollCtrl.text = (ext?['roll_number'] as String?) ?? '';
      _enrollmentStatus = _normalizeLifecycleStatus(ext?['enrollment_status']);
      _enrollmentStatusReason = _normalizeOptionalText(
        ext?['enrollment_status_reason'],
      );
      _enrollmentStatusDate = _normalizeOptionalText(
        ext?['enrollment_status_date'],
      );

      await _loadMovementContext(includeClassOptions: true);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to load student details')),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadMovementContext({required bool includeClassOptions}) async {
    if (!_isEdit || _isDemo || widget.studentId == null) {
      return;
    }

    if (mounted) {
      setState(() {
        _movementLoading = true;
        _movementError = null;
      });
    }

    final supabase = Supabase.instance.client;

    List<ClassOption> nextClassOptions = _classOptions;
    String nextCurrentClassName = 'Unassigned';
    String nextCurrentAcademicYear = '';
    String nextEnrollmentStatus = _enrollmentStatus;
    String? nextEnrollmentStatusReason = _enrollmentStatusReason;
    String? nextEnrollmentStatusDate = _enrollmentStatusDate;
    List<StudentMovementItem> nextMovementHistory = _movementHistory;
    String? movementError;

    try {
      if (includeClassOptions) {
        final classesRaw = await supabase
            .from('classes')
            .select('id, name, section, academic_year')
            .isFilter('deleted_at', null)
            .order('name', ascending: true)
            .order('section', ascending: true);

        nextClassOptions =
            (classesRaw as List)
                .map((row) => Map<String, dynamic>.from(row as Map))
                .map(
                  (row) => ClassOption(
                    id: row['id'] as String,
                    name: (row['name'] as String?) ?? '',
                    section: (row['section'] as String?) ?? '',
                    academicYear: (row['academic_year'] as String?) ?? '',
                  ),
                )
                .toList();
      }

      final assignmentRowsRaw = await supabase
          .from('class_students')
          .select(
            'class_id, academic_year, classes(name, section, academic_year)',
          )
          .eq('student_profile_id', widget.studentId!)
          .isFilter('deleted_at', null)
          .order('created_at', ascending: false)
          .limit(1);

      final assignmentRows =
          (assignmentRowsRaw as List)
              .map((row) => Map<String, dynamic>.from(row as Map))
              .toList();

      if (assignmentRows.isNotEmpty) {
        final assignment = assignmentRows.first;
        Map<String, dynamic>? cls;
        final clsRaw = assignment['classes'];
        if (clsRaw is Map) {
          cls = Map<String, dynamic>.from(clsRaw);
        } else if (clsRaw is List && clsRaw.isNotEmpty) {
          cls = Map<String, dynamic>.from(clsRaw.first as Map);
        }

        final name = (cls?['name'] as String?) ?? '';
        final section = (cls?['section'] as String?) ?? '';

        nextCurrentClassName = [
          name,
          section,
        ].where((v) => v.trim().isNotEmpty).join('-');
        if (nextCurrentClassName.trim().isEmpty) {
          nextCurrentClassName = 'Unassigned';
        }

        nextCurrentAcademicYear =
            (assignment['academic_year'] as String?) ??
            (cls?['academic_year'] as String?) ??
            '';
      }

      final lifecycleRow =
          await supabase
              .from('student_extensions')
              .select(
                'enrollment_status, enrollment_status_reason, enrollment_status_date',
              )
              .eq('profile_id', widget.studentId!)
              .maybeSingle();

      if (lifecycleRow != null) {
        nextEnrollmentStatus = _normalizeLifecycleStatus(
          lifecycleRow['enrollment_status'],
        );
        nextEnrollmentStatusReason = _normalizeOptionalText(
          lifecycleRow['enrollment_status_reason'],
        );
        nextEnrollmentStatusDate = _normalizeOptionalText(
          lifecycleRow['enrollment_status_date'],
        );
      }
    } catch (_) {
      movementError = 'Unable to load class movement context';
    }

    try {
      nextMovementHistory = await _movementApi.getMovements(widget.studentId!);
    } on ClassMovementApiException catch (e) {
      movementError = e.message;
    } catch (_) {
      movementError ??= 'Unable to load movement history';
    }

    if (!mounted) return;

    setState(() {
      _classOptions = nextClassOptions;
      _currentClassName = nextCurrentClassName;
      _currentAcademicYear = nextCurrentAcademicYear;
      _enrollmentStatus = nextEnrollmentStatus;
      _enrollmentStatusReason = nextEnrollmentStatusReason;
      _enrollmentStatusDate = nextEnrollmentStatusDate;
      _movementHistory = nextMovementHistory;
      _movementError = movementError;
      _movementLoading = false;
    });
  }

  Future<void> _openMoveStudentModal() async {
    if (!_isEdit || _isDemo || widget.studentId == null) {
      return;
    }

    if (_classOptions.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No classes available for movement.')),
      );
      return;
    }

    await MoveStudentModal.show(
      context,
      currentClassName: _currentClassName,
      currentAcademicYear: _currentAcademicYear,
      classOptions: _classOptions,
      onSubmit: (payload) async {
        String type;
        switch (payload.type) {
          case MovementType.sectionChange:
            type = 'SECTION_CHANGE';
            break;
          case MovementType.classChange:
            type = 'CLASS_CHANGE';
            break;
          case MovementType.academicPromotion:
            type = 'ACADEMIC_PROMOTION';
            break;
        }

        final idempotencyKey =
            '${widget.studentId}-${payload.targetClassId}-${payload.effectiveDate.microsecondsSinceEpoch}';

        try {
          await FileLogger.instance.action(
            'moveStudent requested studentId=${widget.studentId!} type=$type targetClassId=${payload.targetClassId}',
          );

          await _movementApi.moveStudent(
            widget.studentId!,
            MoveStudentRequest(
              type: type,
              targetClassId: payload.targetClassId,
              reason: payload.reason,
              effectiveDate: payload.effectiveDate,
              toAcademicYear: payload.toAcademicYear,
            ),
            idempotencyKey: idempotencyKey,
          );

          await FileLogger.instance.api(
            'moveStudent success studentId=${widget.studentId!} type=$type',
          );

          await _loadMovementContext(includeClassOptions: false);
        } on ClassMovementApiException catch (e) {
          await FileLogger.instance.error(
            'moveStudent API failure status=${e.statusCode} code=${e.code ?? 'unknown'} message=${e.message}',
          );
          throw e.message;
        } catch (e) {
          await FileLogger.instance.error(
            'moveStudent unexpected failure studentId=${widget.studentId!}',
            error: e,
          );
          throw 'Unable to move student right now.';
        }
      },
    );
  }

  List<String> _allowedLifecycleTargets(String currentStatus) {
    switch (currentStatus) {
      case 'ACTIVE':
        return const ['SUSPENDED', 'LEFT'];
      case 'SUSPENDED':
        return const ['ACTIVE'];
      case 'LEFT':
        return const [];
      default:
        return const [];
    }
  }

  String _normalizeLifecycleStatus(dynamic value) {
    final status = value?.toString().trim().toUpperCase();
    if (status == 'ACTIVE' || status == 'LEFT' || status == 'SUSPENDED') {
      return status!;
    }
    return 'ACTIVE';
  }

  String? _normalizeOptionalText(dynamic value) {
    final text = value?.toString().trim();
    if (text == null || text.isEmpty) {
      return null;
    }
    return text;
  }

  String _statusLabel(String status) {
    switch (status) {
      case 'ACTIVE':
        return 'Active';
      case 'LEFT':
        return 'Left';
      case 'SUSPENDED':
        return 'Suspended';
      default:
        return status;
    }
  }

  Color _statusBackgroundColor(String status) {
    switch (status) {
      case 'ACTIVE':
        return Colors.green.shade50;
      case 'LEFT':
        return Colors.red.shade50;
      case 'SUSPENDED':
        return Colors.amber.shade50;
      default:
        return Colors.grey.shade100;
    }
  }

  Color _statusTextColor(String status) {
    switch (status) {
      case 'ACTIVE':
        return Colors.green.shade800;
      case 'LEFT':
        return Colors.red.shade800;
      case 'SUSPENDED':
        return Colors.amber.shade900;
      default:
        return Colors.grey.shade800;
    }
  }

  String _toIsoDate(DateTime date) {
    final y = date.year.toString().padLeft(4, '0');
    final m = date.month.toString().padLeft(2, '0');
    final d = date.day.toString().padLeft(2, '0');
    return '$y-$m-$d';
  }

  Future<void> _openLifecycleStatusModal() async {
    if (!_isEdit || _isDemo || widget.studentId == null) {
      return;
    }

    final allowedStatuses = _allowedLifecycleTargets(_enrollmentStatus);
    if (allowedStatuses.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'No lifecycle transitions are available for this status.',
          ),
        ),
      );
      return;
    }

    final reasonCtrl = TextEditingController();
    String selectedStatus = allowedStatuses.first;
    DateTime effectiveDate = DateTime.now();
    bool submitting = false;
    String? submitError;

    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (_, setDialogState) {
            final requiresReason =
                selectedStatus == 'LEFT' || selectedStatus == 'SUSPENDED';

            Future<void> submit() async {
              final reason = reasonCtrl.text.trim();
              if (requiresReason && reason.isEmpty) {
                setDialogState(() {
                  submitError =
                      'Reason is required when changing status to Left or Suspended.';
                });
                return;
              }

              setDialogState(() {
                submitting = true;
                submitError = null;
              });

              final idempotencyKey =
                  '${widget.studentId!}-lifecycle-$selectedStatus-${effectiveDate.microsecondsSinceEpoch}';

              try {
                await FileLogger.instance.action(
                  'changeLifecycleStatus requested studentId=${widget.studentId!} targetStatus=$selectedStatus',
                );

                final response = await _movementApi.changeLifecycleStatus(
                  widget.studentId!,
                  ChangeLifecycleRequest(
                    targetStatus: selectedStatus,
                    reason: reason,
                    effectiveDate: effectiveDate,
                  ),
                  idempotencyKey: idempotencyKey,
                );

                await FileLogger.instance.api(
                  'changeLifecycleStatus success studentId=${widget.studentId!} ${response.previousStatus}->${response.currentStatus}',
                );

                if (!mounted) {
                  return;
                }

                if (!dialogContext.mounted) {
                  return;
                }

                Navigator.of(dialogContext).pop();
                await _loadMovementContext(includeClassOptions: false);

                if (!mounted) {
                  return;
                }

                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(
                      'Enrollment status updated to ${_statusLabel(response.currentStatus)}.',
                    ),
                  ),
                );
              } on ClassMovementApiException catch (e) {
                await FileLogger.instance.error(
                  'changeLifecycleStatus API failure status=${e.statusCode} code=${e.code ?? 'unknown'} message=${e.message}',
                );
                if (dialogContext.mounted) {
                  setDialogState(() {
                    submitError = e.message;
                    submitting = false;
                  });
                }
              } catch (e) {
                await FileLogger.instance.error(
                  'changeLifecycleStatus unexpected failure studentId=${widget.studentId!}',
                  error: e,
                );
                if (dialogContext.mounted) {
                  setDialogState(() {
                    submitError = 'Unable to change status right now.';
                    submitting = false;
                  });
                }
              }
            }

            return AlertDialog(
              title: const Text('Change Enrollment Status'),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Current status: ${_statusLabel(_enrollmentStatus)}',
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      value: selectedStatus,
                      decoration: const InputDecoration(
                        labelText: 'New Status',
                      ),
                      items: allowedStatuses
                          .map(
                            (status) => DropdownMenuItem<String>(
                              value: status,
                              child: Text(_statusLabel(status)),
                            ),
                          )
                          .toList(growable: false),
                      onChanged:
                          submitting
                              ? null
                              : (value) {
                                if (value == null) return;
                                setDialogState(() {
                                  selectedStatus = value;
                                  submitError = null;
                                });
                              },
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: reasonCtrl,
                      enabled: !submitting,
                      minLines: 2,
                      maxLines: 4,
                      decoration: InputDecoration(
                        labelText: 'Reason',
                        hintText: 'Enter status change reason',
                        helperText:
                            requiresReason
                                ? 'Reason is required for this transition.'
                                : 'Optional',
                      ),
                    ),
                    const SizedBox(height: 12),
                    InkWell(
                      onTap:
                          submitting
                              ? null
                              : () async {
                                final picked = await showDatePicker(
                                  context: dialogContext,
                                  initialDate: effectiveDate,
                                  firstDate: DateTime(
                                    DateTime.now().year - 2,
                                    1,
                                    1,
                                  ),
                                  lastDate: DateTime(
                                    DateTime.now().year + 2,
                                    12,
                                    31,
                                  ),
                                );
                                if (picked == null) {
                                  return;
                                }
                                setDialogState(() {
                                  effectiveDate = picked;
                                });
                              },
                      child: InputDecorator(
                        decoration: const InputDecoration(
                          labelText: 'Effective Date',
                        ),
                        child: Text(_toIsoDate(effectiveDate)),
                      ),
                    ),
                    if (submitError != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        submitError!,
                        style: TextStyle(color: Colors.red.shade700),
                      ),
                    ],
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed:
                      submitting
                          ? null
                          : () => Navigator.of(dialogContext).pop(),
                  child: const Text('Cancel'),
                ),
                ElevatedButton(
                  onPressed: submitting ? null : submit,
                  child: Text(submitting ? 'Updating...' : 'Update Status'),
                ),
              ],
            );
          },
        );
      },
    );

    reasonCtrl.dispose();
  }

  String _classLabel(Map<String, dynamic> data) {
    final name = (data['name'] ?? '').toString().trim();
    final section = (data['section'] ?? '').toString().trim();
    if (name.isEmpty && section.isEmpty) return 'N/A';
    if (section.isEmpty) return name;
    return '$name-$section';
  }

  Widget _buildMovementTimeline() {
    if (!_isEdit || _isDemo) {
      return const SizedBox.shrink();
    }

    if (_movementLoading && _movementHistory.isEmpty) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 20),
        child: Center(child: CircularProgressIndicator()),
      );
    }

    if (_movementError != null) {
      return Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.red.shade50,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: Colors.red.shade200),
        ),
        child: Text(
          _movementError!,
          style: TextStyle(color: Colors.red.shade800),
        ),
      );
    }

    if (_movementHistory.isEmpty) {
      return Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.grey.shade100,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: Colors.grey.shade300),
        ),
        child: const Text('No class movements recorded yet.'),
      );
    }

    return Column(
      children:
          _movementHistory.asMap().entries.map((entry) {
            final index = entry.key;
            final item = entry.value;
            return Container(
              key: ValueKey('movement_history_$index'),
              width: double.infinity,
              margin: const EdgeInsets.only(top: 10),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: Colors.grey.shade300),
                color: Colors.white,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.blue.shade50,
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Text(
                          item.type,
                          style: TextStyle(
                            color: Colors.blue.shade800,
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Spacer(),
                      Text(
                        item.effectiveDate,
                        style: TextStyle(
                          color: Colors.grey.shade600,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    '${_classLabel(item.fromClass)} -> ${_classLabel(item.toClass)}',
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'By: ${(item.actor['fullName'] ?? '').toString()}',
                    style: TextStyle(color: Colors.grey.shade700, fontSize: 12),
                  ),
                  if (item.reason.trim().isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      item.reason,
                      style: TextStyle(
                        color: Colors.grey.shade700,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ],
              ),
            );
          }).toList(),
    );
  }

  Widget _buildEnrollmentStatusCard() {
    if (!_isEdit || _isDemo) {
      return const SizedBox.shrink();
    }

    final allowedTargets = _allowedLifecycleTargets(_enrollmentStatus);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Enrollment Status',
            style: TextStyle(fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 8,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 6,
                ),
                decoration: BoxDecoration(
                  color: _statusBackgroundColor(_enrollmentStatus),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Text(
                  _statusLabel(_enrollmentStatus),
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    color: _statusTextColor(_enrollmentStatus),
                  ),
                ),
              ),
              if (_enrollmentStatusDate != null)
                Text(
                  'Effective: $_enrollmentStatusDate',
                  style: TextStyle(color: Colors.grey.shade700, fontSize: 12),
                ),
            ],
          ),
          if (_enrollmentStatusReason != null) ...[
            const SizedBox(height: 8),
            Text(
              _enrollmentStatusReason!,
              style: TextStyle(color: Colors.grey.shade700, fontSize: 12),
            ),
          ],
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerRight,
            child: OutlinedButton.icon(
              key: const ValueKey('change_status_button'),
              onPressed:
                  _movementLoading || allowedTargets.isEmpty
                      ? null
                      : _openLifecycleStatusModal,
              icon: const Icon(Icons.manage_accounts_outlined),
              label: Text(
                allowedTargets.isEmpty
                    ? 'No Transition Available'
                    : 'Change Status',
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;

    if (_isDemo) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Demo mode: changes are not saved')),
      );
      return;
    }

    setState(() => _loading = true);
    try {
      if (_isEdit) {
        await _adminApi.updateStudent(
          widget.studentId!,
          StudentMutationRequest(
            fullName: _nameCtrl.text.trim(),
            admissionNumber: _admissionCtrl.text.trim(),
            rollNumber: _rollCtrl.text.trim(),
          ),
        );
      } else {
        await _adminApi.createStudent(
          StudentMutationRequest(
            fullName: _nameCtrl.text.trim(),
            admissionNumber: _admissionCtrl.text.trim(),
            rollNumber: _rollCtrl.text.trim(),
          ),
        );
      }

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(_isEdit ? 'Student updated' : 'Student created'),
        ),
      );
      final demoQ = _isDemo ? '?demo=true' : '';
      context.go('/students$demoQ');
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Save failed: $e')));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _admissionCtrl.dispose();
    _rollCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_isEdit ? 'Edit Student' : 'New Student')),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : Padding(
                padding: const EdgeInsets.all(16),
                child: Form(
                  key: _formKey,
                  child: ListView(
                    children: [
                      TextFormField(
                        controller: _nameCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Full Name',
                        ),
                        validator:
                            (v) =>
                                (v == null || v.trim().isEmpty)
                                    ? 'Name required'
                                    : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _admissionCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Admission Number',
                        ),
                        validator:
                            (v) =>
                                (v == null || v.trim().isEmpty)
                                    ? 'Admission number required'
                                    : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _rollCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Roll Number',
                        ),
                      ),

                      if (_isEdit && !_isDemo) ...[
                        const SizedBox(height: 16),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Colors.grey.shade300),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Current Class',
                                style: TextStyle(fontWeight: FontWeight.w600),
                              ),
                              const SizedBox(height: 6),
                              Text(
                                key: const ValueKey('current_class_label'),
                                _currentAcademicYear.trim().isEmpty
                                    ? _currentClassName
                                    : '$_currentClassName (${_currentAcademicYear.trim()})',
                              ),
                              const SizedBox(height: 10),
                              Align(
                                alignment: Alignment.centerRight,
                                child: OutlinedButton.icon(
                                  key: const ValueKey('move_student_button'),
                                  onPressed:
                                      _movementLoading
                                          ? null
                                          : _openMoveStudentModal,
                                  icon: const Icon(Icons.swap_horiz_rounded),
                                  label: const Text('Move Student'),
                                ),
                              ),
                            ],
                          ),
                        ),

                        const SizedBox(height: 12),
                        _buildEnrollmentStatusCard(),

                        const SizedBox(height: 16),
                        const Text(
                          'Movement History',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        _buildMovementTimeline(),
                      ],

                      const SizedBox(height: 20),
                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton(
                          onPressed: _save,
                          child: Text(
                            _isEdit ? 'Update Student' : 'Create Student',
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
    );
  }
}
