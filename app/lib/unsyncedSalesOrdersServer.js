import { randomUUID } from "node:crypto";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import {
  resolveSalesmanOrderPrefix,
} from "./salesmanOrderNumber.js";
import {
  OFFLINE_ORDER_QUEUE_HEARTBEAT_KEY_PREFIX,
  UNSYNCED_SALES_ORDERS_EMAIL_KEY_PREFIX,
  buildPrefixGapRows,
  buildUnsyncedSalesOrdersEmail,
  reservationPrefixFromSettingKey,
  selectStaleHeartbeatPendingOrders,
  unsyncedSalesOrdersEmailCc,
  unsyncedSalesOrdersEmailRecipients,
} from "./unsyncedSalesOrders.js";
import { getKsaDateString } from "./workdayActivity.js";

const PAGE_SIZE = 1000;

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

async function fetchPagedRows(admin, table, select, applyFilters) {
  const rows = [];
  let from = 0;
  while (true) {
    let query = admin.from(table).select(select).range(from, from + PAGE_SIZE - 1);
    query = applyFilters(query);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

export async function loadOrderNumberReservations(admin) {
  const rows = await fetchPagedRows(
    admin,
    "system_settings",
    "setting_key,setting_value",
    (query) => query.like("setting_key", "salesman_order_seq:%"),
  );
  return (rows || []).map((row) => ({
    settingKey: row.setting_key,
    prefix: reservationPrefixFromSettingKey(row.setting_key),
    settingValue: row.setting_value,
  })).filter((row) => row.prefix);
}

export async function loadSalesOrderNumbers(admin) {
  const rows = await fetchPagedRows(
    admin,
    "sales_orders",
    "order_number",
    (query) => query.not("order_number", "is", null),
  );
  return (rows || [])
    .map((row) => String(row.order_number || "").trim().toUpperCase())
    .filter(Boolean);
}

export async function loadActiveSalesmanProfiles(admin) {
  const rows = await fetchPagedRows(
    admin,
    "profiles",
    "id,salesman_code,salesman_name,is_active,role",
    (query) => query.not("salesman_code", "is", null),
  );
  return (rows || []).filter((row) => row.is_active !== false && String(row.salesman_code || "").trim());
}

export function buildProfilesByOrderPrefix(profiles = []) {
  const peerCodes = profiles.map((profile) => String(profile.salesman_code || "").trim());
  const byPrefix = new Map();
  profiles.forEach((profile) => {
    const code = String(profile.salesman_code || "").trim();
    const prefix = resolveSalesmanOrderPrefix(code, peerCodes);
    if (!prefix) return;
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
    byPrefix.get(prefix).push(profile);
  });
  return byPrefix;
}

export async function loadOfflineOrderQueueHeartbeats(admin) {
  const rows = await fetchPagedRows(
    admin,
    "system_settings",
    "setting_key,setting_value",
    (query) => query.like("setting_key", `${OFFLINE_ORDER_QUEUE_HEARTBEAT_KEY_PREFIX}%`),
  );
  return (rows || []).map((row) => {
    let value = row.setting_value;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        value = null;
      }
    }
    if (!value || typeof value !== "object") return null;
    return value;
  }).filter(Boolean);
}

export async function upsertOfflineOrderQueueHeartbeat(admin, heartbeat) {
  const userId = String(heartbeat?.userId || "").trim();
  if (!userId) throw new Error("userId is required for the offline order queue heartbeat.");
  const settingKey = `${OFFLINE_ORDER_QUEUE_HEARTBEAT_KEY_PREFIX}${userId}`;
  const { error } = await admin.from("system_settings").upsert({
    setting_key: settingKey,
    setting_value: JSON.stringify(heartbeat),
  }, { onConflict: "setting_key" });
  if (error) throw error;
  return { settingKey, pendingCount: Number(heartbeat?.pendingCount) || 0 };
}

