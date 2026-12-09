import test from "node:test";
import assert from "node:assert/strict";

import {
  buildApkUpdateReminderReferenceKey,
  getApkUpdateReminderMessage,
  isApkUpdateReminderWindow,
} from "../app/lib/apkUpdateReminderPush.js";

test("isApkUpdateReminderWindow allows Sat-Thu 08:00-19:00 KSA and blocks Friday/night", () => {
  // Wednesday 2026-12-09 09:00 KSA = 06:00 UTC
  assert.equal(isApkUpdateReminderWindow(new Date("2026-12-09T06:00:00Z")), true);
  // Wednesday 2026-12-09 20:00 KSA = 17:00 UTC
  assert.equal(isApkUpdateReminderWindow(new Date("2026-12-09T17:00:00Z")), false);
  // Friday 2026-12-11 10:00 KSA = 07:00 UTC
  assert.equal(isApkUpdateReminderWindow(new Date("2026-12-11T07:00:00Z")), false);
});

test("buildApkUpdateReminderReferenceKey scopes to user, KSA date, and KSA hour", () => {
  const key = buildApkUpdateReminderReferenceKey("user-1", new Date("2026-12-09T06:15:00Z"));
  assert.equal(key, "apk_update_reminder:user-1:2026-12-09:09");
});

test("getApkUpdateReminderMessage returns bilingual copy with Drive link", () => {
  const en = getApkUpdateReminderMessage({ preferredLanguage: "en" });
  assert.match(en.title, /Update MADIBA SFA/);
  assert.match(en.body, /1JAFT_puHz2XapwSZbtcXCzyaVFZSCDJ1/);

  const ar = getApkUpdateReminderMessage({ preferredLanguage: "ar" });
  assert.match(ar.title, /تحديث تطبيق/);
  assert.match(ar.body, /1JAFT_puHz2XapwSZbtcXCzyaVFZSCDJ1/);
});
