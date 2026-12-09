// Grok Bot (Cursor Automations) incoming webhook for field activity alerts.
// Env: GROK_BOT_WEBHOOK_URL (https endpoint) and GROK_BOT_WEBHOOK_SECRET
// (full "Authorization: Bearer ..." value or just the token). Never log either value.

export const GROK_BOT_WEBHOOK_TIMEOUT_MS = 15000;

export function normalizeGrokBotAuthorization(raw) {
  let value = String(raw || "").trim();
  if (!value) return "";
  value = value.replace(/^authorization\s*:\s*/i, "").trim();
  if (!value) return "";
  if (/^bearer\s+/i.test(value)) return value.replace(/^bearer\s+/i, "Bearer ");
  return `Bearer ${value}`;
}

export function resolveGrokBotWebhookConfig(env = process.env) {
  const url = String(env.GROK_BOT_WEBHOOK_URL || "").trim();
  const authorization = normalizeGrokBotAuthorization(env.GROK_BOT_WEBHOOK_SECRET);
  if (!url || !authorization || !/^https:\/\//i.test(url)) return null;
  return { url, authorization };
}

export function buildGrokBotAlertPayload(message = {}) {
  const subject = String(message.subject || "").trim();
  const text = String(message.text || "").trim();
  return { context: [subject, text].filter(Boolean).join("\n\n") };
}

export async function sendGrokBotAlert(config, message, {
  fetchImpl = fetch,
  timeoutMs = GROK_BOT_WEBHOOK_TIMEOUT_MS,
} = {}) {
  if (!config?.url || !config?.authorization) {
    throw new Error("Grok Bot webhook is not configured.");
  }
  const response = await fetchImpl(config.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: config.authorization,
    },
    body: JSON.stringify(buildGrokBotAlertPayload(message)),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Grok Bot webhook returned HTTP ${response.status}.`);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { provider: "grok_bot", agentId: data?.backgroundComposerId || null };
}
