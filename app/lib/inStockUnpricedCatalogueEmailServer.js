import { randomUUID } from "node:crypto";
import {
  IN_STOCK_UNPRICED_CATALOGUE_EMAIL_KEY_PREFIX,
  buildInStockUnpricedCatalogueEmail,
  inStockUnpricedCatalogueEmailRecipients,
} from "./inStockUnpricedCatalogueEmail.js";
import { loadInStockUnpricedCatalogueReport } from "./inStockUnpricedCatalogueServer.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { getKsaDateString } from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export async function claimInStockUnpricedCatalogueEmail(admin, date) {
  const settingKey = `${IN_STOCK_UNPRICED_CATALOGUE_EMAIL_KEY_PREFIX}${date}`;
  const claim = JSON.stringify({ status: "sending", token: randomUUID(), claimedAt: new Date().toISOString() });
  const { error } = await admin.from("system_settings").insert({ setting_key: settingKey, setting_value: claim });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

export async function finishInStockUnpricedCatalogueEmail(admin, claim, count) {
  const { error } = await admin.from("system_settings")
    .update({ setting_value: JSON.stringify({ status: "sent", sentAt: new Date().toISOString(), missing: count }) })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseInStockUnpricedCatalogueEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function runInStockUnpricedCatalogueEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  send = sendEmail,
  loadReport = loadInStockUnpricedCatalogueReport,
  claimSend = claimInStockUnpricedCatalogueEmail,
  finishSend = finishInStockUnpricedCatalogueEmail,
  releaseSend = releaseInStockUnpricedCatalogueEmail,
} = {}) {
  const reportDate = getKsaDateString(now);
  const forceSend = truthyFlag(force) || truthyFlag(env.IN_STOCK_UNPRICED_CATALOGUE_EMAIL_FORCE);
  const isTestSend = Boolean(String(env.IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TEST_TO || "").trim());
  const to = inStockUnpricedCatalogueEmailRecipients(env);
  if (!to.length) throw new Error("No in-stock unpriced catalogue recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) return { date: reportDate, skipped: true, reason: "already_claimed_or_sent", sentCount: 0 };
  }

  let delivered = false;
  try {
    const report = await loadReport(admin);
    if (report.stockReady === false) {
      if (claim) await releaseSend(admin, claim);
      return { date: reportDate, skipped: true, reason: "eod_stock_not_ready", sentCount: 0, warnings: report.warnings || [] };
    }
    if (report.priceReady === false) {
      if (claim) await releaseSend(admin, claim);
      return { date: reportDate, skipped: true, reason: "price_cache_empty", sentCount: 0, warnings: report.warnings || [] };
    }
    const message = buildInStockUnpricedCatalogueEmail({ date: reportDate, ...report });
    if (forceSend || isTestSend) message.subject = `[TEST] ${message.subject}`;
    await send({ ...message, to }, env);
    delivered = true;
    if (claim) await finishSend(admin, claim, report.summary?.missing || 0);
    return {
      date: reportDate,
      sentCount: 1,
      missing: report.summary?.missing || 0,
      pricedInStock: report.summary?.pricedInStock || 0,
      stockDate: report.summary?.stockDate || "",
      forced: forceSend || isTestSend,
      to,
      warnings: report.warnings || [],
    };
  } catch (error) {
    if (claim && !delivered) await releaseSend(admin, claim);
    throw error;
  }
}
