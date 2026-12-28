import { randomUUID } from "node:crypto";
import { SHORT_ANDROID_APK_DOWNLOAD_URL } from "./androidAppVersionPolicy.js";
import {
  APP_ONLY_BASE_VERSION_CODE,
  appOnlyUserVersionKey,
  appRolloutDeviceKey,
  isAppRolloutTrackedUser,
  parseAppRolloutDevice,
  parseUserApkVersion,
} from "./appOnlyAccess.js";
import { loadAppOnlyPolicy } from "./appOnlyAccessServer.js";
import { isContinuousGpsUser } from "./continuousGpsUsers.js";
import { getMailerConfig, isEmailConfigured, parseEmailList, sendEmail } from "./mailer.js";
import { formatKsaDateTime, getKsaDateString } from "./workdayActivity.js";

export const DEFAULT_APP_ROLLOUT_EMAIL_TO = "malik@pinasz.com";
export const APP_ROLLOUT_EMAIL_KEY_PREFIX = "app_rollout_email:";
export const APP_ROLLOUT_EMAIL_STATE_KEY = "app_rollout_email_state_v1";
/** Accounts with no field activity in this window are left out of the report. */
export const APP_ROLLOUT_ACTIVE_DAYS = 14;
const RECENT_APP_USE_MS = 2 * 24 * 60 * 60 * 1000;

const STATUS_ORDER = { updated: 0, older_app: 1, web: 2 };
const STATUS_LABEL = { updated: "Updated app", older_app: "Older app", web: "Website" };
const STATUS_STYLE = {
  updated: "background:#dcfce7;color:#166534;font-weight:700",
  older_app: "background:#fef3c7;color:#92400e;font-weight:700",
  web: "background:#fee2e2;color:#991b1b;font-weight:700",
};

function parseJson(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    return JSON.parse(raw || "null") || {};
  } catch {
    return {};
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

export function formatApkVersion(versionCode, versionName = "") {
  if (versionName) return versionName;
  return versionCode ? `1.0.${versionCode}` : "-";
}

function roleLabel(role) {
  const value = String(role || "").trim().replace(/[-_]+/g, " ");
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "-";
}

export function isAppRolloutCandidate(profile) {
  return Boolean(profile?.id) && profile.is_active !== false && isAppRolloutTrackedUser(profile.id, profile.role);
}

/**
 * users: [{ profile, version, device, lastActivityAt, lastPingPlatform, diagAt }]
 */
export function buildAppRolloutReport(users = [], {
  requiredVersionCode = APP_ONLY_BASE_VERSION_CODE,
  previousTransferredIds = null,
  now = new Date(),
} = {}) {
  const activeSince = now.getTime() - APP_ROLLOUT_ACTIVE_DAYS * 24 * 60 * 60 * 1000;
  const previous = Array.isArray(previousTransferredIds) ? new Set(previousTransferredIds) : null;
  const rows = [];
  const iosUsers = [];

  for (const user of users) {
    const profile = user?.profile;
    if (!isAppRolloutCandidate(profile)) continue;
    const lastActivity = Date.parse(user.lastActivityAt || "");
    const recentlyActive = Number.isFinite(lastActivity) && lastActivity >= activeSince;
    if (!recentlyActive && !isContinuousGpsUser(profile.id)) continue;

    const version = user.version || {};
    const versionCode = Number(version.versionCode) || 0;
    const name = String(profile.salesman_name || profile.salesman_code || "Unknown user").trim();

    if (!versionCode && user.device === "ios") {
      iosUsers.push(name);
      continue;
    }

    const diagAt = Date.parse(user.diagAt || "");
    const recentDiag = Number.isFinite(diagAt) && now.getTime() - diagAt <= RECENT_APP_USE_MS;
    let status = "web";
    if (versionCode >= requiredVersionCode) status = "updated";
    else if (user.lastPingPlatform === "android") status = "older_app";
    else if (user.lastPingPlatform !== "web" && (versionCode || recentDiag)) status = "older_app";

    rows.push({
      id: profile.id,
      name,
      code: String(profile.salesman_code || "").trim(),
      role: roleLabel(profile.role),
      status,
      version: formatApkVersion(versionCode, version.versionName),
      updatedAt: status === "updated" ? version.recordedAt || "" : "",
      lastActivityAt: user.lastActivityAt || "",
      isNew: status === "updated" && Boolean(previous) && !previous.has(profile.id),
    });
  }

  rows.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name));
  iosUsers.sort((a, b) => a.localeCompare(b));
  const count = (status) => rows.filter((row) => row.status === status).length;
  const transferred = count("updated");
  const total = rows.length;
  return {
    rows,
    iosUsers,
    total,
    transferred,
    olderApp: count("older_app"),
    web: count("web"),
    percent: total ? Math.round((transferred / total) * 100) : 0,
    newUsers: rows.filter((row) => row.isNew).map((row) => row.name),
    requiredVersion: formatApkVersion(requiredVersionCode),
    complete: total > 0 && transferred === total,
  };
}

