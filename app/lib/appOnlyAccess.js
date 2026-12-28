import { isInvoiceMakerRole, isManagementRole, normalizeAccessRole } from "./moduleAccess.js";

/** First APK build of the phased app-only rollout (exact 15-minute GPS). */
export const APP_ONLY_BASE_VERSION_CODE = 78;
export const APP_ONLY_POLICY_SETTING_KEY = "android_app_only_policy_v1";
export const APP_ONLY_USER_VERSION_PREFIX = "android_apk_user_version:";
export const APP_ONLY_RELEASE_API_URL = "https://api.github.com/repos/malik1358/madiba-sfa/releases/latest";

export const APP_ROLLOUT_DEVICE_PREFIX = "android_app_rollout_device:";

export function appOnlyUserVersionKey(userId) {
  return `${APP_ONLY_USER_VERSION_PREFIX}${String(userId || "").trim()}`;
}

export function appRolloutDeviceKey(userId) {
  return `${APP_ROLLOUT_DEVICE_PREFIX}${String(userId || "").trim()}`;
}

/** Users who always keep web access, whatever their role. */
export const APP_ONLY_EXEMPT_USER_IDS = new Set([
  "34cf89cb-7526-498d-b735-d23f8d09496e", // sohail (SM005)
  "8eeeffe7-8af7-4326-84cd-267f30921ea0", // FAZLUR RAHMAN
]);

/** Users whose website access is blocked regardless of their installed APK build. */
export const APP_ONLY_FORCED_USER_IDS = new Set([
  "c6112962-7bcc-4e70-acb7-cc48cc4c8a35", // collector (SM001)
]);

export function isAppOnlyExemptUser(userId) {
  return APP_ONLY_EXEMPT_USER_IDS.has(String(userId || "").trim().toLowerCase());
}

export function isAppOnlyForcedUser(userId) {
  return APP_ONLY_FORCED_USER_IDS.has(String(userId || "").trim().toLowerCase());
}

export function isAppRolloutTrackedUser(userId, role) {
  return isAppOnlyRolloutRole(role) && !isAppOnlyExemptUser(userId);
}

/** Phone type from a user agent; blank for desktop-style agents. */
export function appRolloutDeviceFromUserAgent(userAgent) {
  const value = String(userAgent || "");
  if (/iPhone|iPad|iPod/i.test(value)) return "ios";
  if (/Android/i.test(value)) return "android";
  return "";
}

export function parseAppRolloutDevice(raw) {
  const device = String(parseJson(raw).device || "").trim();
  return device === "ios" || device === "android" ? device : "";
}

function parseJson(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    return JSON.parse(raw || "null") || {};
  } catch {
    return {};
  }
}

function toVersionCode(value) {
  const code = Math.floor(Number(value));
  return Number.isFinite(code) && code > 0 ? code : 0;
}

export function parseAppOnlyPolicy(raw) {
  const source = parseJson(raw);
  return {
    enabled: source.enabled !== false,
    requiredVersionCode: Math.max(APP_ONLY_BASE_VERSION_CODE, toVersionCode(source.requiredVersionCode)),
    overrideVersionCode: toVersionCode(source.overrideVersionCode),
  };
}

export function parseUserApkVersion(raw) {
  const source = parseJson(raw);
  return {
    versionCode: toVersionCode(source.versionCode),
    versionName: String(source.versionName || "").trim(),
    recordedAt: String(source.recordedAt || "").trim(),
  };
}

/** Reads `required_version_code=<n>` written by the Android APK workflow into release notes. */
export function requiredVersionFromRelease(release) {
  const tag = String(release?.tag_name || "");
  if (!tag.startsWith("android-apk-")) return 0;
  const match = String(release?.body || "").match(/required_version_code=(\d+)/);
  return match ? toVersionCode(match[1]) : 0;
}

export function resolveAppOnlyRequiredVersion(policy, releaseVersionCode = 0) {
  if (policy?.overrideVersionCode) return policy.overrideVersionCode;
  return Math.max(APP_ONLY_BASE_VERSION_CODE, toVersionCode(policy?.requiredVersionCode), toVersionCode(releaseVersionCode));
}

export function isAppOnlyRolloutRole(role) {
  const normalized = normalizeAccessRole(role);
  if (!normalized) return false;
  return !isManagementRole(normalized) && !isInvoiceMakerRole(normalized);
}

/** Admin "Login as" sessions come from a magic link; normal users sign in with a password. */
export function isPasswordSessionToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length < 2) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    const methods = Array.isArray(payload?.amr) ? payload.amr.map((entry) => String(entry?.method || "")) : [];
    if (!methods.length) return true;
    return methods.includes("password");
  } catch {
    return false;
  }
}

/**
 * Web is blocked only while the user's recorded Android app is on the required build.
 * A newer required build reopens web until the user updates.
 */
export function evaluateAppOnlyWebBlock({
  enabled = true,
  userId = "",
  role = "",
  platform = "web",
  passwordSession = true,
  installedVersionCode = 0,
  requiredVersionCode = APP_ONLY_BASE_VERSION_CODE,
} = {}) {
  if (!enabled) return { blocked: false, reason: "disabled" };
  if (platform !== "web") return { blocked: false, reason: "not_web" };
  if (!passwordSession) return { blocked: false, reason: "not_password_session" };
  if (isAppOnlyExemptUser(userId)) return { blocked: false, reason: "user_exempt" };
  if (isAppOnlyForcedUser(userId)) return { blocked: true, reason: "user_forced" };
  if (!isAppOnlyRolloutRole(role)) return { blocked: false, reason: "role_exempt" };
  const installed = toVersionCode(installedVersionCode);
  if (!installed) return { blocked: false, reason: "no_app_recorded" };
  if (installed < toVersionCode(requiredVersionCode)) return { blocked: false, reason: "app_outdated" };
  return { blocked: true, reason: "app_up_to_date" };
}
