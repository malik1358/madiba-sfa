import { randomUUID } from "node:crypto";
import { resolveAppOrigin } from "./inactivityEmail.js";
import {
  LOCAL_REPEAT_ORDER_EMAIL_KEY_PREFIX,
  buildLocalRepeatOrderEmail,
  localRepeatOrderEmailCc,
  localRepeatOrderEmailRecipients,
} from "./localRepeatOrderEmail.js";
import { loadLocalRepeatOrderReport } from "./localRepeatOrderServer.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { getKsaDateString } from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export async function claimLocalRepeatOrderEmail(admin, date) {
  const settingKey = `${LOCAL_REPEAT_ORDER_EMAIL_KEY_PREFIX}${date}`;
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

export async function finishLocalRepeatOrderEmail(admin, claim, count) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        items: count,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseLocalRepeatOrderEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

/**
 * Daily local repeat-order digest. Sends only when at least one local non-BM
 * item is below one month of average sales. A zero list releases the claim.
 */
export async function runLocalRepeatOrderEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  send = sendEmail,
  loadReport = loadLocalRepeatOrderReport,
  claimSend = claimLocalRepeatOrderEmail,
  finishSend = finishLocalRepeatOrderEmail,
  releaseSend = releaseLocalRepeatOrderEmail,
} = {}) {
  const reportDate = getKsaDateString(now);
  const forceSend = truthyFlag(force) || truthyFlag(env.LOCAL_REPEAT_ORDER_EMAIL_FORCE);
  const isTestSend = Boolean(String(env.LOCAL_REPEAT_ORDER_EMAIL_TEST_TO || "").trim());
  const to = localRepeatOrderEmailRecipients(env);
  const cc = localRepeatOrderEmailCc(env, to);
  if (!to.length) throw new Error("No local repeat-order recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) {
    throw new Error("Email is not configured on the server.");
  }

  const report = await loadReport(admin, { now, includeOk: false });
  const rows = Array.isArray(report?.rows) ? report.rows.filter((row) => row.needsReorder) : [];
  if (!rows.length) {
    return {
      date: reportDate,
      skipped: true,
      reason: "no_reorder_items",
      sentCount: 0,
      items: 0,
      stockDate: report?.stockDate || "",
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
        sentCount: 0,
        items: rows.length,
      };
    }
  }

  let delivered = false;
  try {
    const origin = resolveAppOrigin(env);
    const message = buildLocalRepeatOrderEmail({
      date: reportDate,
      stockDate: report?.stockDate || "",
      rows,
      summary: report?.summary || {},
      reportUrl: origin ? `${origin}/management/local-repeat-order` : "",
    });
    if (forceSend || isTestSend) message.subject = `[TEST] ${message.subject}`;
    await send({ ...message, to, cc }, env);
    delivered = true;
    if (claim) await finishSend(admin, claim, rows.length);
    return {
      date: reportDate,
      sentCount: 1,
      items: rows.length,
      suggestedQtyTotal: report?.summary?.suggestedQtyTotal || 0,
      stockDate: report?.stockDate || "",
      forced: forceSend || isTestSend,
      to,
      cc,
    };
  } catch (error) {
    if (claim && !delivered) await releaseSend(admin, claim);
    throw error;
  }
}