export function buildAppRolloutEmail(date, report) {
  const headline = `${report.transferred} of ${report.total} field users on the updated app (${report.percent}%)`;
  const headers = ["User", "Role", "Status", "App version", "Updated at (KSA)", "Last activity (KSA)"];
  const cell = "padding:8px;border:1px solid #a7d8d5";
  const body = report.rows.map((row, index) => {
    const cells = [
      [escapeHtml(row.name) + (row.isNew ? ' <span style="color:#166534;font-weight:700">(new)</span>' : ""), ""],
      [escapeHtml(row.role), ""],
      [STATUS_LABEL[row.status], STATUS_STYLE[row.status]],
      [escapeHtml(row.version), ""],
      [escapeHtml(formatKsaDateTime(row.updatedAt)), ""],
      [escapeHtml(formatKsaDateTime(row.lastActivityAt)), ""],
    ];
    return `<tr style="background:${index % 2 ? "#ecfdf5" : "#ffffff"}">${cells.map(([value, style]) => `<td style="${cell};${style}">${value}</td>`).join("")}</tr>`;
  }).join("");

  const notes = [];
  if (report.newUsers.length) notes.push(`New since the last report: ${report.newUsers.join(", ")}.`);
  notes.push(`Required app version: ${report.requiredVersion}. Download: ${SHORT_ANDROID_APK_DOWNLOAD_URL}`);
  if (report.iosUsers.length) notes.push(`On iPhone, so not counted (the app is Android only): ${report.iosUsers.join(", ")}.`);
  notes.push(report.complete
    ? "All field users are now on the app. This is the last daily report."
    : "This report arrives daily until every field user is on the updated app.");

  const summary = [
    ["Updated app", report.transferred, "updated"],
    ["Older app", report.olderApp, "older_app"],
    ["Website", report.web, "web"],
  ].map(([label, value, status]) => `<td style="padding:10px 16px;text-align:center;${STATUS_STYLE[status]}"><div style="font-size:22px">${value}</div>${label}</td>`).join("");

  return {
    subject: `App rollout - ${date}: ${report.transferred}/${report.total} field users on the app`,
    html: `<div style="font-family:Arial,sans-serif"><h2>App rollout - ${escapeHtml(date)}</h2><p><strong>${escapeHtml(headline)}</strong></p><table style="border-collapse:collapse;margin-bottom:16px"><tr>${summary}</tr></table><table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#0f4c5c;color:#ffffff">${headers.map((header) => `<th style="padding:10px;text-align:left">${header}</th>`).join("")}</tr></thead><tbody>${body}</tbody><tfoot><tr style="background:#0f4c5c;color:#ffffff"><th colspan="2" style="padding:10px;text-align:left">Total</th><td colspan="4" style="padding:10px">${report.transferred} of ${report.total} on the updated app</td></tr></tfoot></table>${notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("")}</div>`,
    text: [
      `App rollout - ${date}`,
      headline,
      `Updated app: ${report.transferred} | Older app: ${report.olderApp} | Website: ${report.web}`,
      headers.join(" | "),
      ...report.rows.map((row) => [
        row.isNew ? `${row.name} (new)` : row.name,
        row.role,
        STATUS_LABEL[row.status],
        row.version,
        formatKsaDateTime(row.updatedAt),
        formatKsaDateTime(row.lastActivityAt),
      ].join(" | ")),
      ...notes,
    ].join("\n"),
  };
}

