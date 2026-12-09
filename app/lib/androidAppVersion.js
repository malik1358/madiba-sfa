import {
  isAndroidApkBlocked,
  isAndroidApkVersionOutdated,
  parseAndroidApkMinVersionConfig,
} from "./androidAppVersionPolicy.js";
import { isNativeAndroidPlatform } from "./nativeFieldTracking.js";

const NATIVE_GPS_REQUIRED_LABEL = "1.0.58+ (Native GPS)";
const NATIVE_GPS_MESSAGE_EN = "Please install the latest MADIBA SFA APK (with updated background GPS tracking) from your administrator, then tap Check again.";
const NATIVE_GPS_MESSAGE_AR = "يرجى تثبيت أحدث إصدار من تطبيق MADIBA SFA (مع تحديث تتبع GPS في الخلفية) من المسؤول، ثم اضغط تحقق مرة أخرى.";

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

  const effectiveMinimum = !hasNativeGpsTracker && !versionOutdated
    ? {
      ...minimum,
      minVersionCode: Math.max(minimum.minVersionCode || 0, 58),
      minVersionName: NATIVE_GPS_REQUIRED_LABEL,
      messageEn: NATIVE_GPS_MESSAGE_EN,
      messageAr: NATIVE_GPS_MESSAGE_AR,
    }
    : minimum;

  return {
    applies: minimum.minVersionCode > 0 || !hasNativeGpsTracker,
    outdated,
    current,
    minimum: effectiveMinimum,
  };
}
