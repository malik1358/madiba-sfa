import { randomUUID } from "node:crypto";
import {
  INVOICE_UPLOAD_TIMING_EMAIL_KEY_PREFIX,
  buildInvoiceUploadTimingUserEmail,
  invoiceUploadTimingEmailClaimKey,
  invoiceUploadTimingEmailRecipients,
} from "./invoiceUploadTimingEmail.js";
import { loadInvoiceUploadTimingReport } from "./invoiceUploadTimingServer.js";
import { getMailerConfig, isEmailConfigured, parseEmailList, sendEmail } from "./mailer.js";
import {
  addKsaCalendarDays,
  getKsaDateString,
  getKsaWeekdayIndex,
  getKsaWeekdayIndexForDateString,
  getPreviousKsaDateString,
  isKsaOrderDay,
} from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function parseInvoiceUploadTimingEmailDate(value, now = new Date()) {
  const date = String(value || "").trim();
  if (!date) {
    const previousDate = getPreviousKsaDateString(now);
    return getKsaWeekdayIndexForDateString(previousDate) === 5
      ? addKsaCalendarDays(previousDate, -1)
      : previousDate;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Invalid report date. Use YYYY-MM-DD.");
  }
  return date;
}

export function resolveInvoiceUploadTimingEmailSchedule(date, now = new Date()) {
  const explicit = String(date || "").trim();
  if (explicit) {
    return { date: parseInvoiceUploadTimingEmailDate(explicit, now), skipped: false, reason: "" };
  }

  const previousDate = getPreviousKsaDateString(now);
  const previousWeekday = getKsaWeekdayIndexForDateString(previousDate);

  if (previousWeekday === 5) {
    return { date: addKsaCalendarDays(previousDate, -1), skipped: false, reason: "" };
  }

  if (getKsaWeekdayIndex(now) === 5) {
    return { date: previousDate, skipped: true, reason: "friday_holiday" };
  }

  if (!isKsaOrderDay(previousDate)) {
    return { date: previousDate, skipped: true, reason: "not_order_day" };
  }

  return { date: previousDate, skipped: false, reason: "" };
}

export function resolveInvoiceUploadTimingEmailRouteTrigger({ date, force, to, trigger } = {}) {
  if (String(trigger || "").trim()) return String(trigger).trim();
  if (String(to || "").trim() || truthyFlag(force) || String(date || "").trim()) return "manual";
  return "cron";
}

export async function claimInvoiceUploadTimingEmail(admin, date) {
  const settingKey = invoiceUploadTimingEmailClaimKey(date);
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

export async function finishInvoiceUploadTimingEmail(admin, claim, summary = {}) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        ...summary,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseInvoiceUploadTimingEmailClaim(admin, claim) {
  if (!claim?.settingKey) return;
  await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
}

export async function runInvoiceUploadTimingEmailCycle(admin, {
  force = false,
  date = "",
  to = "",
  now = new Date(),
  env = process.env,
  trigger = "cron",
  send = sendEmail,
  loadReport = loadInvoiceUploadTimingReport,
  claimSend = claimInvoiceUploadTimingEmail,
  finishSend = finishInvoiceUploadTimingEmail,
  releaseSend = releaseInvoiceUploadTimingEmailClaim,
} = {}) {
  const schedule = resolveInvoiceUploadTimingEmailSchedule(date, now);
  const forceSend = truthyFlag(force) || truthyFlag(env.INVOICE_UPLOAD_TIMING_EMAIL_FORCE);

  if (schedule.skipped && !forceSend && !String(date || "").trim()) {
    return {
      date: schedule.date,
      skipped: true,
      reason: schedule.reason,
      sentCount: 0,
      uploadCount: 0,
      trigger,
    };
  }

  const reportDate = schedule.date;
  const testTo = parseEmailList(to || env.INVOICE_UPLOAD_TIMING_EMAIL_TEST_TO || "");
  const isTestSend = testTo.length > 0;
  const recipients = isTestSend ? testTo : invoiceUploadTimingEmailRecipients(env);

  if (!recipients.length) {
    return {
      date: reportDate,
      skipped: true,
      reason: "no_recipients",
      sentCount: 0,
      uploadCount: 0,
      trigger,
    };
  }
  if (!isEmailConfigured(getMailerConfig(env))) {
    return {
      date: reportDate,
      skipped: true,
      reason: "email_not_configured",
      sentCount: 0,
      uploadCount: 0,
      trigger,
    };
  }

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) {
      return {
        date: reportDate,
        skipped: true,
        reason: "already_claimed_or_sent",
        claimKey: invoiceUploadTimingEmailClaimKey(reportDate),
        sentCount: 0,
        uploadCount: 0,
        trigger,
      };
    }
  }

  try {
    // End of the report KSA day so historical loads are not capped at "now".
    const dayEnd = new Date(`${reportDate}T20:59:59.999Z`);
    const asOf = Number.isFinite(dayEnd.getTime()) ? dayEnd : now;
    const report = await loadReport(admin, { date: reportDate, now: asOf });
    const people = Array.isArray(report?.people) ? report.people : [];
    const rows = Array.isArray(report?.rows) ? report.rows : [];

    if (!people.length) {
      if (claim) {
        await finishSend(admin, claim, { uploadCount: 0, sentCount: 0, uploaderCount: 0 });
      }
      return {
        date: reportDate,
        skipped: true,
        reason: "no_uploads",
        sentCount: 0,
        uploadCount: 0,
        trigger,
      };
    }

    const sent = [];
    for (const person of people) {
      const personRows = rows.filter((row) => row.uploadedBy === person.userId);
      const mail = buildInvoiceUploadTimingUserEmail({
        date: reportDate,
        person,
        rows: personRows,
        env,
      });
      const subject = forceSend || isTestSend ? `[TEST] ${mail.subject}` : mail.subject;
      await send({
        to: recipients,
        subject,
        html: mail.html,
        text: mail.text,
      }, env);
      sent.push({
        userId: mail.userId,
        uploaderName: mail.uploaderName,
        uploadCount: mail.uploadCount,
        to: recipients,
      });
    }

    if (claim) {
      await finishSend(admin, claim, {
        sentCount: sent.length,
        uploadCount: rows.length,
        uploaderCount: people.length,
      });
    }

    return {
      date: reportDate,
      skipped: false,
      sentCount: sent.length,
      uploadCount: rows.length,
      uploaderCount: people.length,
      forced: forceSend || isTestSend,
      to: recipients,
      sends: sent,
      trigger,
    };
  } catch (error) {
    if (claim) {
      try {
        await releaseSend(admin, claim);
      } catch (releaseError) {
        console.error("Failed to release invoice-upload-timing email claim:", releaseError);
      }
    }
    throw error;
  }
}

export { INVOICE_UPLOAD_TIMING_EMAIL_KEY_PREFIX, getKsaDateString };
