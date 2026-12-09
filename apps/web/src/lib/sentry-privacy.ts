import { redactSensitive } from "./redact";

export const sentryPrivacyOptions = {
  sendDefaultPii: false,
  // Sentry v11 uses dataCollection to control automatic capture.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    stackFrameVariables: false,
  },
  beforeSend: redactSensitive,
  beforeBreadcrumb: redactSensitive,
};
