import { randomUUID } from "node:crypto";
import {
  BILL_MISMATCH_EMAIL_KEY_PREFIX,
  billMismatchEmailRecipients,
  buildBillMismatchEmail,
  summarizeBillMismatches,
} from "./billMismatchEmail.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { readOutstandingReconcileDataset } from "./outstandingReconcileServer.js";
import {
  getKsaDateString,
  getKsaWeekdayIndexForDateString,
} from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/** Friday is the weekly day off in this business; other days send unless forced. */
export function resolveBillMismatchEmailSchedule(now = new Date(), { force = false } = {}) {
  const reportDate = getKsaDateString(now);
  if (force) return { date: reportDate, skipped: false, reason: "" };
  const weekday = getKsaWeekdayIndexForDateString(reportDate);
  if (weekday === 5) return { date: reportDate, skipped: true, reason: "friday_holiday" };
  return { date: reportDate, skipped: false, reason: "" };
}

export async function claimBillMismatchEmail(admin, date) {
  const settingKey = `${BILL_MISMATCH_EMAIL_KEY_PREFIX}${date}`;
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

export async function finishBillMismatchEmail(admin, claim, counts = {}) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        lineCount: counts.lineCount || 0,
        pending: counts.pending || 0,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseBillMismatchEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

/**
 * Daily Bill mismatch digest. Reads the saved Outstanding Compare reconcile dataset
 * (rebuilt on upload or Recalculate) and emails its bill-mismatch rows once per KSA day.
 * Zero rows finishes the claim as sent with lineCount 0 and sends no mail.
 */
export async function runBillMismatchEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  trigger = "cron",
  send = sendEmail,
  readDataset = readOutstandingReconcileDataset,
  claimSend = claimBillMismatchEmail,
  finishSend = finishBillMismatchEmail,
  releaseSend = releaseBillMismatchEmail,
} = {}) {
  const forceSend = truthyFlag(force) || truthyFlag(env.BILL_MISMATCH_EMAIL_FORCE);
  const schedule = resolveBillMismatchEmailSchedule(now, { force: forceSend });
  const reportDate = schedule.date;
  if (schedule.skipped) {
    return { date: reportDate, skipped: true, reason: schedule.reason, sentCount: 0, lineCount: 0, trigger };
  }

  const isTestSend = Boolean(String(env.BILL_MISMATCH_EMAIL_TEST_TO || "").trim());
  const to = billMismatchEmailRecipients(env);
  if (!to.length) {
    return { date: reportDate, skipped: true, reason: "no_recipients", sentCount: 0, lineCount: 0, trigger };
  }
  if (!isEmailConfigured(getMailerConfig(env))) {
    return { date: reportDate, skipped: true, reason: "email_not_configured", sentCount: 0, lineCount: 0, trigger };
  }

  let claim = null;
  if (!isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) {
      return { date: reportDate, skipped: true, reason: "already_claimed_or_sent", sentCount: 0, lineCount: 0, trigger };
    }
  }

  try {
    const dataset = await readDataset(admin);
    const rows = Array.isArray(dataset?.mismatchRows) ? dataset.mismatchRows : [];
    const totals = summarizeBillMismatches(rows);

    if (!rows.length) {
      if (claim) await finishSend(admin, claim, { lineCount: 0, pending: 0 });
      return {
        date: reportDate,
        skipped: true,
        reason: "no_mismatches",
        sentCount: 0,
        lineCount: 0,
        pending: 0,
        trigger,
      };
    }

    const message = buildBillMismatchEmail({ rows, builtAt: dataset.builtAt, now, env });
    const subject = isTestSend ? `[TEST] ${message.subject}` : message.subject;
    await send({
      to,
      cc: [],
      subject,
      html: message.html,
      text: message.text,
    }, env);

    if (claim) {
      await finishSend(admin, claim, { lineCount: totals.count, pending: totals.pending });
    }

    return {
      date: reportDate,
      skipped: false,
      sentCount: 1,
      lineCount: totals.count,
      pending: totals.pending,
      builtAt: dataset.builtAt || "",
      to,
      trigger,
    };
  } catch (error) {
    if (claim) {
      try {
        await releaseSend(admin, claim);
      } catch (releaseError) {
        console.error("Failed to release bill mismatch email claim:", releaseError);
      }
    }
    throw error;
  }
}
