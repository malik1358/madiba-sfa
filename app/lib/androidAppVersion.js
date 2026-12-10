import {
  isAndroidApkBlocked,
  isAndroidApkVersionOutdated,
  parseAndroidApkMinVersionConfig,
} from "./androidAppVersionPolicy.js";
import { isNativeAndroidPlatform } from "./nativeFieldTracking.js";

export const DEFAULT_ANDROID_APK_DOWNLOAD_URL = "https://drive.google.com/drive/folders/1JAFT_puHz2XapwSZbtcXCzyaVFZSCDJ1?usp=sharing";
const NATIVE_GPS_REQUIRED_LABEL = "1.0.59+ (Background Location)";
const NATIVE_GPS_MESSAGE_EN = "This MADIBA SFA version is outdated. Tap Download latest APK below to install the updated version (with 15-minute background GPS), then tap Check again.";
const NATIVE_GPS_MESSAGE_AR = "إصدار MADIBA SFA الحالي قديم. اضغط على «تنزيل أحدث APK» أدناه لتثبيت النسخة المحدثة (مع تتبع GPS في الخلفية كل 15 دقيقة)، ثم اضغط «تحقق مرة أخرى».";

async function hasNativeGpsTrackerPlugin() {
  try {
    const { Capacitor } = await import("@capacitor/core");
    return Boolean(Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("NativeGpsTracker"));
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
  const versionOutdated = isAndroidApkVersionOutdated(current.versionCode, minimum.minVersionCode);
  const outdated = isAndroidApkBlocked({
    currentVersionCode: current.versionCode,
    minVersionCode: minimum.minVersionCode,
    hasNativeGpsTracker,
  });

  const downloadUrl = minimum.downloadUrl || DEFAULT_ANDROID_APK_DOWNLOAD_URL;
  const effectiveMinimum = !hasNativeGpsTracker && !versionOutdated
    ? {
      ...minimum,
      minVersionCode: Math.max(minimum.minVersionCode || 0, 59),
      minVersionName: NATIVE_GPS_REQUIRED_LABEL,
      downloadUrl,
      messageEn: NATIVE_GPS_MESSAGE_EN,
      messageAr: NATIVE_GPS_MESSAGE_AR,
    }
    : {
      ...minimum,
      downloadUrl,
    };

  return {
    applies: minimum.minVersionCode > 0 || !hasNativeGpsTracker,
    outdated,
    current,
    minimum: effectiveMinimum,
  };
}
