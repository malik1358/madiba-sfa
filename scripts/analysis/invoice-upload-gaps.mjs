/**
 * Production read: gaps between consecutive invoice PDF uploads
 * for Jenil and Shreyans.
 *
 * Env:
 *   BACKUP_SUPABASE_URL + BACKUP_SUPABASE_SERVICE_ROLE_KEY
 * Optional:
 *   MODE=today|days (default days)
 *   DAYS (default 4; used when MODE=days)
 *   KSA_DATE=YYYY-MM-DD (optional override for MODE=today)
 *   AS_OF=ISO timestamp
 */
import { createClient } from "@supabase/supabase-js";

const META_PAGE = 1000;
const ORDER_CHUNK = 200;
const TARGET_NAMES = ["jenil", "shreyans", "shreyansh"];
const MODE = String(process.env.MODE || "days").trim().toLowerCase() === "today" ? "today" : "days";
const DAYS = Math.max(1, Number(process.env.DAYS || 4) || 4);
const PENDING_INVOICE = "Pending for invoice creation";
const INVOICE_MADE = "Invoice made";

function parseMeta(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function avg(nums) {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function ksaStamp(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function getKsaDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function ksaDayBounds(dateString) {
  const match = String(dateString || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error("Invalid KSA date string.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return {
    startIso: new Date(Date.UTC(year, month - 1, day, -3, 0, 0, 0)).toISOString(),
    endIso: new Date(Date.UTC(year, month - 1, day, 20, 59, 59, 999)).toISOString(),
  };
}

function matchesTargetName(name) {
  const n = String(name || "").trim().toLowerCase();
  return TARGET_NAMES.some((t) => n.includes(t));
}

function chunkList(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function normStatus(status) {
  return String(status || "").trim().toLowerCase();
}

function isPendingForInvoiceCreationStatus(status) {
  return normStatus(status) === PENDING_INVOICE.toLowerCase();
}

function isBlockedInvoiceStatus(status) {
  const s = normStatus(status);
  return s === "pending for approval"
    || s === "pending for credit approval"
    || s === "waiting for credit application"
    || s === "rejected by management"
    || s === "waiting for overdue collection"
    || s === "quotation submitted waiting for the payment"
    || s === "pending with salesman"
    || s === "stock unavailable"
    || s === "waiting for stock transfer";
}

function sortedHistory(meta) {
  return [...(Array.isArray(meta?.statusHistory) ? meta.statusHistory : [])]
    .map((entry) => ({
      atMs: Date.parse(String(entry?.at || "")),
      from: String(entry?.from || "").trim(),
      to: String(entry?.to || "").trim(),
    }))
    .filter((entry) => Number.isFinite(entry.atMs))
    .sort((a, b) => a.atMs - b.atMs);
}

function invoiceStatusAt(meta, tMs) {
  const uploadedMs = Date.parse(String(meta?.invoiceUploadedAt || ""));
  if (Number.isFinite(uploadedMs) && uploadedMs <= tMs) return INVOICE_MADE;

  const history = sortedHistory(meta);
  let status = "";
  for (const entry of history) {
    if (entry.atMs > tMs) {
      if (!status && entry.from) status = entry.from;
      break;
    }
    if (entry.to) status = entry.to;
  }
  if (status) return status;

  const approvedMs = Date.parse(String(meta?.approvedAt || ""));
  if (Number.isFinite(approvedMs) && approvedMs <= tMs) return PENDING_INVOICE;

  const future = history.find((entry) => entry.atMs > tMs);
  if (future?.from) return future.from;
  return "";
}

function wasPendingForInvoiceCreation(order, meta, tMs) {
  if (!order || !meta) return false;
  const submittedMs = Date.parse(String(order.submitted_at || order.created_at || ""));
  if (!Number.isFinite(submittedMs) || submittedMs > tMs) return false;

  const uploadedMs = Date.parse(String(meta.invoiceUploadedAt || ""));
  if (Number.isFinite(uploadedMs) && uploadedMs <= tMs) return false;

  const status = invoiceStatusAt(meta, tMs);
  if (isPendingForInvoiceCreationStatus(status)) return true;
  if (normStatus(status) === "invoice not uploaded") return true;
  if (isBlockedInvoiceStatus(status)) return false;

  const approvedMs = Date.parse(String(meta.approvedAt || ""));
  if (Number.isFinite(approvedMs) && approvedMs <= tMs) return true;
  return false;
}

function pendingOrdersAt(orderMap, metaByOrder, tMs) {
  const pending = [];
  for (const [orderId, meta] of metaByOrder.entries()) {
    const order = orderMap.get(orderId);
    if (!wasPendingForInvoiceCreation(order, meta, tMs)) continue;
    pending.push({
      orderId,
      orderNumber: order?.order_number || orderId,
      customer: [order?.customer_code, order?.customer_name].filter(Boolean).join(" "),
    });
  }
  return pending;
}

function firstBusyMs(orderMap, metaByOrder, fromMs, toMs) {
  const sampleTimes = new Set([fromMs + 1, toMs]);
  for (const meta of metaByOrder.values()) {
    const approvedMs = Date.parse(String(meta.approvedAt || ""));
    if (Number.isFinite(approvedMs) && approvedMs > fromMs && approvedMs <= toMs) {
      sampleTimes.add(approvedMs);
    }
    for (const entry of sortedHistory(meta)) {
      if (entry.atMs > fromMs && entry.atMs <= toMs && isPendingForInvoiceCreationStatus(entry.to)) {
        sampleTimes.add(entry.atMs);
      }
    }
  }
  const times = [...sampleTimes].filter((ms) => ms > fromMs && ms <= toMs).sort((a, b) => a - b);
  for (const tMs of times) {
    const pending = pendingOrdersAt(orderMap, metaByOrder, tMs);
    if (pending.length) {
      return { busyFromMs: tMs === fromMs + 1 ? fromMs : tMs, pendingCount: pending.length, pending };
    }
  }
  return null;
}

async function loadAllMeta(admin) {
  const rows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .like("setting_key", "order_invoice_meta:%")
      .order("setting_key", { ascending: true })
      .range(offset, offset + META_PAGE - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < META_PAGE) break;
    offset += META_PAGE;
  }
  return rows;
}

async function loadOrdersByIds(admin, orderIds) {
  const map = new Map();
  for (const chunk of chunkList([...new Set(orderIds)], ORDER_CHUNK)) {
    const { data, error } = await admin
      .from("sales_orders")
      .select("id,order_number,customer_code,customer_name,salesman_code,salesman_name,status,created_at,submitted_at")
      .in("id", chunk);
    if (error) throw error;
    (data || []).forEach((order) => map.set(String(order.id), order));
  }
  return map;
}

function summarizeGapMs(gapMsList) {
  return {
    gapCount: gapMsList.length,
    avgGapMs: avg(gapMsList),
    medianGapMs: median(gapMsList),
    minGapMs: gapMsList.length ? Math.min(...gapMsList) : null,
    maxGapMs: gapMsList.length ? Math.max(...gapMsList) : null,
    avgGap: formatDuration(avg(gapMsList)),
    medianGap: formatDuration(median(gapMsList)),
    minGap: formatDuration(gapMsList.length ? Math.min(...gapMsList) : null),
    maxGap: formatDuration(gapMsList.length ? Math.max(...gapMsList) : null),
  };
}

async function main() {
  const supabaseUrl = String(process.env.BACKUP_SUPABASE_URL || "").replace(/\/$/, "");
  const serviceKey = String(process.env.BACKUP_SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing BACKUP_SUPABASE_URL or BACKUP_SUPABASE_SERVICE_ROLE_KEY");
  }

  const asOf = process.env.AS_OF ? new Date(process.env.AS_OF) : new Date();
  if (!Number.isFinite(asOf.getTime())) throw new Error("Invalid AS_OF");

  let since;
  let windowEnd = asOf;
  let ksaDate = "";
  if (MODE === "today") {
    ksaDate = String(process.env.KSA_DATE || "").trim() || getKsaDateString(asOf);
    const bounds = ksaDayBounds(ksaDate);
    since = new Date(bounds.startIso);
    const dayEnd = new Date(bounds.endIso);
    windowEnd = asOf.getTime() < dayEnd.getTime() ? asOf : dayEnd;
  } else {
    since = new Date(asOf.getTime() - DAYS * 24 * 60 * 60 * 1000);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: profiles, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,is_active")
    .order("salesman_name", { ascending: true });
  if (profileError) throw profileError;

  const targets = (profiles || []).filter((p) => matchesTargetName(p.salesman_name));
  if (!targets.length) {
    console.log(JSON.stringify({
      ok: false,
      error: "No profiles matched Jenil/Shreyans",
      sampleNames: (profiles || []).slice(0, 30).map((p) => p.salesman_name),
    }, null, 2));
    process.exit(1);
  }

  const targetById = new Map(targets.map((p) => [String(p.id), p]));
  const metaRows = await loadAllMeta(admin);
  const metaByOrder = new Map();
  const allUploadsByPerson = new Map();
  const windowUploads = [];

  for (const row of metaRows) {
    const meta = parseMeta(row.setting_value);
    if (!meta) continue;
    const orderId = String(meta.orderId || String(row.setting_key || "").replace(/^order_invoice_meta:/, "")).trim();
    if (!orderId) continue;
    metaByOrder.set(orderId, { ...meta, orderId });

    const uploadedAt = String(meta.invoiceUploadedAt || "").trim();
    const uploadedBy = String(meta.invoiceUploadedBy || "").trim();
    if (!uploadedAt || !uploadedBy || !targetById.has(uploadedBy)) continue;
    const uploadedMs = Date.parse(uploadedAt);
    if (!Number.isFinite(uploadedMs)) continue;

    const person = targetById.get(uploadedBy)?.salesman_name || uploadedBy;
    const upload = {
      orderId,
      uploadedAt,
      uploadedMs,
      uploadedBy,
      person,
      salesmanCode: targetById.get(uploadedBy)?.salesman_code || "",
    };

    if (!allUploadsByPerson.has(person)) allUploadsByPerson.set(person, []);
    allUploadsByPerson.get(person).push(upload);

    if (uploadedMs >= since.getTime() && uploadedMs <= windowEnd.getTime()) {
      windowUploads.push(upload);
    }
  }

  for (const list of allUploadsByPerson.values()) {
    list.sort((a, b) => a.uploadedMs - b.uploadedMs);
  }
  windowUploads.sort((a, b) => a.uploadedMs - b.uploadedMs);

  const orderIdsNeeded = new Set(windowUploads.map((u) => u.orderId));
  for (const [orderId, meta] of metaByOrder.entries()) {
    const uploadedMs = Date.parse(String(meta.invoiceUploadedAt || ""));
    const approvedMs = Date.parse(String(meta.approvedAt || ""));
    const history = sortedHistory(meta);
    const touchesWindow = (Number.isFinite(uploadedMs) && uploadedMs >= since.getTime() - 2 * 86400000)
      || (Number.isFinite(approvedMs) && approvedMs >= since.getTime() - 2 * 86400000)
      || history.some((entry) => entry.atMs >= since.getTime() - 2 * 86400000)
      || !Number.isFinite(uploadedMs);
    if (touchesWindow) orderIdsNeeded.add(orderId);
  }

  const orderMap = await loadOrdersByIds(admin, [...orderIdsNeeded]);

  for (const upload of windowUploads) {
    const order = orderMap.get(upload.orderId);
    upload.orderNumber = order?.order_number || "";
    upload.customerCode = order?.customer_code || "";
    upload.customerName = order?.customer_name || "";
  }

  const byPerson = new Map();
  for (const upload of windowUploads) {
    if (!byPerson.has(upload.person)) byPerson.set(upload.person, []);
    byPerson.get(upload.person).push(upload);
  }
  for (const target of targets) {
    if (!byPerson.has(target.salesman_name)) byPerson.set(target.salesman_name, []);
  }

  const nowPending = pendingOrdersAt(orderMap, metaByOrder, windowEnd.getTime());
  const people = [];

  for (const [person, list] of [...byPerson.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!matchesTargetName(person)) continue;
    const profile = targets.find((t) => t.salesman_name === person);
    const allForPerson = allUploadsByPerson.get(person) || [];
    const lastEver = allForPerson.length ? allForPerson[allForPerson.length - 1] : null;
    const lastInWindow = list.length ? list[list.length - 1] : null;

    const rawGaps = [];
    const busyGaps = [];
    const timeline = [];

    for (let i = 0; i < list.length; i += 1) {
      const curr = list[i];
      let rawGapMs = null;
      let busyGapMs = null;
      let pendingAtPrevious = null;
      let busyFromKsa = null;

      if (i > 0) {
        const prev = list[i - 1];
        rawGapMs = curr.uploadedMs - prev.uploadedMs;
        const busy = firstBusyMs(orderMap, metaByOrder, prev.uploadedMs, curr.uploadedMs);
        if (busy) {
          busyGapMs = curr.uploadedMs - busy.busyFromMs;
          pendingAtPrevious = busy.pendingCount;
          busyFromKsa = ksaStamp(new Date(busy.busyFromMs).toISOString());
          busyGaps.push({
            fromOrder: prev.orderNumber || prev.orderId,
            toOrder: curr.orderNumber || curr.orderId,
            fromAt: prev.uploadedAt,
            toAt: curr.uploadedAt,
            busyFromMs: busy.busyFromMs,
            gapMs: busyGapMs,
            pendingCount: busy.pendingCount,
          });
        }
        rawGaps.push({
          gapMs: rawGapMs,
          counted: Boolean(busy),
          busyGapMs,
        });
      }

      timeline.push({
        n: i + 1,
        atKsa: ksaStamp(curr.uploadedAt),
        order: curr.orderNumber || curr.orderId,
        customer: [curr.customerCode, curr.customerName].filter(Boolean).join(" "),
        rawGapFromPrevious: rawGapMs == null ? "-" : formatDuration(rawGapMs),
        busyGapFromPrevious: i === 0 ? "-" : (busyGapMs == null ? "excluded (no pending invoice)" : formatDuration(busyGapMs)),
        pendingWaiting: pendingAtPrevious,
        busyFromKsa,
      });
    }

    people.push({
      person,
      salesmanCode: list[0]?.salesmanCode || allForPerson[0]?.salesmanCode || profile?.salesman_code || "",
      uploadCount: list.length,
      lastUploadEverKsa: lastEver ? ksaStamp(lastEver.uploadedAt) : null,
      lastUploadEverOrder: lastEver ? (orderMap.get(lastEver.orderId)?.order_number || lastEver.orderId) : null,
      lastUploadEverIso: lastEver?.uploadedAt || null,
      lastUploadInWindowKsa: lastInWindow ? ksaStamp(lastInWindow.uploadedAt) : null,
      lastUploadInWindowOrder: lastInWindow ? (lastInWindow.orderNumber || lastInWindow.orderId) : null,
      raw: summarizeGapMs(rawGaps.map((g) => g.gapMs)),
      busyOnly: summarizeGapMs(busyGaps.map((g) => g.gapMs)),
      excludedGapCount: rawGaps.filter((g) => !g.counted).length,
      timeline,
      busyGaps: busyGaps.map((g) => ({
        from: g.fromOrder,
        to: g.toOrder,
        fromKsa: ksaStamp(g.fromAt),
        toKsa: ksaStamp(g.toAt),
        busyFromKsa: ksaStamp(new Date(g.busyFromMs).toISOString()),
        gap: formatDuration(g.gapMs),
        pendingCount: g.pendingCount,
      })),
    });
  }

  const result = {
    ok: true,
    mode: MODE,
    window: {
      mode: MODE,
      days: MODE === "days" ? DAYS : 1,
      ksaDate: ksaDate || null,
      sinceIso: since.toISOString(),
      asOfIso: windowEnd.toISOString(),
      sinceKsa: ksaStamp(since.toISOString()),
      asOfKsa: ksaStamp(windowEnd.toISOString()),
    },
    matchedProfiles: targets.map((p) => ({
      id: p.id,
      name: p.salesman_name,
      code: p.salesman_code,
      role: p.role,
      active: p.is_active,
    })),
    currentlyPendingInvoiceCreation: nowPending.length,
    currentlyPendingSample: nowPending.slice(0, 10),
    totalUploads: windowUploads.length,
    people,
  };

  console.log(JSON.stringify(result, null, 2));

  const lines = [];
  lines.push(`# Invoice upload gaps (${MODE === "today" ? `today KSA ${ksaDate}` : `last ${DAYS} days`})`);
  lines.push("");
  lines.push(`Window (KSA): ${result.window.sinceKsa} → ${result.window.asOfKsa}`);
  lines.push(`Currently pending for invoice creation: **${nowPending.length}**`);
  lines.push("");
  lines.push("Gaps counted only while at least one order was **Pending for invoice creation**.");
  lines.push("");
  for (const person of people) {
    lines.push(`## ${person.person} (${person.salesmanCode || "no code"})`);
    lines.push(`- Uploads in window: **${person.uploadCount}**`);
    lines.push(`- Last upload ever: **${person.lastUploadEverKsa || "none"}** (${person.lastUploadEverOrder || "-"})`);
    lines.push(`- Last upload in window: **${person.lastUploadInWindowKsa || "none"}**`);
    lines.push(`- Busy gaps counted: **${person.busyOnly.gapCount}** (excluded idle: ${person.excludedGapCount})`);
    lines.push(`- Busy avg / median: **${person.busyOnly.avgGap}** / **${person.busyOnly.medianGap}**`);
    lines.push(`- Busy min / max: **${person.busyOnly.minGap}** / **${person.busyOnly.maxGap}**`);
    lines.push("");
    if (!person.timeline.length) {
      lines.push("_No uploads in this window._");
      lines.push("");
      continue;
    }
    lines.push("| # | Uploaded (KSA) | Busy gap | Raw gap | Order | Customer |");
    lines.push("|---:|---|---|---|---|---|");
    for (const row of person.timeline) {
      lines.push(`| ${row.n} | ${row.atKsa} | ${row.busyGapFromPrevious} | ${row.rawGapFromPrevious} | ${row.order} | ${row.customer} |`);
    }
    lines.push("");
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs");
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  }
}

main().catch((error) => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
