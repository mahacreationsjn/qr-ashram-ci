// Telegram alert notifications
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from env.
// All functions are fail-safe: errors are swallowed so callers are never disrupted.

export interface TelegramAlertInput {
  /** Short label that appears as the alert heading. */
  alertType: string;
  /** One-sentence description of what happened. */
  description: string;
  /** Optional key=value pairs shown as bullet points. */
  metrics?: Record<string, string | number | boolean>;
}

/** Escape characters that have meaning in Telegram HTML parse mode. */
function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildTimestamp(): string {
  return new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

async function sendTelegramMessage(text: string): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return; // unconfigured — silent no-op

  const res = await fetch(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
    }
  );

  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    console.error(`[telegram] sendMessage failed (${res.status}): ${msg}`);
  }
}

/**
 * Send a structured Telegram alert.
 * Fire-and-forget — never throws; Telegram failures are logged but swallowed.
 *
 * Message format:
 *   🔴 <b>ALERT TYPE</b>
 *   <i>27 Mar 2026, 14:30:00 IST</i>
 *
 *   Description text
 *
 *   <b>Key Metrics:</b>
 *   • metric_name = value
 */
export async function sendTelegramAlert(
  input: TelegramAlertInput
): Promise<void> {
  try {
    const lines: string[] = [
      `🔴 <b>${escapeHtml(input.alertType)}</b>`,
      `<i>${buildTimestamp()} IST</i>`,
      ``,
      escapeHtml(input.description),
    ];

    const metrics = input.metrics;
    if (metrics && Object.keys(metrics).length > 0) {
      lines.push(``);
      lines.push(`<b>Key Metrics:</b>`);
      for (const [key, value] of Object.entries(metrics)) {
        lines.push(`• ${escapeHtml(key)} = <code>${escapeHtml(String(value))}</code>`);
      }
    }

    await sendTelegramMessage(lines.join("\n"));
  } catch (err) {
    // Fail-safe: never propagate Telegram errors to callers.
    console.error("[telegram] sendTelegramAlert error (swallowed):", err);
  }
}
