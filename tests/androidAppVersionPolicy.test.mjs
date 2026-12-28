import test from "node:test";
import assert from "node:assert/strict";

import nextConfig from "../next.config.mjs";
import {
  isAndroidApkUpdateAvailable,
  isOutdatedNativeGpsDiag,
  LATEST_ANDROID_APK_DOWNLOAD_URL,
  isAndroidApkBlocked,
  isAndroidApkVersionOutdated,
  parseAndroidApkMinVersionConfig,
  resolveAndroidApkMinVersionConfig,
} from "../app/lib/androidAppVersionPolicy.js";

test("isAndroidApkVersionOutdated compares build numbers", () => {
  assert.equal(isAndroidApkVersionOutdated(150, 200), true);
  assert.equal(isAndroidApkVersionOutdated(200, 200), false);
  assert.equal(isAndroidApkVersionOutdated(201, 200), false);
  assert.equal(isAndroidApkVersionOutdated(0, 0), false);
  assert.equal(isAndroidApkVersionOutdated(1, 200), true);
});

test("resolveAndroidApkMinVersionConfig prefers the highest required build", () => {
  const resolved = resolveAndroidApkMinVersionConfig({
    settingValue: {
      minVersionCode: 180,
      minVersionName: "1.0.180",
      downloadUrl: "https://example.com/from-db",
    },
    envVersionCode: 200,
    envVersionName: "1.0.200",
    envDownloadUrl: "https://example.com/from-env",
  });

  assert.equal(resolved.minVersionCode, 200);
  assert.equal(resolved.minVersionName, "1.0.180");
  assert.equal(resolved.downloadUrl, "https://example.com/from-db");
});

test("parseAndroidApkMinVersionConfig accepts JSON strings", () => {
  assert.deepEqual(
    parseAndroidApkMinVersionConfig('{"minVersionCode":125,"minVersionName":"1.0.125"}'),
    {
      minVersionCode: 125,
      minVersionName: "1.0.125",
      downloadUrl: "",
      messageEn: "",
      messageAr: "",
    },
  );
});

test("isAndroidApkBlocked blocks APKs missing NativeGpsTracker regardless of versionCode", () => {
  assert.equal(
    isAndroidApkBlocked({ currentVersionCode: 100004, minVersionCode: 22, hasNativeGpsTracker: false }),
    true,
  );
  assert.equal(
    isAndroidApkBlocked({ currentVersionCode: 28, minVersionCode: 22, hasNativeGpsTracker: true }),
    false,
  );
  assert.equal(
    isAndroidApkBlocked({ currentVersionCode: 58, minVersionCode: 22, hasNativeGpsTracker: true }),
    false,
  );
  assert.equal(
    isAndroidApkBlocked({ currentVersionCode: 21, minVersionCode: 22, hasNativeGpsTracker: true }),
    true,
  );
});

test("isAndroidApkUpdateAvailable flags native GPS APKs without exact alarms", () => {
  const old = [{ name: "NativeGpsTracker", methods: [{ name: "start" }, { name: "getStatus" }] }];
  const current = [{ name: "NativeGpsTracker", methods: [{ name: "start" }, { name: "openExactAlarmSettings" }] }];
  assert.equal(isAndroidApkUpdateAvailable(old), true);
  assert.equal(isAndroidApkUpdateAvailable(current), false);
  assert.equal(isAndroidApkUpdateAvailable([{ name: "App", methods: [{ name: "getInfo" }] }]), false);
  assert.equal(isAndroidApkUpdateAvailable(undefined), false);
});

test("isOutdatedNativeGpsDiag detects diags from older native APKs", () => {
  assert.equal(isOutdatedNativeGpsDiag('{"step":"plugin_started","status":{"running":true}}'), true);
  assert.equal(isOutdatedNativeGpsDiag({ step: "plugin_started", status: { running: true, exactAlarmAllowed: false } }), false);
  assert.equal(isOutdatedNativeGpsDiag({ step: "plugin_started", status: null }), false);
  assert.equal(isOutdatedNativeGpsDiag({ step: "token_issued" }), false);
  assert.equal(isOutdatedNativeGpsDiag("not json"), false);
});

test("/apk redirects to the latest APK download", async () => {
  const redirects = await nextConfig.redirects();
  const apk = redirects.find((item) => item.source === "/apk");
  assert.equal(apk?.destination, LATEST_ANDROID_APK_DOWNLOAD_URL);
});
