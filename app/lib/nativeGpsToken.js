import crypto from "node:crypto";
import { getKsaDateString, ksaDayBounds } from "./workdayActivity.js";

const TOKEN_PREFIX = "mgps1.";
const KEY_DOMAIN = "madiba-native-gps-token-v1:";
const MAX_TTL_MS = 18 * 60 * 60 * 1000;
const MIN_TTL_MS = 2 * 60 * 60 * 1000;
const POST_MIDNIGHT_GRACE_MS = 60 * 60 * 1000;

export const NATIVE_GPS_PING_INTERVAL_MS = 15 * 60 * 1000;
export const NATIVE_GPS_MIN_SPACING_MS = 10 * 60 * 1000;

function deriveKey(secret) {
  const raw = String(secret || "").trim();
  if (!raw) {
    throw new Error("Native GPS token secret is not configured.");
  }
  return crypto.createHash("sha256").update(`${KEY_DOMAIN}${raw}`).digest();
}

export function isNativeGpsToken(token) {
  return typeof token === "string" && token.startsWith(TOKEN_PREFIX);
}

export function computeWorkdayTokenExpiryMs(nowMs = Date.now()) {
  const ksaDate = getKsaDateString(new Date(nowMs));
  const { endIso } = ksaDayBounds(ksaDate);
  const endOfDayMs = Date.parse(endIso) + POST_MIDNIGHT_GRACE_MS;
  const bounded = Math.min(endOfDayMs, nowMs + MAX_TTL_MS);
  return {
    ksaDate,
    expMs: Math.max(bounded, nowMs + MIN_TTL_MS),
  };
}

export function signNativeGpsToken({ userId, ksaDate, expMs, secret }) {
  const uid = String(userId || "").trim();
  if (!uid) throw new Error("userId is required");
  const resolved = expMs && ksaDate
    ? { ksaDate: String(ksaDate), expMs: Number(expMs) }
    : computeWorkdayTokenExpiryMs();

  const payloadJson = JSON.stringify({
    v: 1,
    uid,
    d: resolved.ksaDate,
    exp: resolved.expMs,
  });
  const payloadB64 = Buffer.from(payloadJson, "utf8").toString("base64url");
  const key = deriveKey(secret);
  const sigB64 = crypto
    .createHmac("sha256", key)
    .update(payloadB64)
    .digest("base64url");

  return {
    token: `${TOKEN_PREFIX}${payloadB64}.${sigB64}`,
    ksaDate: resolved.ksaDate,
    expMs: resolved.expMs,
  };
}

export function verifyNativeGpsToken(token, { nowMs = Date.now(), secret } = {}) {
  if (!isNativeGpsToken(token)) {
    return { valid: false, reason: "invalid_prefix" };
  }

  const body = token.slice(TOKEN_PREFIX.length);
  const dot = body.indexOf(".");
  if (dot <= 0 || dot === body.length - 1 || body.indexOf(".", dot + 1) !== -1) {
    return { valid: false, reason: "malformed" };
  }

  const payloadB64 = body.slice(0, dot);
  const sigB64 = body.slice(dot + 1);

  let expectedSig;
  try {
    const key = deriveKey(secret);
    expectedSig = crypto.createHmac("sha256", key).update(payloadB64).digest();
  } catch {
    return { valid: false, reason: "missing_secret" };
  }

  let actualSig;
  try {
    actualSig = Buffer.from(sigB64, "base64url");
  } catch {
    return { valid: false, reason: "bad_signature_encoding" };
  }

  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return { valid: false, reason: "bad_signature" };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "bad_payload" };
  }

  const userId = String(payload?.uid || "").trim();
  const expMs = Number(payload?.exp || 0);
  const ksaDate = String(payload?.d || "").trim();

  if (payload?.v !== 1 || !userId || !Number.isFinite(expMs)) {
    return { valid: false, reason: "incomplete_payload" };
  }

  if (expMs <= nowMs) {
    return { valid: false, reason: "expired" };
  }

  return {
    valid: true,
    userId,
    ksaDate,
    expMs,
  };
}
