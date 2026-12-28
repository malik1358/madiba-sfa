import { randomUUID } from "node:crypto";
import {
  SKU_PAID_CLEAN_AGING_EMAIL_KEY_PREFIX,
  SKU_PAID_CLEAN_AGING_EMAIL_SNAPSHOT_KEY,
  buildSkuPaidCleanAgingEmail,
  skuPaidCleanAgingEmailCc,
  skuPaidCleanAgingEmailClaimKey,
  skuPaidCleanAgingEmailRecipients,
  skuPaidCleanAgingEmailWeekMonday,
} from "./skuPaidCleanAgingEmail.js";
import { loadSkuPaidCleanReport } from "./skuPaidCleanAgingServer.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { getKsaDateString, getKsaWeekdayIndex } from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function normalizeReportDate(value, now = new Date()) {
  const explicit = String(value || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  return getKsaDateString(now);
}

export function resolveSkuPaidCleanAgingEmailSchedule(now = new Date(), {
  date = "",
  force = false,
} = {}) {
  const reportDate = normalizeReportDate(date, now);
  if (force || String(date || "").trim()) {
    return { date: reportDate, skipped: false, reason: "" };
  }
  if (getKsaWeekdayIndex(now) === 5) {
    return { date: reportDate, skipped: true, reason: "friday_holiday" };
  }
  return { date: reportDate, skipped: false, reason: "" };
}

export function resolveSkuPaidCleanAgingEmailRouteTrigger({ date, force, to, trigger } = {}) {
  if (String(trigger || "").trim()) return String(trigger).trim();
  if (String(to || "").trim() || truthyFlag(force) || String(date || "").trim()) return "manual";
  return "cron";
}

function parseSnapshot(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "null") : value;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      asOfDate: String(parsed.asOfDate || parsed.date || "").trim() || null,
      weekMonday: String(parsed.weekMonday || "").trim() || null,
      savedAt: String(parsed.savedAt || "").trim() || null,
      live: Number(parsed.live || 0) || 0,
      sku: Number(parsed.sku || 0) || 0,
      paid2: Number(parsed.paid2 || 0) || 0,
      clean2: Number(parsed.clean2 || 0) || 0,
      clean3: Number(parsed.clean3 || 0) || 0,
    };
  } catch {
    return null;
  }
}

export async function readSkuPaidCleanAgingEmailSnapshot(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", SKU_PAID_CLEAN_AGING_EMAIL_SNAPSHOT_KEY)
    .maybeSingle();
  if (error) throw error;
  return parseSnapshot(data?.setting_value);
}

export async function saveSkuPaidCleanAgingEmailSnapshot(admin, {
  date,
  weekMonday,
  report = {},
} = {}) {
  const latest = report.latest || {};
  const settingValue = JSON.stringify({
    asOfDate: date,
    weekMonday: weekMonday || skuPaidCleanAgingEmailWeekMonday(date),
    savedAt: new Date().toISOString(),
    live: Number(latest.live || 0) || 0,
    sku: Number(latest.sku || 0) || 0,
    paid2: Number(latest.paid2 || 0) || 0,
    clean2: Number(latest.clean2 || 0) || 0,
    clean3: Number(latest.clean3 || 0) || 0,
  });
  const { error } = await admin.from("system_settings").upsert({
    setting_key: SKU_PAID_CLEAN_AGING_EMAIL_SNAPSHOT_KEY,
    setting_value: settingValue,
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

export async function claimSkuPaidCleanAgingEmail(admin, weekMonday) {
  const settingKey = `${SKU_PAID_CLEAN_AGING_EMAIL_KEY_PREFIX}${weekMonday}`;
  const claim = JSON.stringify({
    status: "sending",
    token: randomUUID(),
    claimedAt: new Date().toISOString(),
  });
  const { error } = await admin.from("system_settings").insert({
    setting_key: settingKey,
    setting_value: claim,
  });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

export async function finishSkuPaidCleanAgingEmail(admin, claim, counts = {}) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        clean2: counts.clean2 || 0,
        clean3: counts.clean3 || 0,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseSkuPaidCleanAgingEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function runSkuPaidCleanAgingEmailCycle(admin, {
  now = new Date(),
  date = "",
  env = process.env,
  force = false,
  send = sendEmail,
  loadReport = loadSkuPaidCleanReport,
  readSnapshot = readSkuPaidCleanAgingEmailSnapshot,
  saveSnapshot = saveSkuPaidCleanAgingEmailSnapshot,
  claimSend = claimSkuPaidCleanAgingEmail,
  finishSend = finishSkuPaidCleanAgingEmail,
  releaseSend = releaseSkuPaidCleanAgingEmail,
} = {}) {
  const schedule = resolveSkuPaidCleanAgingEmailSchedule(now, { date, force });
  if (schedule.skipped) {
    return { date: schedule.date, skipped: true, reason: schedule.reason, sentCount: 0 };
  }

  const reportDate = schedule.date;
  const weekMonday = skuPaidCleanAgingEmailWeekMonday(reportDate);
  const forceSend = truthyFlag(force) || truthyFlag(env.SKU_PAID_CLEAN_AGING_EMAIL_FORCE);
  const isTestSend = Boolean(String(env.SKU_PAID_CLEAN_AGING_EMAIL_TEST_TO || "").trim());
  const to = skuPaidCleanAgingEmailRecipients(env);
  const cc = skuPaidCleanAgingEmailCc(env, to);
  if (!to.length) throw new Error("No SKU / payment / 120-day funnel email recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, weekMonday);
    if (!claim) {
      return {
        date: reportDate,
        weekMonday,
        skipped: true,
        reason: "already_claimed_or_sent",
        claimKey: skuPaidCleanAgingEmailClaimKey(reportDate),
        sentCount: 0,
      };
    }
  }

  try {
    const [report, snapshot] = await Promise.all([
      loadReport(admin, { asOfDate: reportDate, now: now instanceof Date ? now : new Date(now) }),
      readSnapshot(admin),
    ]);
    const message = buildSkuPaidCleanAgingEmail({
      date: reportDate,
      report,
      previous: snapshot,
    });
    if (forceSend || isTestSend) message.subject = `[TEST] ${message.subject}`;
    await send({
      subject: message.subject,
      html: message.html,
      text: message.text,
      to,
      ...(cc.length ? { cc } : {}),
    }, env);
    await saveSnapshot(admin, { date: reportDate, weekMonday, report });
    if (claim) {
      await finishSend(admin, claim, {
        clean2: message.clean2,
        clean3: message.clean3,
      });
    }
    return {
      date: reportDate,
      weekMonday,
      sentCount: 1,
      to,
      cc,
      latest: report.latest,
      clean2: message.clean2,
      clean3: message.clean3,
      hadPrevious: Boolean(snapshot),
      forced: forceSend || isTestSend,
    };
  } catch (error) {
    if (claim) await releaseSend(admin, claim);
    throw error;
  }
}
