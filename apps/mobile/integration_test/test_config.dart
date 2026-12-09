class IntegrationTestConfig {
  IntegrationTestConfig._();

  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://ashram-api.quantum-rishi.com',
  );

  static const String integrationTestEmail = String.fromEnvironment(
    'INTEGRATION_TEST_EMAIL',
    defaultValue: '',
  );

  static const String integrationTestPassword = String.fromEnvironment(
    'INTEGRATION_TEST_PASSWORD',
    defaultValue: '',
  );

  static const String lifecycleTestStudentId = String.fromEnvironment(
    'LIFECYCLE_TEST_STUDENT_ID',
    defaultValue: '77b1f0a5-fbb5-409e-a84e-cd7adb5e3247',
  );

  static const String feeTestStudentId = String.fromEnvironment(
    'FEE_TEST_STUDENT_ID',
    defaultValue: '77b1f0a5-fbb5-409e-a84e-cd7adb5e3247',
  );

  static const String feeAcademicYear = String.fromEnvironment(
    'FEE_TEST_ACADEMIC_YEAR',
    defaultValue: '2026-2027',
  );

  static void requireAuthConfig() {
    final missing = <String>[];

    if (integrationTestEmail.trim().isEmpty) {
      missing.add('INTEGRATION_TEST_EMAIL');
    }
    if (integrationTestPassword.trim().isEmpty) {
      missing.add('INTEGRATION_TEST_PASSWORD');
    }

    if (missing.isNotEmpty) {
      throw StateError(
        'Missing required dart-define values: ${missing.join(', ')}',
      );
    }
  }
}
