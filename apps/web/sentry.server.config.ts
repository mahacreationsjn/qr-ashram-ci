// Sentry server-side configuration
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { sentryPrivacyOptions } from "./src/lib/sentry-privacy";

Sentry.init({
  ...sentryPrivacyOptions,
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,

  // Only send events when DSN is configured
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
});
