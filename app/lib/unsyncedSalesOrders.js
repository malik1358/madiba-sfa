import { sanitizeSalesOrderSyncPayload } from "./failedSalesOrderSync.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import {
  formatSalesmanOrderNumber,
  maxSequenceForPrefix,
  parseSalesmanOrderNumber,
} from "./salesmanOrderNumber.js";

export const DEFAULT_UNSYNCED_SALES_ORDERS_EMAIL_TO = ["malik@pinasz.com"];
export const UNSYNCED_SALES_ORDERS_EMAIL_KEY_PREFIX = "unsynced_sales_orders_email:";
export const OFFLINE_ORDER_QUEUE_HEARTBEAT_KEY_PREFIX = "offline_order_queue_heartbeat:";
/** How far back from the series tip to scan for missing numbers. */
export const UNSYNCED_ORDER_SEQUENCE_LOOKBACK = 40;
/** Ignore phone heartbeats older than this (stale device reports). */
export const HEARTBEAT_MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** Only flag queued phone orders older than this as still unsynced. */
export const HEARTBEAT_PENDING_MIN_AGE_MS = 30 * 60 * 1000;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export function unsyncedSalesOrdersEmailRecipients(env = {}) {
  const override = String(env.UNSYNCED_SALES_ORDERS_EMAIL_TO || "").trim();
  const testTo = String(env.UNSYNCED_SALES_ORDERS_EMAIL_TEST_TO || "").trim();
  const base = testTo || override || DEFAULT_UNSYNCED_SALES_ORDERS_EMAIL_TO.join(",");
  return [...new Set(parseEmailList(base).filter((email) => isLikelyEmail(email)))];
}

export function unsyncedSalesOrdersEmailCc(env = {}, to = []) {
  if (String(env.UNSYNCED_SALES_ORDERS_EMAIL_TEST_TO || "").trim()) return [];
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  return [...new Set(parseEmailList(env.UNSYNCED_SALES_ORDERS_EMAIL_CC))]
    .filter((email) => isLikelyEmail(email) && !recipients.has(email));
}

export function parseReservedOrderSequence(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      // Plain numeric string.
    }
  }
  const seq = Number(typeof value === "object" && value !== null ? value.lastSequence : value);
  return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
}

export function reservationPrefixFromSettingKey(settingKey = "") {
  const text = String(settingKey || "").trim();
  const match = text.match(/^salesman_order_seq:([A-Z0-9]+)$/i);
  return match ? String(match[1]).toUpperCase() : "";
}

/**
 * Missing sequences near the tip of a salesman order series.
 * 1) Reserved tip: reservedSequence > dbMax (allotted online, not in sales_orders yet)
 * 2) Holes only between existing tip numbers inside the lookback window
 *    (avoids flooding on sparse older history).
 */
export function findMissingOrderSequences({
  prefix = "",
  presentSequences = [],
  reservedSequence = 0,
  lookback = UNSYNCED_ORDER_SEQUENCE_LOOKBACK,
} = {}) {
  const resolvedPrefix = String(prefix || "").trim().toUpperCase();
  if (!resolvedPrefix) return [];

  const presentList = [...new Set(
    (Array.isArray(presentSequences) ? presentSequences : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)
      .map((value) => Math.floor(value)),
  )].sort((left, right) => left - right);
  const present = new Set(presentList);
  const dbMax = presentList.length ? presentList[presentList.length - 1] : 0;
  const reserved = Number(reservedSequence);
  const reservedMax = Number.isFinite(reserved) && reserved > 0 ? Math.floor(reserved) : 0;
  const upper = Math.max(dbMax, reservedMax);
  if (upper < 1) return [];

  const window = Number(lookback);
  const look = Number.isFinite(window) && window > 0 ? Math.floor(window) : UNSYNCED_ORDER_SEQUENCE_LOOKBACK;
  const windowStart = Math.max(1, upper - look + 1);
  const tipPresent = presentList.filter((sequence) => sequence >= windowStart && sequence <= upper);

  const missing = [];
  const pushMissing = (sequence, reason) => {
    if (!sequence || present.has(sequence)) return;
    if (missing.some((row) => row.sequence === sequence)) return;
    missing.push({
      prefix: resolvedPrefix,
      sequence,
      orderNumber: formatSalesmanOrderNumber(resolvedPrefix, sequence, { prefix: resolvedPrefix }),
      reason,
    });
  };

  for (let sequence = dbMax + 1; sequence <= reservedMax; sequence += 1) {
    pushMissing(sequence, "reserved_not_in_sales_orders");
  }

  for (let index = 1; index < tipPresent.length; index += 1) {
    const previous = tipPresent[index - 1];
    const current = tipPresent[index];
    for (let sequence = previous + 1; sequence < current; sequence += 1) {
      pushMissing(sequence, "sequence_gap");
    }
  }

  return missing.sort((left, right) => left.sequence - right.sequence);
}

