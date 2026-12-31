import test from "node:test";
import assert from "node:assert/strict";

import {
  HOLD_CONFIRM_MS,
  clampHoldProgress,
  holdFillOrigin,
  progressButtonLabel,
  resolveProgressButtonState,
  uiMotionLabel,
} from "../app/lib/uiMotion.js";

test("hold fill grows from the right in Arabic RTL", () => {
  assert.equal(holdFillOrigin("rtl"), "right");
  assert.equal(holdFillOrigin("ltr"), "left");
});

test("hold progress clamps between 0 and 1", () => {
  assert.equal(clampHoldProgress(0), 0);
  assert.equal(clampHoldProgress(HOLD_CONFIRM_MS / 2), 0.5);
  assert.equal(clampHoldProgress(HOLD_CONFIRM_MS + 400), 1);
});

test("progress button prefers pending, then queued offline, then success", () => {
  assert.equal(resolveProgressButtonState({ pending: true, queued: true, success: true }), "pending");
  assert.equal(resolveProgressButtonState({ queued: true, success: true }), "queued");
  assert.equal(resolveProgressButtonState({ success: true }), "success");
  assert.equal(resolveProgressButtonState({}), "idle");
});

test("queued offline orders use the saved-will-sync label", () => {
  assert.equal(
    progressButtonLabel({ state: "queued", language: "en" }),
    "Saved, will sync",
  );
  assert.equal(
    progressButtonLabel({ state: "success", language: "ar" }),
    "تم تقديم الطلب ✓",
  );
  assert.equal(uiMotionLabel("en", "pleaseWait"), "Please wait…");
});
