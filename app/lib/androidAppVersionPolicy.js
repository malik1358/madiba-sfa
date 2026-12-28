export const ANDROID_APK_MIN_VERSION_SETTING_KEY = "android_apk_min_version_v1";
/** Latest signed APK published by the Android APK workflow. External host so the WebView opens it in the browser. */
export const LATEST_ANDROID_APK_DOWNLOAD_URL = "https://github.com/malik1358/madiba-sfa/releases/latest/download/MADIBA-SFA.apk";
/** Short shareable link; redirects to LATEST_ANDROID_APK_DOWNLOAD_URL. */
export const SHORT_ANDROID_APK_DOWNLOAD_URL = "https://madiba-sfa.vercel.app/apk";

/** True when the installed APK has the native GPS plugin but predates the exact-alarm build. */
export function isAndroidApkUpdateAvailable(pluginHeaders) {
  if (!Array.isArray(pluginHeaders)) return false;
  const header = pluginHeaders.find((item) => item?.name === "NativeGpsTracker");
  const methods = Array.isArray(header?.methods) ? header.methods : [];
  if (!methods.length) return false;
  return !methods.some((method) => method?.name === "openExactAlarmSettings");
}

/** True when a saved native_gps_diag row came from an APK older than the exact-alarm build. */
export function isOutdatedNativeGpsDiag(raw) {
  let diag = raw;
  if (typeof raw === "string") {
    try {
      diag = JSON.parse(raw);
    } catch {
      return false;
    }
  }
  if (diag?.step !== "plugin_started" || !diag.status || typeof diag.status !== "object") return false;
  return typeof diag.status.exactAlarmAllowed !== "boolean";
}

export function parseAndroidApkMinVersionConfig(raw) {
  let parsed = raw;

  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }

  const source = parsed && typeof parsed === "object" ? parsed : {};
  const minVersionCode = Number(source.minVersionCode ?? source.versionCode ?? 0);
  const minVersionName = String(source.minVersionName ?? source.versionName ?? "").trim();
  const downloadUrl = String(source.downloadUrl ?? source.apkDownloadUrl ?? "").trim();
  const messageEn = String(source.messageEn ?? source.message ?? "").trim();
  const messageAr = String(source.messageAr ?? "").trim();

  return {
    minVersionCode: Number.isFinite(minVersionCode) ? Math.max(0, Math.floor(minVersionCode)) : 0,
    minVersionName,
    downloadUrl,
    messageEn,
    messageAr,
  };
}

export function resolveAndroidApkMinVersionConfig({
  settingValue = null,
  envVersionCode = 0,
  envVersionName = "",
  envDownloadUrl = "",
} = {}) {
  const fromSetting = parseAndroidApkMinVersionConfig(settingValue);
  const fromEnv = parseAndroidApkMinVersionConfig({
    minVersionCode: envVersionCode,
    minVersionName: envVersionName,
    downloadUrl: envDownloadUrl,
  });

  return {
    minVersionCode: Math.max(fromSetting.minVersionCode, fromEnv.minVersionCode),
    minVersionName: fromSetting.minVersionName || fromEnv.minVersionName,
    downloadUrl: fromSetting.downloadUrl || fromEnv.downloadUrl,
    messageEn: fromSetting.messageEn,
    messageAr: fromSetting.messageAr,
  };
}

export function isAndroidApkVersionOutdated(currentVersionCode, minVersionCode) {
  const current = Number(currentVersionCode);
  const minimum = Number(minVersionCode);
  if (!Number.isFinite(minimum) || minimum <= 0) return false;
  if (!Number.isFinite(current) || current <= 0) return true;
  return current < minimum;
}

export function isAndroidApkBlocked({
  currentVersionCode = 0,
  minVersionCode = 0,
  hasNativeGpsTracker = true,
} = {}) {
  if (hasNativeGpsTracker === false) return true;
  return isAndroidApkVersionOutdated(currentVersionCode, minVersionCode);
}