export function collectPresentSequencesForPrefix(orderNumbers = [], prefix = "") {
  const resolvedPrefix = String(prefix || "").trim().toUpperCase();
  const sequences = [];
  (Array.isArray(orderNumbers) ? orderNumbers : []).forEach((value) => {
    const parsed = parseSalesmanOrderNumber(value);
    if (!parsed || parsed.prefix !== resolvedPrefix) return;
    sequences.push(parsed.sequence);
  });
  return sequences;
}

export function buildPrefixGapRows({
  reservations = [],
  orderNumbersByPrefix = new Map(),
  lookback = UNSYNCED_ORDER_SEQUENCE_LOOKBACK,
} = {}) {
  const rows = [];
  (Array.isArray(reservations) ? reservations : []).forEach((entry) => {
    const prefix = String(entry?.prefix || reservationPrefixFromSettingKey(entry?.settingKey) || "")
      .trim()
      .toUpperCase();
    if (!prefix) return;
    const reservedSequence = parseReservedOrderSequence(entry?.settingValue ?? entry?.reservedSequence);
    const presentSequences = collectPresentSequencesForPrefix(
      orderNumbersByPrefix.get(prefix) || entry?.orderNumbers || [],
      prefix,
    );
    const missing = findMissingOrderSequences({
      prefix,
      presentSequences,
      reservedSequence,
      lookback,
    });
    if (!missing.length) return;
    rows.push({
      prefix,
      reservedSequence: Math.max(
        reservedSequence,
        maxSequenceForPrefix(
          presentSequences.map((sequence) => formatSalesmanOrderNumber(prefix, sequence, { prefix })),
          prefix,
        ),
      ),
      dbMax: presentSequences.length ? Math.max(...presentSequences) : 0,
      missing,
    });
  });
  return rows.sort((left, right) => left.prefix.localeCompare(right.prefix));
}

export function normalizeHeartbeatPayload(body = {}, {
  userId = "",
  nowMs = Date.now(),
} = {}) {
  const salesmanCode = String(body?.salesmanCode || "").trim().toUpperCase();
  const salesmanName = String(body?.salesmanName || salesmanCode || "").trim();
  const deviceLabel = String(body?.deviceLabel || body?.deviceId || "").trim().slice(0, 80);
  const pending = (Array.isArray(body?.pending) ? body.pending : [])
    .map((row) => {
      const orderNumber = String(row?.orderNumber || "").trim().toUpperCase();
      const queuedAtMs = Number(row?.queuedAtMs || row?.queuedAt || 0);
      const payload = sanitizeSalesOrderSyncPayload(row?.payload || {});
      return {
        queueId: String(row?.queueId || "").trim().slice(0, 80),
        orderNumber,
        customerCode: String(row?.customerCode || "").trim().toUpperCase(),
        customerName: String(row?.customerName || "").trim().slice(0, 120),
        status: String(row?.status || "pending").trim().toLowerCase() || "pending",
        attempts: Math.max(0, Math.floor(Number(row?.attempts) || 0)),
        queuedAtMs: Number.isFinite(queuedAtMs) && queuedAtMs > 0 ? Math.floor(queuedAtMs) : 0,
        lastError: String(row?.lastError || "").trim().slice(0, 240),
        payload,
      };
    })
    .filter((row) => row.orderNumber || row.customerCode);

  return {
    userId: String(userId || body?.userId || "").trim(),
    salesmanCode,
    salesmanName,
    deviceLabel,
    reportedAt: new Date(nowMs).toISOString(),
    reportedAtMs: nowMs,
    pendingCount: pending.length,
    pending,
  };
}

