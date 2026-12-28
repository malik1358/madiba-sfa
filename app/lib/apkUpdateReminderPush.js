import { getFcmConfigurationStatus, sendPushToUser } from "./fcm.js";
import { shouldRequireTransactionGps } from "./moduleAccess.js";
import {
  isOutdatedNativeGpsDiag,
  SHORT_ANDROID_APK_DOWNLOAD_URL,
} from "./androidAppVersionPolicy.js";
import { getKsaDateString, ksaDayBounds } from "./workdayActivity.js";

export const APK_UPDATE_REMINDER_PUSH_TYPE = "apk_update_reminder";

export function getKsaParts(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24;
  return {
    date: getKsaDateString(now),
    weekday: String(parts.weekday || ""),
    hour: Number.isFinite(hour) ? hour : 0,
  };
}

export function isApkUpdateReminderWindow(now = new Date()) {
  const { weekday, hour } = getKsaParts(now);
  if (weekday === "Fri") return false;
  return hour >= 8 && hour <= 19;
}

export function buildApkUpdateReminderReferenceKey(userId, now = new Date()) {
  const { date, hour } = getKsaParts(now);
  const hh = String(hour).padStart(2, "0");
  return `${APK_UPDATE_REMINDER_PUSH_TYPE}:${userId}:${date}:${hh}`;
}

export function getApkUpdateReminderMessage({
  preferredLanguage = "en",
  downloadUrl = SHORT_ANDROID_APK_DOWNLOAD_URL,
} = {}) {
  const url = String(downloadUrl || SHORT_ANDROID_APK_DOWNLOAD_URL).trim();
  if (String(preferredLanguage || "").toLowerCase().startsWith("ar")) {
    return {
      title: "تحديث تطبيق MADIBA SFA",
      body: `يرجى تنزيل وتثبيت أحدث إصدار من تطبيق MADIBA SFA واستخدام التطبيق. الرابط: ${url}`,
    };
  }
  return {
    title: "Update MADIBA SFA App",
    body: `Please download and install the latest MADIBA SFA APK and use the app. Link: ${url}`,
  };
}

async function hasSentPushReference(admin, referenceKey) {
  if (!referenceKey) return false;
  const { count, error } = await admin
    .from("push_notification_log")
    .select("id", { count: "exact", head: true })
    .eq("reference_key", referenceKey);
  if (error) throw error;
  return Number(count || 0) > 0;
}

async function logPushAttempt(admin, {
  userId,
  title,
  body,
  successCount,
  failureCount,
  referenceKey,
}) {
  const { error } = await admin.from("push_notification_log").insert({
    user_id: userId,
    notification_type: APK_UPDATE_REMINDER_PUSH_TYPE,
    title,
    body,
    success_count: successCount,
    failure_count: failureCount,
    reference_key: referenceKey,
  });
  if (error) throw error;
}

export async function runApkUpdateReminderPushCycle(
  admin,
  { now = new Date(), force = false } = {},
) {
  const fcmStatus = getFcmConfigurationStatus();
  if (!fcmStatus.configured) {
    return {
      ok: false,
      skipped: true,
      reason: fcmStatus.reason || "fcm_not_configured",
      checked: 0,
      sent: 0,
    };
  }

  const ksa = getKsaParts(now);
  if (!force && !isApkUpdateReminderWindow(now)) {
    return {
      ok: true,
      skipped: true,
      reason: "outside_business_hours",
      ksaDate: ksa.date,
      ksaHour: ksa.hour,
      checked: 0,
      sent: 0,
    };
  }

  const { startIso, endIso } = ksaDayBounds(ksa.date);

  const [{ data: profiles, error: profilesError }, { data: nativePings, error: pingsError }] = await Promise.all([
    admin
      .from("profiles")
      .select("id, role, salesman_code, salesman_name, preferred_language, is_active")
      .eq("is_active", true),
    admin
      .from("daily_activity_logs")
      .select("user_id")
      .eq("entry_type", "GPS_PING")
      .ilike("note", "%native_android_service%")
      .gte("created_at", startIso)
      .lte("created_at", endIso),
  ]);

  if (profilesError) throw profilesError;
  if (pingsError) throw pingsError;

  const updatedUserIds = new Set((nativePings || []).map((row) => row.user_id).filter(Boolean));

  // Users already pinging from an older native APK get one reminder a day.
  const outdatedNativeUserIds = new Set();
  if (updatedUserIds.size) {
    const { data: diagRows, error: diagError } = await admin
      .from("system_settings")
      .select("setting_key, setting_value")
      .in("setting_key", [...updatedUserIds].map((id) => `native_gps_diag:${id}`));
    if (diagError) throw diagError;
    for (const row of diagRows || []) {
      if (isOutdatedNativeGpsDiag(row.setting_value)) {
        outdatedNativeUserIds.add(String(row.setting_key).replace("native_gps_diag:", ""));
      }
    }
  }
  const targetUsers = (profiles || []).filter(
    (profile) => profile?.id && shouldRequireTransactionGps(profile.role),
  );

  let checked = 0;
  let sent = 0;
  let skippedUpdated = 0;
  let skippedAlreadySent = 0;
  let skippedNoTokens = 0;

  for (const user of targetUsers) {
    checked += 1;

    const onNativeApk = updatedUserIds.has(user.id);
    if (onNativeApk && !outdatedNativeUserIds.has(user.id)) {
      skippedUpdated += 1;
      continue;
    }

    const referenceKey = onNativeApk
      ? `${APK_UPDATE_REMINDER_PUSH_TYPE}:${user.id}:${ksa.date}:daily`
      : buildApkUpdateReminderReferenceKey(user.id, now);
    if (!force && (await hasSentPushReference(admin, referenceKey))) {
      skippedAlreadySent += 1;
      continue;
    }

    const { title, body } = getApkUpdateReminderMessage({
      preferredLanguage: user.preferred_language,
      downloadUrl: SHORT_ANDROID_APK_DOWNLOAD_URL,
    });

    const result = await sendPushToUser(admin, user.id, {
      title,
      body,
      data: {
        type: APK_UPDATE_REMINDER_PUSH_TYPE,
        url: SHORT_ANDROID_APK_DOWNLOAD_URL,
      },
    });

    if (Number(result?.successCount || 0) === 0 && Number(result?.failureCount || 0) === 0) {
      skippedNoTokens += 1;
      continue;
    }

    await logPushAttempt(admin, {
      userId: user.id,
      title,
      body,
      successCount: Number(result?.successCount || 0),
      failureCount: Number(result?.failureCount || 0),
      referenceKey: force ? null : referenceKey,
    });

    if (Number(result?.successCount || 0) > 0) {
      sent += 1;
    }
  }

  return {
    ok: true,
    skipped: false,
    ksaDate: ksa.date,
    ksaHour: ksa.hour,
    checked,
    sent,
    skippedUpdated,
    skippedAlreadySent,
    skippedNoTokens,
  };
}