export async function claimUnsyncedSalesOrdersEmail(admin, date) {
  const settingKey = `${UNSYNCED_SALES_ORDERS_EMAIL_KEY_PREFIX}${date}`;
  const claim = JSON.stringify({ status: "sending", token: randomUUID(), claimedAt: new Date().toISOString() });
  const { error } = await admin.from("system_settings").insert({ setting_key: settingKey, setting_value: claim });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

export async function finishUnsyncedSalesOrdersEmail(admin, claim, totals) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        ...totals,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseUnsyncedSalesOrdersEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

/**
 * Daily unsynced sales-order digest for Malik.
 * Always sends (including all-clear) so a quiet day still confirms the check ran.
 */
export async function runUnsyncedSalesOrdersEmailCycle(admin, {
  now = new Date(),
  env = process.env,
  force = false,
  send = sendEmail,
  loadReservations = loadOrderNumberReservations,
  loadOrderNumbers = loadSalesOrderNumbers,
  loadProfiles = loadActiveSalesmanProfiles,
  loadHeartbeats = loadOfflineOrderQueueHeartbeats,
  claimSend = claimUnsyncedSalesOrdersEmail,
  finishSend = finishUnsyncedSalesOrdersEmail,
  releaseSend = releaseUnsyncedSalesOrdersEmail,
} = {}) {
  const reportDate = getKsaDateString(now);
  const forceSend = truthyFlag(force) || truthyFlag(env.UNSYNCED_SALES_ORDERS_EMAIL_FORCE);
  const isTestSend = Boolean(String(env.UNSYNCED_SALES_ORDERS_EMAIL_TEST_TO || "").trim());
  const to = unsyncedSalesOrdersEmailRecipients(env);
  const cc = unsyncedSalesOrdersEmailCc(env, to);
  if (!to.length) throw new Error("No unsynced sales-order email recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  const [reservations, orderNumbers, profiles, heartbeats] = await Promise.all([
    loadReservations(admin),
    loadOrderNumbers(admin),
    loadProfiles(admin),
    loadHeartbeats(admin),
  ]);

  const orderNumbersByPrefix = new Map();
  reservations.forEach((reservation) => {
    const prefix = reservation.prefix;
    if (!prefix || orderNumbersByPrefix.has(prefix)) return;
    orderNumbersByPrefix.set(
      prefix,
      orderNumbers.filter((orderNumber) => {
        const text = String(orderNumber || "").trim().toUpperCase();
        return text.startsWith(prefix) && /^[A-Z]+\d+$/.test(text);
      }),
    );
  });

  const gapRows = buildPrefixGapRows({ reservations, orderNumbersByPrefix });
  const knownOrderNumbers = new Set(orderNumbers);
  const heartbeatRows = selectStaleHeartbeatPendingOrders(heartbeats, {
    nowMs: now.getTime(),
    knownOrderNumbers,
  });
  const profilesByPrefix = buildProfilesByOrderPrefix(profiles);
  const message = buildUnsyncedSalesOrdersEmail({
    date: reportDate,
    gapRows,
    heartbeatRows,
    profilesByPrefix,
  });

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) {
      return {
        date: reportDate,
        skipped: true,
        reason: "already_claimed_or_sent",
        sentCount: 0,
        gapCount: message.gapCount,
        phoneCount: message.phoneCount,
        total: message.total,
      };
    }
  }

  let delivered = false;
  try {
    if (forceSend || isTestSend) message.subject = `[TEST] ${message.subject}`;
    await send({ ...message, to, cc }, env);
    delivered = true;
    if (claim) {
      await finishSend(admin, claim, {
        gapCount: message.gapCount,
        phoneCount: message.phoneCount,
        total: message.total,
        allClear: message.allClear,
      });
    }
    return {
      date: reportDate,
      sentCount: 1,
      gapCount: message.gapCount,
      phoneCount: message.phoneCount,
      total: message.total,
      allClear: message.allClear,
      forced: forceSend || isTestSend,
      to,
      cc,
    };
  } catch (error) {
    if (claim && !delivered) await releaseSend(admin, claim);
    throw error;
  }
}