export function selectStaleHeartbeatPendingOrders(heartbeats = [], {
  nowMs = Date.now(),
  maxAgeMs = HEARTBEAT_MAX_AGE_MS,
  minPendingAgeMs = HEARTBEAT_PENDING_MIN_AGE_MS,
  knownOrderNumbers = new Set(),
} = {}) {
  const known = knownOrderNumbers instanceof Set
    ? knownOrderNumbers
    : new Set(
      (Array.isArray(knownOrderNumbers) ? knownOrderNumbers : [])
        .map((value) => String(value || "").trim().toUpperCase())
        .filter(Boolean),
    );

  const rows = [];
  (Array.isArray(heartbeats) ? heartbeats : []).forEach((heartbeat) => {
    const reportedAtMs = Number(heartbeat?.reportedAtMs || Date.parse(heartbeat?.reportedAt || ""));
    if (!Number.isFinite(reportedAtMs) || reportedAtMs <= 0) return;
    if (nowMs - reportedAtMs > maxAgeMs) return;

    (Array.isArray(heartbeat?.pending) ? heartbeat.pending : []).forEach((item) => {
      const orderNumber = String(item?.orderNumber || "").trim().toUpperCase();
      if (orderNumber && known.has(orderNumber)) return;
      const queuedAtMs = Number(item?.queuedAtMs || 0);
      const ageMs = queuedAtMs > 0 ? nowMs - queuedAtMs : nowMs - reportedAtMs;
      if (ageMs < minPendingAgeMs) return;
      rows.push({
        salesmanCode: String(heartbeat?.salesmanCode || "").trim().toUpperCase(),
        salesmanName: String(heartbeat?.salesmanName || "").trim(),
        userId: String(heartbeat?.userId || "").trim(),
        deviceLabel: String(heartbeat?.deviceLabel || "").trim(),
        orderNumber,
        customerCode: String(item?.customerCode || "").trim().toUpperCase(),
        customerName: String(item?.customerName || "").trim(),
        status: String(item?.status || "pending").trim(),
        attempts: Number(item?.attempts) || 0,
        ageMinutes: Math.max(0, Math.round(ageMs / 60000)),
        lastError: String(item?.lastError || "").trim(),
        reportedAt: heartbeat?.reportedAt || new Date(reportedAtMs).toISOString(),
        source: "phone_queue_heartbeat",
      });
    });
  });

  return rows.sort((left, right) => {
    const salesman = left.salesmanName.localeCompare(right.salesmanName)
      || left.salesmanCode.localeCompare(right.salesmanCode);
    if (salesman) return salesman;
    return String(left.orderNumber || "").localeCompare(String(right.orderNumber || ""), undefined, { numeric: true });
  });
}

function groupGapMissingBySalesman(gapRows = [], profilesByPrefix = new Map()) {
  const groups = new Map();
  gapRows.forEach((row) => {
    const profiles = profilesByPrefix.get(row.prefix) || [];
    const label = profiles.length
      ? profiles.map((profile) => {
        const name = String(profile?.salesman_name || "").trim();
        const code = String(profile?.salesman_code || "").trim();
        return name && code ? `${name} (${code})` : (name || code || row.prefix);
      }).join(" / ")
      : `Prefix ${row.prefix}`;
    if (!groups.has(label)) {
      groups.set(label, {
        label,
        prefix: row.prefix,
        missing: [],
        reservedSequence: row.reservedSequence,
        dbMax: row.dbMax,
      });
    }
    const group = groups.get(label);
    group.missing.push(...row.missing);
    group.reservedSequence = Math.max(group.reservedSequence, row.reservedSequence);
    group.dbMax = Math.max(group.dbMax, row.dbMax);
  });
  return [...groups.values()].sort((left, right) => left.label.localeCompare(right.label));
}

