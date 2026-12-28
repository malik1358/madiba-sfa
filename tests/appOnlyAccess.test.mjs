import test from "node:test";
import assert from "node:assert/strict";

import {
  APP_ONLY_BASE_VERSION_CODE,
  evaluateAppOnlyWebBlock,
  isAppOnlyForcedUser,
  isPasswordSessionToken,
  parseAppOnlyPolicy,
  parseUserApkVersion,
  requiredVersionFromRelease,
  resolveAppOnlyRequiredVersion,
} from "../app/lib/appOnlyAccess.js";

const base = { role: "salesman", platform: "web", installedVersionCode: 79, requiredVersionCode: 78 };

test("web is blocked once the user's app is on the required build", () => {
  assert.equal(evaluateAppOnlyWebBlock(base).blocked, true);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, role: "collector" }).blocked, true);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, role: "product_promoter" }).blocked, true);
});

test("web stays open before the update and reopens when a newer build is required", () => {
  assert.equal(evaluateAppOnlyWebBlock({ ...base, installedVersionCode: 0 }).reason, "no_app_recorded");
  assert.equal(evaluateAppOnlyWebBlock({ ...base, installedVersionCode: 60 }).reason, "app_outdated");
  assert.equal(evaluateAppOnlyWebBlock({ ...base, requiredVersionCode: 85 }).reason, "app_outdated");
  assert.equal(evaluateAppOnlyWebBlock({ ...base, installedVersionCode: 85, requiredVersionCode: 85 }).blocked, true);
});

test("app sessions, office roles, login-as and disabled policy are never blocked", () => {
  assert.equal(evaluateAppOnlyWebBlock({ ...base, platform: "android" }).blocked, false);
  for (const role of ["admin", "report-user", "manager", "invoice-maker", ""]) {
    assert.equal(evaluateAppOnlyWebBlock({ ...base, role }).blocked, false);
  }
  assert.equal(evaluateAppOnlyWebBlock({ ...base, passwordSession: false }).blocked, false);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, enabled: false }).blocked, false);
});

test("Sohail and Fazlur keep web access whatever their role", () => {
  for (const userId of ["34cf89cb-7526-498d-b735-d23f8d09496e", "8eeeffe7-8af7-4326-84cd-267f30921ea0"]) {
    assert.equal(evaluateAppOnlyWebBlock({ ...base, userId }).reason, "user_exempt");
  }
  assert.equal(evaluateAppOnlyWebBlock({ ...base, role: "report_user" }).blocked, false);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, userId: "22c23484-4bb5-413d-9038-77690b334629" }).blocked, true);
});

test("collector SM001 is force-blocked from web regardless of installed APK build", () => {
  const sm001 = "c6112962-7bcc-4e70-acb7-cc48cc4c8a35";
  assert.equal(isAppOnlyForcedUser(sm001), true);
  assert.deepEqual(
    evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", installedVersionCode: 60 }),
    { blocked: true, reason: "user_forced" },
  );
  assert.deepEqual(
    evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", installedVersionCode: 0 }),
    { blocked: true, reason: "user_forced" },
  );
  assert.deepEqual(
    evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", installedVersionCode: 60, requiredVersionCode: 95 }),
    { blocked: true, reason: "user_forced" },
  );
  // Android app, admin Login-as, and disabled policy still allow access.
  assert.equal(evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", platform: "android", installedVersionCode: 60 }).blocked, false);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", passwordSession: false, installedVersionCode: 60 }).blocked, false);
  assert.equal(evaluateAppOnlyWebBlock({ ...base, userId: sm001, role: "collector", enabled: false, installedVersionCode: 60 }).blocked, false);
});

test("required build follows release notes and never drops below the rollout base", () => {
  const policy = parseAppOnlyPolicy(null);
  assert.equal(policy.enabled, true);
  assert.equal(resolveAppOnlyRequiredVersion(policy, 0), APP_ONLY_BASE_VERSION_CODE);
  const release = { tag_name: "android-apk-1.0.90", body: "Signed Android APK 1.0.90. required_version_code=90" };
  assert.equal(requiredVersionFromRelease(release), 90);
  assert.equal(requiredVersionFromRelease({ tag_name: "android-apk-1.0.79", body: "Signed Android APK 1.0.79." }), 0);
  assert.equal(requiredVersionFromRelease({ tag_name: "other", body: "required_version_code=99" }), 0);
  assert.equal(resolveAppOnlyRequiredVersion(policy, 90), 90);
  assert.equal(resolveAppOnlyRequiredVersion(parseAppOnlyPolicy('{"overrideVersionCode":95}'), 90), 95);
});

test("parseUserApkVersion and password session detection", () => {
  assert.equal(parseUserApkVersion('{"versionCode":79}').versionCode, 79);
  assert.equal(parseUserApkVersion("bad").versionCode, 0);
  const token = (method) => `h.${Buffer.from(JSON.stringify({ amr: [{ method }] })).toString("base64url")}.s`;
  assert.equal(isPasswordSessionToken(token("password")), true);
  assert.equal(isPasswordSessionToken(token("otp")), false);
});
