// Structured logger — Pino
// JSON logs in production; pretty-printed in development.
// Every log line carries tenant_id + user_id for audit trail.

import pino from "pino";
import { redactSensitive } from "./redact";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  formatters: { log: redactSensitive },
  hooks: {
    logMethod(args, method) {
      if (args[0] instanceof Error) {
        args[1] ??= args[0].message;
        args[0] = { err: args[0] };
      }
      args.forEach((arg, index) => {
        args[index] = redactSensitive(arg);
      });
      method.apply(this, args);
    },
  },
  level: process.env.LOG_LEVEL ?? (isProduction ? "info" : "debug"),
  ...(isProduction
    ? {} // JSON to stdout — consumed by log aggregator
    : { transport: { target: "pino-pretty", options: { colorize: true } } }),
});

/** Create a child logger bound to a request context */
export function actionLogger(meta: {
  action: string;
  tenantId?: string;
  userId?: string;
}) {
  return logger.child({
    action: meta.action,
    tenant_id: meta.tenantId,
    user_id: meta.userId,
  });
}