export function buildUnsyncedSalesOrdersEmail({
  date,
  gapRows = [],
  heartbeatRows = [],
  profilesByPrefix = new Map(),
} = {}) {
  const salesmanGroups = groupGapMissingBySalesman(gapRows, profilesByPrefix);
  const gapCount = salesmanGroups.reduce((sum, group) => sum + group.missing.length, 0);
  const phoneCount = heartbeatRows.length;
  const total = gapCount + phoneCount;
  const allClear = total === 0;

  const gapSections = salesmanGroups.map((group) => {
    const lines = group.missing.map((item, index) => {
      const background = index % 2 ? "#f4fafa" : "#ffffff";
      return `<tr style="background:${background}">
        <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(item.orderNumber)}</td>
        <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(item.reason.replace(/_/g, " "))}</td>
      </tr>`;
    }).join("");
    return `<h3 style="margin:18px 0 8px;color:#0f4c5c">${escapeHtml(group.label)}</h3>
      <p style="margin:0 0 8px;color:#52656c;font-size:12px">Series tip reserved ${escapeHtml(group.reservedSequence)} · highest saved ${escapeHtml(group.dbMax)} · missing ${escapeHtml(group.missing.length)}</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;margin:0 0 8px">
        <thead><tr style="background:#0f4c5c;color:#ffffff">
          <th style="padding:10px;text-align:left">Order number</th>
          <th style="padding:10px;text-align:left">Signal</th>
        </tr></thead>
        <tbody>${lines}</tbody>
      </table>`;
  }).join("");

  const phoneRowsHtml = heartbeatRows.map((row, index) => {
    const background = index % 2 ? "#f4fafa" : "#ffffff";
    const who = row.salesmanName && row.salesmanCode
      ? `${row.salesmanName} (${row.salesmanCode})`
      : (row.salesmanName || row.salesmanCode || row.userId || "Unknown");
    return `<tr style="background:${background}">
      <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(who)}</td>
      <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(row.orderNumber || "-")}</td>
      <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(row.customerCode || "-")} ${escapeHtml(row.customerName || "")}</td>
      <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(row.ageMinutes)}m / ${escapeHtml(row.attempts)} tries</td>
      <td style="padding:8px;border:1px solid #d7e4e8">${escapeHtml(row.lastError || row.status || "")}</td>
    </tr>`;
  }).join("");

  const phoneSection = phoneCount
    ? `<h3 style="margin:18px 0 8px;color:#0f4c5c">Phone queue still pending (${phoneCount})</h3>
      <p style="margin:0 0 8px;color:#52656c;font-size:12px">Reported by the salesman phone in the last 36 hours and still not on the server after 30 minutes.</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr style="background:#0f4c5c;color:#ffffff">
          <th style="padding:10px;text-align:left">Salesman</th>
          <th style="padding:10px;text-align:left">Order</th>
          <th style="padding:10px;text-align:left">Customer</th>
          <th style="padding:10px;text-align:left">Age / attempts</th>
          <th style="padding:10px;text-align:left">Last error</th>
        </tr></thead>
        <tbody>${phoneRowsHtml}</tbody>
      </table>`
    : "";

  const summary = allClear
    ? "All clear: no reserved-number gaps and no phone-reported unsynced sales orders."
    : `Unsynced sales-order signals: ${gapCount} sequence gap(s), ${phoneCount} phone-queue order(s).`;

  const subject = allClear
    ? `Unsynced sales orders — ${date} — all clear`
    : `Unsynced sales orders — ${date} — ${total} signal(s)`;

  const html = `<div style="font-family:Arial,sans-serif;color:#14323a">
    <h2 style="margin:0 0 8px">Unsynced sales orders — ${escapeHtml(date)}</h2>
    <p style="margin:0 0 12px">${escapeHtml(summary)}</p>
    ${allClear ? "" : gapSections}
    ${allClear ? "" : phoneSection}
    <p style="margin:16px 0 0;color:#52656c;font-size:12px">
      Sequence gaps come from allotted salesman order numbers (server reservation / series holes) with no matching <code>sales_orders</code> row.
      Phone-queue rows come from device heartbeats. When the phone is online it now sends the queued order payload, and the server saves it automatically.
      An order that never allotted a number and never opened the app online cannot appear here until the phone reports.
    </p>
  </div>`;

  const textLines = [
    `Unsynced sales orders — ${date}`,
    summary,
  ];
  salesmanGroups.forEach((group) => {
    textLines.push("", group.label, `Reserved ${group.reservedSequence} · saved max ${group.dbMax}`);
    group.missing.forEach((item) => textLines.push(`${item.orderNumber} | ${item.reason}`));
  });
  if (phoneCount) {
    textLines.push("", `Phone queue still pending (${phoneCount})`);
    heartbeatRows.forEach((row) => {
      textLines.push([
        row.salesmanCode || row.salesmanName,
        row.orderNumber || "-",
        row.customerCode || "-",
        `${row.ageMinutes}m`,
        row.lastError || row.status || "",
      ].join(" | "));
    });
  }

  return { subject, html, text: textLines.join("\n"), gapCount, phoneCount, total, allClear };
}