async function latestLog(admin, userId, sinceIso, entryType = "") {
  let query = admin
    .from("daily_activity_logs")
    .select("created_at, note")
    .eq("user_id", userId)
    .gte("created_at", sinceIso);
  if (entryType) query = query.eq("entry_type", entryType);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

export async function loadAppRolloutUsers(admin, now = new Date()) {
  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id, role, salesman_code, salesman_name, is_active")
    .eq("is_active", true);
  if (error) throw error;
  const candidates = (profiles || []).filter(isAppRolloutCandidate);
  if (!candidates.length) return [];

  const keys = candidates.flatMap((profile) => [
    appOnlyUserVersionKey(profile.id),
    appRolloutDeviceKey(profile.id),
    `native_gps_diag:${profile.id}`,
  ]);
  const { data: settings, error: settingsError } = await admin
    .from("system_settings")
    .select("setting_key, setting_value")
    .in("setting_key", keys);
  if (settingsError) throw settingsError;
  const byKey = new Map((settings || []).map((row) => [row.setting_key, row.setting_value]));

  const sinceIso = new Date(now.getTime() - APP_ROLLOUT_ACTIVE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return Promise.all(candidates.map(async (profile) => {
    const version = parseUserApkVersion(byKey.get(appOnlyUserVersionKey(profile.id)));
    const diag = parseJson(byKey.get(`native_gps_diag:${profile.id}`));
    const last = await latestLog(admin, profile.id, sinceIso);
    const ping = last ? await latestLog(admin, profile.id, sinceIso, "GPS_PING") : null;
    return {
      profile,
      version,
      device: parseAppRolloutDevice(byKey.get(appRolloutDeviceKey(profile.id))),
      lastActivityAt: last?.created_at || "",
      lastPingPlatform: String(parseJson(ping?.note).platform || ""),
      diagAt: String(diag.recorded_at || ""),
    };
  }));
}

async function loadState(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", APP_ROLLOUT_EMAIL_STATE_KEY)
    .maybeSingle();
  if (error) throw error;
  return parseJson(data?.setting_value);
}

async function saveState(admin, state) {
  const { error } = await admin.from("system_settings").upsert({
    setting_key: APP_ROLLOUT_EMAIL_STATE_KEY,
    setting_value: JSON.stringify(state),
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

async function claimDay(admin, date) {
  const settingKey = `${APP_ROLLOUT_EMAIL_KEY_PREFIX}${date}`;
  const claim = JSON.stringify({ status: "sending", token: randomUUID(), claimedAt: new Date().toISOString() });
  const { error } = await admin.from("system_settings").insert({ setting_key: settingKey, setting_value: claim });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

async function finishDay(admin, day, report) {
  const { error } = await admin.from("system_settings")
    .update({ setting_value: JSON.stringify({ status: "sent", sentAt: new Date().toISOString(), transferred: report.transferred, total: report.total }) })
    .eq("setting_key", day.settingKey).eq("setting_value", day.claim);
  if (error) throw error;
}

async function releaseDay(admin, day) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", day.settingKey).eq("setting_value", day.claim);
  if (error) throw error;
}

function truthyFlag(value) {
  return ["1", "true", "yes"].includes(String(value ?? "").trim().toLowerCase());
}

export async function runAppRolloutEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  testTo = "",
  send = sendEmail,
  loadUsers = loadAppRolloutUsers,
  loadPolicy = loadAppOnlyPolicy,
  readState = loadState,
  writeState = saveState,
  claimSend = claimDay,
  finishSend = finishDay,
  releaseSend = releaseDay,
} = {}) {
  const date = getKsaDateString(now);
  const testList = parseEmailList(testTo || "");
  const isTest = truthyFlag(force) || testList.length > 0;
  const state = await readState(admin);
  if (state.completedAt && !isTest) {
    return { date, skipped: true, reason: "rollout_complete", completedAt: state.completedAt, sentCount: 0 };
  }

  const to = [...new Set(testList.length ? testList : parseEmailList(env.APP_ROLLOUT_EMAIL_TO || DEFAULT_APP_ROLLOUT_EMAIL_TO))];
  if (!to.length) throw new Error("No app rollout report recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  let day = null;
  if (!isTest) {
    day = await claimSend(admin, date);
    if (!day) return { date, skipped: true, reason: "already_claimed_or_sent", sentCount: 0 };
  }

  let delivered = false;
  try {
    const policy = await loadPolicy(admin);
    const users = await loadUsers(admin, now);
    const report = buildAppRolloutReport(users, {
      requiredVersionCode: policy.requiredVersionCode,
      previousTransferredIds: state.transferredIds || null,
      now,
    });
    if (!report.total) {
      if (day) await releaseSend(admin, day);
      return { date, skipped: true, reason: "no_field_users", sentCount: 0 };
    }
    const message = buildAppRolloutEmail(date, report);
    if (isTest) message.subject = `[TEST] ${message.subject}`;
    await send({ ...message, to }, env);
    delivered = true;
    if (day) {
      await finishSend(admin, day, report);
      await writeState(admin, {
        lastDate: date,
        transferredIds: report.rows.filter((row) => row.status === "updated").map((row) => row.id),
        ...(report.complete ? { completedAt: now.toISOString() } : {}),
      });
    }
    return {
      date,
      sentCount: 1,
      transferred: report.transferred,
      olderApp: report.olderApp,
      web: report.web,
      total: report.total,
      iosUsers: report.iosUsers,
      complete: report.complete,
      forced: isTest,
      to,
    };
  } catch (error) {
    if (day && !delivered) await releaseSend(admin, day);
    throw error;
  }
}
