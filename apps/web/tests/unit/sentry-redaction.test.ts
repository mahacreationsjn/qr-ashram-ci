import { afterEach, expect, it, vi } from "vitest";

const { init, replayIntegration } = vi.hoisted(() => ({
  init: vi.fn(),
  replayIntegration: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({ init, replayIntegration }));

afterEach(() => vi.clearAllMocks());

it.each([
  ["client", () => import("../../sentry.client.config")],
  ["server", () => import("../../sentry.server.config")],
  ["edge", () => import("../../sentry.edge.config")],
] as const)("redacts Sentry events and breadcrumbs in the %s runtime", async (runtime, loadConfig) => {
  await loadConfig();
  expect(init).toHaveBeenCalledOnce();
  const [options] = init.mock.calls[0];
  const event = { message: "ID 123456789012", extra: { contactEmail: "example@example.invalid" } };
  expect(options.sendDefaultPii).toBe(false);
  expect(options.dataCollection.userInfo).toBe(false);
  expect(options.beforeSend(event)).toEqual({
    message: "ID [AADHAAR]",
    extra: { contactEmail: "[REDACTED]" },
  });
  expect(event.message).toBe("ID 123456789012");
  expect(options.beforeBreadcrumb({ message: "Call +91 9876543210", data: { phone: "value" } }))
    .toEqual({ message: "Call [PHONE]", data: { phone: "[REDACTED]" } });
  if (runtime === "client") {
    expect(replayIntegration).toHaveBeenCalledWith({ maskAllText: true, blockAllMedia: true });
  }
});
