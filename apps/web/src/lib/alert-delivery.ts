import { createClient } from "@supabase/supabase-js";
import { sendTelegramAlert } from "@/lib/telegram";

export type AlertPriority = "P1" | "P2" | "P3";

type DeliveryPolicy = {
  cooldownMinutes: number;
  email: boolean;
  repeats: boolean;
  label: "critical" | "warning" | "info";
};

const DELIVERY_POLICY: Record<AlertPriority, DeliveryPolicy> = {
  P1: { cooldownMinutes: 10, email: true, repeats: true, label: "critical" },
  P2: { cooldownMinutes: 240, email: true, repeats: true, label: "warning" },
  P3: { cooldownMinutes: 1440, email: false, repeats: false, label: "info" },
};

function getRequiredEnv(name: string): string | null {
  return process.env[name] ?? null;
}

function buildMessage(input: {
  priority: AlertPriority;
  alertType: string;
  description: string;
  metrics?: Record<string, string | number | boolean>;
}): string {
  const lines = [
    `Severity: ${DELIVERY_POLICY[input.priority].label.toUpperCase()} (${input.priority})`,
    `Type: ${input.alertType}`,
    `Timestamp: ${new Date().toISOString()}`,
    "",
    `Action: ${input.description}`,
  ];

  if (input.metrics && Object.keys(input.metrics).length > 0) {
    lines.push("", "Key metrics:");
    for (const [key, value] of Object.entries(input.metrics)) {
      lines.push(`- ${key}: ${value}`);
    }
  }

  return lines.join("\n");
}

async function sendAlertEmail(subject: string, text: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ALERT_EMAIL_TO;
  const from = process.env.ALERT_EMAIL_FROM ?? "alerts@qr-ashram.local";
  if (!apiKey || !to) return;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
    }),
  });

  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    console.error(`[alert-delivery] email failed (${res.status}): ${msg}`);
  }
}

export async function dispatchEscalatedAlert(input: {
  priority: AlertPriority;
  alertType: string;
  description: string;
  metrics?: Record<string, string | number | boolean>;
}): Promise<{ sent: boolean; reason?: string }> {
  const policy = DELIVERY_POLICY[input.priority];
  const payload = {
    priority: input.priority,
    type: input.alertType,
    description: input.description,
    metrics: input.metrics ?? {},
  };

  try {
    let shouldSend = true;
    const supabaseUrl = getRequiredEnv("NEXT_PUBLIC_SUPABASE_URL");
    const serviceRoleKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");

    if (supabaseUrl && serviceRoleKey) {
      const supabase = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false },
      });

      const { data, error } = await supabase.rpc("mark_alert_delivery_if_due", {
        p_alert_type: input.alertType,
        p_priority: input.priority,
        p_cooldown_minutes: policy.cooldownMinutes,
        p_payload: payload,
      });

      if (error) {
        // Fail-safe: log and continue delivery so alerting still works during migration drift.
        console.error("[alert-delivery] policy check failed", error);
      } else {
        shouldSend = Boolean(data);
      }
    }

    if (!shouldSend) {
      return {
        sent: false,
        reason: policy.repeats ? "cooldown" : "already_sent",
      };
    }

    const textMessage = buildMessage({
      priority: input.priority,
      alertType: input.alertType,
      description: input.description,
      metrics: input.metrics,
    });

    await sendTelegramAlert({
      alertType: `${input.priority} — ${input.alertType}`,
      description: input.description,
      metrics: {
        severity: DELIVERY_POLICY[input.priority].label,
        ...(input.metrics ?? {}),
      },
    });

    if (policy.email) {
      await sendAlertEmail(`[${input.priority}] ${input.alertType}`, textMessage);
    }

    return { sent: true };
  } catch (error) {
    // Fail-safe: never break business flow due to delivery layer issues.
    console.error("[alert-delivery] dispatch failed (swallowed)", error);
    return { sent: false, reason: "delivery_error" };
  }
}
