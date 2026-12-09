import test from "node:test";
import assert from "node:assert/strict";
import {
  isNativeGpsToken,
  signNativeGpsToken,
  verifyNativeGpsToken,
  computeWorkdayTokenExpiryMs,
} from "../app/lib/nativeGpsToken.js";

const SECRET = "test-service-role-secret-value";

test("signNativeGpsToken and verifyNativeGpsToken round-trip", () => {
  const nowMs = Date.parse("2026-12-09T07:00:00.000Z");
  const { token, expMs, ksaDate } = signNativeGpsToken({
    userId: "user-123",
    ksaDate: "2026-12-09",
    expMs: nowMs + 6 * 60 * 60 * 1000,
    secret: SECRET,
  });

  assert.equal(isNativeGpsToken(token), true);
  assert.equal(ksaDate, "2026-12-09");

  const verified = verifyNativeGpsToken(token, { nowMs: nowMs + 1000, secret: SECRET });
  assert.equal(verified.valid, true);
  assert.equal(verified.userId, "user-123");
  assert.equal(verified.ksaDate, "2026-12-09");
  assert.equal(verified.expMs, expMs);
});

test("verifyNativeGpsToken rejects tampered payload or wrong secret", () => {
  const nowMs = Date.parse("2026-12-09T07:00:00.000Z");
  const { token } = signNativeGpsToken({
    userId: "user-123",
    ksaDate: "2026-12-09",
    expMs: nowMs + 60 * 60 * 1000,
    secret: SECRET,
  });

  const wrongSecret = verifyNativeGpsToken(token, { nowMs, secret: "other-secret" });
  assert.equal(wrongSecret.valid, false);
  assert.equal(wrongSecret.reason, "bad_signature");

  const tampered = `${token.slice(0, -2)}AA`;
  const tamperedRes = verifyNativeGpsToken(tampered, { nowMs, secret: SECRET });
  assert.equal(tamperedRes.valid, false);
});

test("verifyNativeGpsToken rejects expired token", () => {
  const nowMs = Date.parse("2026-12-09T07:00:00.000Z");
  const { token } = signNativeGpsToken({
    userId: "user-123",
    ksaDate: "2026-12-09",
    expMs: nowMs + 1000,
    secret: SECRET,
  });

  const expired = verifyNativeGpsToken(token, { nowMs: nowMs + 2000, secret: SECRET });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "expired");
});

test("computeWorkdayTokenExpiryMs stays within 2h..18h window", () => {
  const nowMs = Date.parse("2026-12-09T06:00:00.000Z");
  const { expMs, ksaDate } = computeWorkdayTokenExpiryMs(nowMs);
  assert.equal(ksaDate, "2026-12-09");
  assert.ok(expMs >= nowMs + 2 * 60 * 60 * 1000);
  assert.ok(expMs <= nowMs + 18 * 60 * 60 * 1000);
});
