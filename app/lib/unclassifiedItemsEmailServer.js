import { randomUUID } from "node:crypto";
import {
  UNCLASSIFIED_ITEMS_EMAIL_KEY_PREFIX,
  buildUnclassifiedItemRows,
  buildUnclassifiedItemsEmail,
  unclassifiedItemsEmailCc,
  unclassifiedItemsEmailRecipients,
} from "./unclassifiedItemsEmail.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { getKsaDateString } from "./workdayActivity.js";

const PAGE_SIZE = 1000;
const SELECT = "item_code,item_name,category,transaction_date,id";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Pages through `active_sales` rows with no category (null, blank, or "Unclassified").
 * Newest first so the item name comes from the latest raw import row.
 */
export async function loadUnclassifiedSalesRows(admin) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("active_sales")
      .select(SELECT)
      .or("category.is.null,category.ilike.*unclassified*")
      .order("transaction_date", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

export async function claimUnclassifiedItemsEmail(admin, date) {
  const settingKey = `${UNCLASSIFIED_ITEMS_EMAIL_KEY_PREFIX}${date}`;
  const claim = JSON.stringify({ status: "sending", token: randomUUID(), claimedAt: new Date().toISOString() });
  const { error } = await admin.from("system_settings").insert({ setting_key: settingKey, setting_value: claim });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

export async function finishUnclassifiedItemsEmail(admin, claim, count) {
  const { error } = await admin.from("system_settings")
    .update({ setting_value: JSON.stringify({ status: "sent", sentAt: new Date().toISOString(), items: count }) })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseUnclassifiedItemsEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

/**
 * Daily Unclassified items digest. Sends only when at least one item is unclassified.
 * A zero list sends nothing and releases the day's claim, so a later run that day can still send.
 */
export async function runUnclassifiedItemsEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  send = sendEmail,
  loadRows = loadUnclassifiedSalesRows,
  claimSend = claimUnclassifiedItemsEmail,
  finishSend = finishUnclassifiedItemsEmail,
  releaseSend = releaseUnclassifiedItemsEmail,
} = {}) {
  const reportDate = getKsaDateString(now);
  const forceSend = truthyFlag(force) || truthyFlag(env.UNCLASSIFIED_ITEMS_EMAIL_FORCE);
  const isTestSend = Boolean(String(env.UNCLASSIFIED_ITEMS_EMAIL_TEST_TO || "").trim());
  const to = unclassifiedItemsEmailRecipients(env);
  const cc = unclassifiedItemsEmailCc(env, to);
  if (!to.length) throw new Error("No unclassified items recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  const rows = buildUnclassifiedItemRows(await loadRows(admin));
  if (!rows.length) {
    return { date: reportDate, skipped: true, reason: "no_unclassified_items", sentCount: 0, items: 0 };
  }

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) return { date: reportDate, skipped: true, reason: "already_claimed_or_sent", sentCount: 0, items: rows.length };
  }

  let delivered = false;
  try {
    const message = buildUnclassifiedItemsEmail({ date: reportDate, rows });
    if (forceSend || isTestSend) message.subject = `[TEST] ${message.subject}`;
    await send({ ...message, to, cc }, env);
    delivered = true;
    if (claim) await finishSend(admin, claim, rows.length);
    return { date: reportDate, sentCount: 1, items: rows.length, forced: forceSend || isTestSend, to, cc };
  } catch (error) {
    if (claim && !delivered) await releaseSend(admin, claim);
    throw error;
  }
}
