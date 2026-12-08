import { randomUUID } from "node:crypto";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import {
  PROMOTER_SALESMAN_OVERLAP_EMAIL_KEY_PREFIX,
  buildPromoterSalesmanOverlapEmail,
  promoterSalesmanOverlapEmailRecipients,
} from "./promoterSalesmanOverlapEmail.js";
import { loadPromoterSalesmanOverlapReport } from "./promoterSalesmanOverlapServer.js";
import {
  addKsaCalendarDays,
  getKsaDateString,
  getKsaWeekdayIndexForDateString,
} from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function normalizeReportDate(value, now = new Date()) {
  const explicit = String(value || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  return addKsaCalendarDays(getKsaDateString(now), -1);
}

export function resolvePromoterSalesmanOverlapEmailSchedule(now = new Date(), {
  date = "",
  force = false,
} = {}) {
  const reportDate = normalizeReportDate(date, now);
  if (force || String(date || "").trim()) {
    return { date: reportDate, skipped: false, reason: "" };
  }
  const weekday = getKsaWeekdayIndexForDateString(getKsaDateString(now));
  if (weekday === 5) {
    return { date: reportDate, skipped: true, reason: "friday_holiday" };
  }
  return { date: reportDate, skipped: false, reason: "" };
}

export function resolvePromoterSalesmanOverlapRouteTrigger({ date, force, to, trigger } = {}) {
  if (String(trigger || "").trim()) return String(trigger).trim();
  if (String(to || "").trim() || truthyFlag(force) || String(date || "").trim()) return "manual";
  return "cron";
}

export async function claimPromoterSalesmanOverlapEmail(admin, date) {
  const settingKey = `${PROMOTER_SALESMAN_OVERLAP_EMAIL_KEY_PREFIX}${date}`;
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

export async function finishPromoterSalesmanOverlapEmail(admin, claim, counts = {}) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        lineCount: counts.lineCount || 0,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releasePromoterSalesmanOverlapEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function runPromoterSalesmanOverlapEmailCycle(admin, {
  date = "",
  now = new Date(),
  env = process.env,
  force = false,
  trigger = "cron",
  send = sendEmail,
  loadReport = loadPromoterSalesmanOverlapReport,
  claimSend = claimPromoterSalesmanOverlapEmail,
  finishSend = finishPromoterSalesmanOverlapEmail,
  releaseSend = releasePromoterSalesmanOverlapEmail,
} = {}) {
  const forceSend = truthyFlag(force) || truthyFlag(env.PROMOTER_SALESMAN_OVERLAP_EMAIL_FORCE);
  const schedule = resolvePromoterSalesmanOverlapEmailSchedule(now, { date, force: forceSend });
  if (schedule.skipped && !forceSend) {
    return {
      date: schedule.date,
      skipped: true,
      reason: schedule.reason,
      sentCount: 0,
      lineCount: 0,
      trigger,
    };
  }

  const reportDate = schedule.date;
  const isTestSend = Boolean(String(env.PROMOTER_SALESMAN_OVERLAP_EMAIL_TEST_TO || "").trim());
  const to = promoterSalesmanOverlapEmailRecipients(env);
  if (!to.length) {
    return { date: reportDate, skipped: true, reason: "no_recipients", sentCount: 0, lineCount: 0, trigger };
  }
  if (!isEmailConfigured(getMailerConfig(env))) {
    return { date: reportDate, skipped: true, reason: "email_not_configured", sentCount: 0, lineCount: 0, trigger };
  }

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) {
      return {
        date: reportDate,
        skipped: true,
        reason: "already_claimed_or_sent",
        sentCount: 0,
        lineCount: 0,
        trigger,
      };
    }
  }

  try {
    const report = await loadReport(admin, { date: reportDate });
    const rows = Array.isArray(report?.rows) ? report.rows : [];
    if (!rows.length) {
      if (claim) {
        await finishSend(admin, claim, { lineCount: 0 });
      }
      return {
        date: reportDate,
        skipped: true,
        reason: "no_overlaps",
        sentCount: 0,
        lineCount: 0,
        trigger,
      };
    }

    const message = buildPromoterSalesmanOverlapEmail({
      date: reportDate,
      rows,
      env,
    });
    const subject = isTestSend || forceSend ? `[TEST] ${message.subject}` : message.subject;
    await send({
      to,
      subject,
      html: message.html,
      text: message.text,
    }, env);

    if (claim) {
      await finishSend(admin, claim, { lineCount: message.lineCount });
    }

    return {
      date: reportDate,
      skipped: false,
      sentCount: 1,
      lineCount: message.lineCount,
      truncated: Boolean(message.truncated),
      to,
      trigger,
    };
  } catch (error) {
    if (claim) {
      try {
        await releaseSend(admin, claim);
      } catch (releaseError) {
        console.error("Failed to release promoter-salesman overlap email claim:", releaseError);
      }
    }
    throw error;
  }
}
