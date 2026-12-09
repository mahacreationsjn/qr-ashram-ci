import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'config/env.dart';
import 'config/router.dart';
import 'config/theme.dart';
import 'services/file_logger.dart';
import 'services/mobile_session.dart';
import 'services/notification_service.dart';

/// Whether Supabase SDK initialized successfully.
bool supabaseReady = false;
final mobileSessionController = MobileSessionController();

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  FlutterError.onError = (details) {
    FlutterError.presentError(details);
    FileLogger.instance.error(
      'Flutter framework error',
      error: details.exception,
    );
  };

  PlatformDispatcher.instance.onError = (error, stack) {
    FileLogger.instance.error('Uncaught platform error', error: error);
    return false;
  };

  await FileLogger.instance.init();
  await FileLogger.instance.action('Startup sequence initialized');

  // Supabase init — 3-second timeout so the app never hangs on bad config/DNS
  if (!Env.hasValidSupabaseConfig) {
    debugPrint('Supabase config missing/invalid — continuing in demo/offline mode');
    await FileLogger.instance.error('Supabase config missing or invalid');
  } else {
    try {
      await Supabase.initialize(
        url: Env.supabaseUrl,
        anonKey: Env.supabaseAnonKey,
      ).timeout(
        const Duration(seconds: 3),
        onTimeout: () {
          debugPrint('Supabase init timed out — continuing without backend');
          return Supabase.instance;
        },
      );
      supabaseReady = true;
      mobileSessionController.attach(Supabase.instance.client);
      await mobileSessionController.restoreSession();
      await FileLogger.instance.api('Supabase initialized successfully');
    } catch (e) {
      debugPrint('Supabase init failed (demo mode still works): $e');
      await FileLogger.instance.error('Supabase init failed', error: e);
    }
  }

  // Firebase + FCM — graceful init
  try {
    await Firebase.initializeApp();
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
    await NotificationService.instance.init();
    await FileLogger.instance.action('Firebase messaging initialized');
  } catch (e) {
    debugPrint('Firebase not configured, skipping FCM: $e');
    await FileLogger.instance.error('Firebase init skipped', error: e);
  }

  // Do not auto-sync attendance writes here.
  // Step 4 wires QR attendance through the idempotent mobile RPC.

  runApp(const QRAshramApp());
}

class QRAshramApp extends StatefulWidget {
  const QRAshramApp({super.key});

  @override
  State<QRAshramApp> createState() => _QRAshramAppState();
}

class _QRAshramAppState extends State<QRAshramApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && supabaseReady) {
      mobileSessionController.ensureFreshSession();
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'QR Ashram',
      debugShowCheckedModeBanner: false,
      theme: appTheme,
      routerConfig: router,
    );
  }
}
