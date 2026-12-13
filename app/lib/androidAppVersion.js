import {
  isAndroidApkBlocked,
  isAndroidApkVersionOutdated,
  parseAndroidApkMinVersionConfig,
} from "./androidAppVersionPolicy.js";
import { isNativeAndroidPlatform } from "./nativeFieldTracking.js";

export const DEFAULT_ANDROID_APK_DOWNLOAD_URL = "https://drive.google.com/drive/folders/1JAFT_puHz2XapwSZbtcXCzyaVFZSCDJ1?usp=sharing";
const MIN_REQUIRED_ANDROID_APK_VERSION_CODE = 60;
const NATIVE_GPS_REQUIRED_LABEL = "1.0.60+";
const NATIVE_GPS_MESSAGE_EN = "This MADIBA SFA version is outdated. Tap Download latest APK below to install the updated version (with 15-minute background GPS), then tap Check again.";
const NATIVE_GPS_MESSAGE_AR = "إصدار MADIBA SFA الحالي قديم. اضغط على «تنزيل أحدث APK» أدناه لتثبيت النسخة المحدثة (مع تتبع GPS في الخلفية كل 15 دقيقة)، ثم اضغط «تحقق مرة أخرى».";

async function hasNativeGpsTrackerPlugin() {
  try {
    await import("@capacitor/core").catch(() => null);
    const Capacitor = typeof window !== "undefined" ? window.Capacitor : null;
    if (!Capacitor) return false;
    const platform = String(Capacitor.getPlatform?.() || "");
    const native = Boolean(window.androidBridge) || Capacitor.isNativePlatform?.() || platform === "android";
    if (!native) return false;
    if (typeof Capacitor.isPluginAvailable === "function" && Capacitor.isPluginAvailable("NativeGpsTracker")) {
      return true;
    }
    // Fall back to native PluginHeaders from the Android bridge.
    const headers = Array.isArray(Capacitor.PluginHeaders) ? Capacitor.PluginHeaders : [];
    return headers.some((h) => h?.name === "NativeGpsTracker");
  } catch {
    return false;
  }
}

export async function getNativeAndroidAppVersion() {
  if (!(await isNativeAndroidPlatform())) return null;

  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    return {
      versionCode: Number(info?.build) || 0,
      versionName: String(info?.version || "").trim(),
    };
  } catch {
    return null;
  }
}

export async function fetchAndroidApkMinimumRequirement() {
  try {
    const response = await fetch("/api/app-config", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload?.success) {
      return parseAndroidApkMinVersionConfig({});
    }
    return parseAndroidApkMinVersionConfig(payload?.androidApk || {});
  } catch {
    return parseAndroidApkMinVersionConfig({});
  }
}

export async function evaluateNativeAndroidApkVersion() {
  const current = await getNativeAndroidAppVersion();
  if (!current) {
    return {
      applies: false,
      outdated: false,
      current: null,
      minimum: parseAndroidApkMinVersionConfig({}),
    };
  }

  const [minimum, hasNativeGpsTracker] = await Promise.all([
    fetchAndroidApkMinimumRequirement(),
    hasNativeGpsTrackerPlugin(),
  ]);
  const requiredMinVersionCode = Math.max(minimum.minVersionCode || 0, MIN_REQUIRED_ANDROID_APK_VERSION_CODE);
  const outdated = isAndroidApkBlocked({
    currentVersionCode: current.versionCode,
    minVersionCode: requiredMinVersionCode,
    hasNativeGpsTracker,
  });

  const downloadUrl = minimum.downloadUrl || DEFAULT_ANDROID_APK_DOWNLOAD_URL;
  const effectiveMinimum = {
    ...minimum,
    minVersionCode: requiredMinVersionCode,
    minVersionName: requiredMinVersionCode > (minimum.minVersionCode || 0)
      ? NATIVE_GPS_REQUIRED_LABEL
      : (minimum.minVersionName || NATIVE_GPS_REQUIRED_LABEL),
    downloadUrl,
    messageEn: NATIVE_GPS_MESSAGE_EN,
    messageAr: NATIVE_GPS_MESSAGE_AR,
  };

  return {
    applies: true,
    outdated,
    current,
    minimum: effectiveMinimum,
  };
}
