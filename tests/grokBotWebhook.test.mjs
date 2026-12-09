import test from "node:test";
import assert from "node:assert/strict";

import {
  buildGrokBotAlertPayload,
  normalizeGrokBotAuthorization,
  resolveGrokBotWebhookConfig,
  sendGrokBotAlert,
} from "../app/lib/grokBotWebhook.js";

const URL_VALUE = "https://api2.cursor.sh/automations/webhook/1fbe6bce-f3ca-11f1-a83f-1254d1a6b4db";

test("normalizeGrokBotAuthorization accepts a full header, a bearer value, or a bare token", () => {
  assert.equal(normalizeGrokBotAuthorization("Authorization: Bearer abc123"), "Bearer abc123");
  assert.equal(normalizeGrokBotAuthorization("bearer abc123"), "Bearer abc123");
  assert.equal(normalizeGrokBotAuthorization("abc123"), "Bearer abc123");
  assert.equal(normalizeGrokBotAuthorization("   "), "");
});

test("resolveGrokBotWebhookConfig needs an https URL and a secret", () => {
  assert.equal(resolveGrokBotWebhookConfig({}), null);
  assert.equal(resolveGrokBotWebhookConfig({ GROK_BOT_WEBHOOK_URL: URL_VALUE }), null);
  assert.equal(
    resolveGrokBotWebhookConfig({ GROK_BOT_WEBHOOK_URL: "http://example.com/x", GROK_BOT_WEBHOOK_SECRET: "t" }),
    null,
  );
  assert.deepEqual(
    resolveGrokBotWebhookConfig({ GROK_BOT_WEBHOOK_URL: ` ${URL_VALUE} `, GROK_BOT_WEBHOOK_SECRET: "t" }),
    { url: URL_VALUE, authorization: "Bearer t" },
  );
});

test("buildGrokBotAlertPayload sends subject and body in the context field", () => {
  const payload = buildGrokBotAlertPayload({
    subject: "No activity for 2h — Ahmed (SM001) — 2026-12-09",
    text: "Ahmed (SM001) has no visit logged.",
  });
  assert.deepEqual(Object.keys(payload), ["context"]);
  assert.match(payload.context, /^No activity for 2h/);
  assert.match(payload.context, /Ahmed \(SM001\) has no visit logged\./);
});

test("sendGrokBotAlert posts JSON with the bearer header and returns the agent id", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ backgroundComposerId: "agent-1" }),
    };
  };
  const result = await sendGrokBotAlert(
    { url: URL_VALUE, authorization: "Bearer t" },
    { subject: "S", text: "T" },
    { fetchImpl },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, URL_VALUE);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer t");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), { context: "S\n\nT" });
  assert.deepEqual(result, { provider: "grok_bot", agentId: "agent-1" });
});

test("sendGrokBotAlert throws on a non-OK response without echoing the secret", async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(
    () => sendGrokBotAlert({ url: URL_VALUE, authorization: "Bearer supersecret" }, { subject: "S", text: "T" }, { fetchImpl }),
    (error) => {
      assert.match(error.message, /HTTP 401/);
      assert.doesNotMatch(error.message, /supersecret/);
      return true;
    },
  );
});
