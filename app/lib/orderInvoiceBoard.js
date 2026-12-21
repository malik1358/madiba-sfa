import {
  displayInvoiceStatus,
  hasUploadedInvoice,
  isPendingForApprovalStatus,
  isRejectedByManagementStatus,
  isSubmittedOrder,
  shouldAutoRejectLegacyUninvoicedOrder,
} from "./orderApproval.js";
import { resolveInvoiceUploadTimingWindow } from "./invoiceUploadTiming.js";
import { pricingRegionLabel } from "./regionalPricing.js";
import { formatSalesOrderNumber } from "./salesOrderNumber.js";
import { resolveInvoiceFileNumberFromMeta, WAREHOUSE_INVOICE_RESUME_CC } from "./warehouseInvoiceRecipients.js";

export const ORDER_INVOICE_BOARD_LATE_SECONDS = 4 * 60 * 60;

const KNOWN_REGIONS = new Set(["riyadh", "dammam", "jeddah"]);
const DIVISION_ORDER = ["Riyadh", "Dammam", "Jeddah", "Unassigned"];

const SHORT_STATUS = {
  "pending for approval": "Credit approval",
  "pending for credit approval": "Credit approval",
  "pending for invoice creation": "Waiting",
  "waiting for credit application": "Credit application",
  "quotation submitted waiting for the payment": "Quotation",
  "pending with salesman": "With salesman",
  "stock unavailable": "Stock",
  "waiting for stock transfer": "Stock transfer",
  "waiting for overdue collection": "Overdue collection",
  "-": "Waiting",
};

function text(value) {
  return String(value || "").trim();
}

function asMap(value) {
  if (value instanceof Map) return value;
  const map = new Map();
  if (value && typeof value === "object") {
    Object.entries(value).forEach(([key, entry]) => {
      map.set(String(key), entry);
    });
  }
  return map;
}

function readObject(value) {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  if (typeof value === "object" && !Array.isArray(value)) return value;
  return null;
}

export function orderPostedMs(order) {
  const submitted = Date.parse(text(order?.submitted_at));
  if (Number.isFinite(submitted)) return submitted;
  const created = Date.parse(text(order?.created_at));
  return Number.isFinite(created) ? created : null;
}

/** Order row created_at only. Creation time ignores posted and approval. */
export function orderCreatedMs(order) {
  const created = Date.parse(text(order?.created_at));
  return Number.isFinite(created) ? created : null;
}

function uploadedMs(meta) {
  const ms = Date.parse(text(meta?.invoiceUploadedAt));
  return Number.isFinite(ms) ? ms : null;
}

function wasInvoicedBy(meta, asOfMs) {
  if (!hasUploadedInvoice(meta)) return false;
  const ms = uploadedMs(meta);
  if (ms == null) return true;
  return ms <= asOfMs;
}

function wasRejectedBy(meta, asOfMs) {
  if (!isRejectedByManagementStatus(meta?.status)) return false;
  const ms = Date.parse(text(meta?.statusUpdatedAt || meta?.updatedAt));
  if (!Number.isFinite(ms)) return true;
  return ms <= asOfMs;
}

/** Still waiting for an invoice at asOf. Clock time, including nights. */
export function isOrderInvoiceBoardPending(order, meta, asOfMs) {
  if (!isSubmittedOrder(order)) return false;
  const posted = orderPostedMs(order);
  if (!Number.isFinite(posted) || posted > asOfMs) return false;
  if (shouldAutoRejectLegacyUninvoicedOrder(order, meta)) return false;
  if (wasInvoicedBy(meta, asOfMs)) return false;
  if (wasRejectedBy(meta, asOfMs)) return false;
  return true;
}

export function formatBoardDuration(secondsValue) {
  if (secondsValue == null) return "-";
  const seconds = Math.floor(Number(secondsValue));
  if (!Number.isFinite(seconds) || seconds < 0) return "-";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatBoardPosted(ms) {
  if (!Number.isFinite(ms)) return "-";
  const date = new Date(ms);
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    day: "numeric",
    month: "short",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${day} ${time}`;
}

export function formatBoardClock(ms) {
  if (!Number.isFinite(ms)) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function formatSar(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "-";
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatShare(percent) {
  if (!Number.isFinite(percent) || percent <= 0) return "0%";
  return `${percent.toFixed(1)}%`;
}

function orderValue(order) {
  const value = Number(order?.total_value);
  return Number.isFinite(value) ? value : 0;
}

function invoicedAmount(order, meta) {
  const amount = Number(meta?.invoiceAmountExclVat);
  if (Number.isFinite(amount) && amount > 0) return amount;
  return orderValue(order);
}

function itemCount(order) {
  const count = Number(order?.total_items);
  if (!Number.isFinite(count) || count < 0) return 0;
  return count;
}

function divisionOf(orderId, pricingByOrderId) {
  const payload = readObject(pricingByOrderId.get(String(orderId))) || {};
  const region = text(payload.pricingRegion).toLowerCase();
  if (!KNOWN_REGIONS.has(region)) return "Unassigned";
  return pricingRegionLabel(region);
}

function shortStatus(order, meta) {
  const label = displayInvoiceStatus(meta, { order, approvalRequired: null });
  const key = text(label).toLowerCase();
  if (key.startsWith("rejected by management")) return "Rejected";
  return SHORT_STATUS[key] || label || "Waiting";
}

function approvalWhy(meta) {
  const history = Array.isArray(meta?.statusHistory) ? meta.statusHistory : [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const note = text(history[index]?.note);
    if (note) return note;
  }
  const reason = text(meta?.rejectionReason);
  if (reason) return reason;
  return "Needs approval before the invoice can be made";
}

function profileEmail(profile) {
  return text(profile?.email).toLowerCase();
}

function profileLabel(profile) {
  return text(profile?.salesman_name) || text(profile?.salesman_code) || text(profile?.email) || "Unknown";
}

function nameFromEmail(email) {
  const local = text(email).split("@")[0];
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (!parts.length) return email;
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
}

function deskEmails() {
  return [...WAREHOUSE_INVOICE_RESUME_CC].sort((left, right) => {
    const rank = (email) => {
      const value = text(email).toLowerCase();
      if (value.includes("shreyansh")) return 0;
      if (value.includes("jenil")) return 1;
      return 2;
    };
    return rank(left) - rank(right) || text(left).localeCompare(text(right));
  });
}

function profileMatchesDesk(profile, email) {
  if (profileEmail(profile) === email) return true;
  const token = text(email).split("@")[0].split(/[._-]+/).find((part) => part.length >= 5);
  if (!token) return false;
  const blob = `${profile?.salesman_name || ""} ${profile?.email || ""}`.toLowerCase();
  return blob.includes(token);
}

function findDeskProfile(profiles, email) {
  const matches = (profiles || []).filter((profile) => profileMatchesDesk(profile, email));
  return matches.find((profile) => profileEmail(profile) === email) || matches[0] || null;
}

function customerLabel(order) {
  const name = text(order?.customer_name);
  const code = text(order?.customer_code).toUpperCase();
  if (name && code) return `${name} (${code})`;
  return name || code || "-";
}

function workStartMs(order, meta) {
  const approved = Date.parse(text(meta?.approvedAt));
  if (Number.isFinite(approved)) return approved;
  return orderPostedMs(order);
}

function durationSeconds(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function buildInvoicers(invoicedRows, profiles) {
  const profilesById = new Map();
  (profiles || []).forEach((profile) => {
    const id = text(profile?.id);
    if (id && !profilesById.has(id)) profilesById.set(id, profile);
  });

  const people = [];
  const seen = new Set();

  function addPerson(person) {
    if (!person?.userId || seen.has(person.userId)) return;
    seen.add(person.userId);
    people.push(person);
  }

  deskEmails().forEach((email) => {
    const profile = findDeskProfile(profiles, email);
    if (profile?.is_active === false) return;
    const userId = text(profile?.id);
    if (userId) {
      addPerson({
        userId,
        name: profileLabel(profile),
        email,
      });
      return;
    }
    addPerson({
      userId: `desk:${email}`,
      name: nameFromEmail(email),
      email,
    });
  });

  invoicedRows.forEach((row) => {
    const userId = text(row.uploadedBy);
    if (!userId || seen.has(userId)) return;
    const profile = profilesById.get(userId);
    addPerson({
      userId,
      name: profile ? profileLabel(profile) : (row.by || "Unknown"),
      email: profileEmail(profile),
    });
  });

  return people.map((person) => {
    const rows = invoicedRows.filter((row) => text(row.uploadedBy) === person.userId);
    const workSeconds = rows.map((row) => row.workSeconds).filter((value) => Number.isFinite(value));
    const postedSeconds = rows.map((row) => row.postedSeconds).filter((value) => Number.isFinite(value));
    const createdSeconds = rows.map((row) => row.createdSeconds).filter((value) => Number.isFinite(value));
    const salesValue = rows.reduce((sum, row) => sum + row.amount, 0);
    const items = rows.reduce((sum, row) => sum + row.items, 0);
    const avgCreatedSeconds = average(createdSeconds);
    return {
      ...person,
      invoiceCount: rows.length,
      salesValue,
      itemCount: items,
      itemsPerInvoice: rows.length ? items / rows.length : null,
      avgWorkSeconds: average(workSeconds),
      avgPostedSeconds: average(postedSeconds),
      avgCreatedSeconds,
      avgCreatedLabel: formatBoardDuration(avgCreatedSeconds),
      fastestWorkSeconds: workSeconds.length ? Math.min(...workSeconds) : null,
      within4h: rows.filter((row) => Number.isFinite(row.workSeconds) && row.workSeconds <= ORDER_INVOICE_BOARD_LATE_SECONDS).length,
    };
  });
}

function leaderFor(people, rawOf, lowerIsBetter) {
  const scored = people
    .map((person) => ({ person, raw: rawOf(person) }))
    .filter((entry) => Number.isFinite(entry.raw));
  if (!scored.length) return { ids: new Set(), label: "-" };
  if (!lowerIsBetter && scored.every((entry) => entry.raw === 0)) {
    return { ids: new Set(), label: "-" };
  }
  const best = lowerIsBetter
    ? Math.min(...scored.map((entry) => entry.raw))
    : Math.max(...scored.map((entry) => entry.raw));
  const winners = scored.filter((entry) => entry.raw === best);
  if (winners.length !== 1) return { ids: new Set(), label: "-" };
  return { ids: new Set([winners[0].person.userId]), label: winners[0].person.name };
}

function measureCell(person, textValue, leader) {
  return {
    text: textValue,
    leads: leader.ids.has(person.userId),
  };
}

function buildMeasures(people) {
  const definitions = [
    {
      key: "invoices",
      lowerIsBetter: false,
      raw: (person) => person.invoiceCount,
      text: (person) => String(person.invoiceCount),
    },
    {
      key: "sales",
      lowerIsBetter: false,
      raw: (person) => person.salesValue,
      text: (person) => formatSar(person.salesValue),
    },
    {
      key: "items",
      lowerIsBetter: false,
      raw: (person) => (person.invoiceCount ? person.itemCount : null),
      text: (person) => (person.invoiceCount ? String(person.itemCount) : "-"),
    },
    {
      key: "itemsPerInvoice",
      lowerIsBetter: false,
      raw: (person) => person.itemsPerInvoice,
      text: (person) => (person.itemsPerInvoice == null ? "-" : formatSar(person.itemsPerInvoice)),
    },
    {
      key: "avgWork",
      lowerIsBetter: true,
      raw: (person) => person.avgWorkSeconds,
      text: (person) => formatBoardDuration(person.avgWorkSeconds),
    },
    {
      key: "avgPosted",
      lowerIsBetter: true,
      raw: (person) => person.avgPostedSeconds,
      text: (person) => formatBoardDuration(person.avgPostedSeconds),
    },
    {
      key: "avgCreated",
      lowerIsBetter: true,
      raw: (person) => person.avgCreatedSeconds,
      text: (person) => formatBoardDuration(person.avgCreatedSeconds),
    },
    {
      key: "fastest",
      lowerIsBetter: true,
      raw: (person) => person.fastestWorkSeconds,
      text: (person) => formatBoardDuration(person.fastestWorkSeconds),
    },
    {
      key: "within4h",
      lowerIsBetter: false,
      raw: (person) => (person.invoiceCount ? person.within4h : null),
      text: (person) => (person.invoiceCount ? String(person.within4h) : "-"),
    },
  ];

  return definitions.map((definition) => {
    const leader = leaderFor(people, definition.raw, definition.lowerIsBetter);
    const cells = {};
    people.forEach((person) => {
      cells[person.userId] = measureCell(person, definition.text(person), leader);
    });
    return {
      key: definition.key,
      lowerIsBetter: definition.lowerIsBetter,
      leaderLabel: leader.label,
      cells,
    };
  });
}

function emptyDivision(division) {
  return {
    division,
    ordersToday: 0,
    invoices: 0,
    sales: 0,
    pending: 0,
    pendingValue: 0,
  };
}

/**
 * Daily order-to-invoice board for one KSA day.
 * Pending is whoever was still uninvoiced at asOf (live backlog when the day is today).
 * Invoicer time starts at approval when the order has approvedAt, otherwise at posted.
 */
export function buildOrderInvoiceBoard({
  orders = [],
  metaByOrderId = new Map(),
  pricingByOrderId = new Map(),
  profiles = [],
  window = null,
  now = new Date(),
} = {}) {
  const resolvedWindow = window || resolveInvoiceUploadTimingWindow({ now });
  const sinceMs = Number(resolvedWindow.sinceMs) || 0;
  const asOfMs = Number(resolvedWindow.asOfMs) || now.getTime();
  const metaMap = asMap(metaByOrderId);
  const pricingMap = asMap(pricingByOrderId);
  const profilesById = new Map((profiles || []).map((profile) => [text(profile?.id), profile]));

  const divisions = new Map();
  const invoiced = [];
  const pending = [];
  const approvals = [];

  function divisionBucket(division) {
    if (!divisions.has(division)) divisions.set(division, emptyDivision(division));
    return divisions.get(division);
  }

  (orders || []).forEach((order) => {
    const orderId = text(order?.id);
    if (!orderId) return;
    const meta = readObject(metaMap.get(orderId));
    const posted = orderPostedMs(order);
    const division = divisionOf(orderId, pricingMap);
    const receivedToday = isSubmittedOrder(order)
      && Number.isFinite(posted)
      && posted >= sinceMs
      && posted <= asOfMs;
    const uploadMs = uploadedMs(meta);
    const invoicedToday = hasUploadedInvoice(meta)
      && Number.isFinite(uploadMs)
      && uploadMs >= sinceMs
      && uploadMs <= asOfMs;
    const stillPending = isOrderInvoiceBoardPending(order, meta, asOfMs);

    if (receivedToday) divisionBucket(division).ordersToday += 1;

    if (invoicedToday) {
      const bucket = divisionBucket(division);
      const amount = invoicedAmount(order, meta);
      const items = itemCount(order);
      const uploaderId = text(meta?.invoiceUploadedBy);
      const profile = profilesById.get(uploaderId);
      bucket.invoices += 1;
      bucket.sales += amount;
      const workSeconds = durationSeconds(workStartMs(order, meta), uploadMs);
      invoiced.push({
        orderId,
        uploadedBy: uploaderId,
        uploadedMs: uploadMs,
        timeLabel: formatBoardClock(uploadMs),
        invoiceFileNumber: resolveInvoiceFileNumberFromMeta(meta) || "-",
        orderNumber: formatSalesOrderNumber(order) || orderId,
        division,
        customerName: text(order?.customer_name),
        customerCode: text(order?.customer_code).toUpperCase(),
        customerLabel: customerLabel(order),
        by: profile ? profileLabel(profile) : (uploaderId || "-"),
        items,
        amount,
        workSeconds,
        postedSeconds: durationSeconds(posted, uploadMs),
        createdSeconds: durationSeconds(orderCreatedMs(order), uploadMs),
        createdLabel: formatBoardDuration(durationSeconds(orderCreatedMs(order), uploadMs)),
        salesmanName: text(order?.salesman_name || order?.salesman_code) || "-",
      });
    }

    if (!stillPending) return;

    const waitingSeconds = Number.isFinite(posted) ? Math.max(0, Math.round((asOfMs - posted) / 1000)) : null;
    const over4h = Number.isFinite(waitingSeconds) && waitingSeconds > ORDER_INVOICE_BOARD_LATE_SECONDS;
    const value = orderValue(order);
    const bucket = divisionBucket(division);
    bucket.pending += 1;
    bucket.pendingValue += value;
    const salesmanName = text(order?.salesman_name || order?.salesman_code) || "-";
    const row = {
      orderId,
      orderNumber: formatSalesOrderNumber(order) || orderId,
      division,
      salesmanName,
      divisionSalesman: `${division} · ${salesmanName}`,
      customerName: text(order?.customer_name),
      customerCode: text(order?.customer_code).toUpperCase(),
      customerLabel: customerLabel(order),
      postedMs: posted,
      postedLabel: formatBoardPosted(posted),
      waitingSeconds,
      waitingLabel: formatBoardDuration(waitingSeconds),
      value,
      status: shortStatus(order, meta),
      over4h,
      fromEarlierDay: Number.isFinite(posted) && posted < sinceMs,
    };
    pending.push(row);

    const statusLabel = displayInvoiceStatus(meta, { order, approvalRequired: null });
    if (isPendingForApprovalStatus(statusLabel)) {
      approvals.push({
        orderId,
        orderNumber: row.orderNumber,
        division,
        salesmanName,
        customerName: row.customerName,
        customerCode: row.customerCode,
        customerLabel: row.customerLabel,
        why: approvalWhy(meta),
        postedMs: posted,
      });
    }
  });

  invoiced.sort((left, right) => left.uploadedMs - right.uploadedMs || left.orderNumber.localeCompare(right.orderNumber));
  pending.sort((left, right) => (left.postedMs || 0) - (right.postedMs || 0) || left.orderNumber.localeCompare(right.orderNumber));
  approvals.sort((left, right) => (left.postedMs || 0) - (right.postedMs || 0) || left.orderNumber.localeCompare(right.orderNumber));

  const invoicers = buildInvoicers(invoiced, profiles);
  const salesTotal = invoiced.reduce((sum, row) => sum + row.amount, 0);
  const divisionRows = [...divisions.values()]
    .filter((row) => row.ordersToday || row.invoices || row.pending)
    .map((row) => {
      const sharePercent = salesTotal > 0 ? (row.sales / salesTotal) * 100 : 0;
      return {
        ...row,
        sharePercent,
        shareLabel: formatShare(sharePercent),
      };
    })
    .sort((left, right) => {
      const leftRank = DIVISION_ORDER.indexOf(left.division);
      const rightRank = DIVISION_ORDER.indexOf(right.division);
      const leftOrder = leftRank === -1 ? DIVISION_ORDER.length : leftRank;
      const rightOrder = rightRank === -1 ? DIVISION_ORDER.length : rightRank;
      if (leftOrder !== rightOrder) return leftOrder - rightOrder;
      return left.division.localeCompare(right.division);
    });

  const pendingValue = pending.reduce((sum, row) => sum + row.value, 0);
  const late = pending.filter((row) => row.over4h);
  const avgCreatedSeconds = average(invoiced.map((row) => row.createdSeconds).filter((value) => Number.isFinite(value)));

  return {
    window: {
      ksaDate: resolvedWindow.ksaDate,
      startIso: resolvedWindow.startIso,
      endIso: resolvedWindow.endIso,
      sinceMs,
      asOfMs,
      asOfIso: new Date(asOfMs).toISOString(),
    },
    summary: {
      invoicedCount: invoiced.length,
      invoicedValue: salesTotal,
      pendingCount: pending.length,
      pendingValue,
      lateCount: late.length,
      lateFromEarlierDays: late.filter((row) => row.fromEarlierDay).length,
      approvalCount: approvals.length,
      ordersTodayCount: divisionRows.reduce((sum, row) => sum + row.ordersToday, 0),
      avgCreatedSeconds,
      avgCreatedLabel: formatBoardDuration(avgCreatedSeconds),
    },
    divisions: divisionRows,
    invoicers,
    measures: buildMeasures(invoicers),
    invoiced,
    pending,
    approvals,
  };
}

export function collectOrderInvoiceBoardRefs({
  orders = [],
  metaByOrderId = new Map(),
  window = null,
  now = new Date(),
} = {}) {
  const resolvedWindow = window || resolveInvoiceUploadTimingWindow({ now });
  const sinceMs = Number(resolvedWindow.sinceMs) || 0;
  const asOfMs = Number(resolvedWindow.asOfMs) || now.getTime();
  const metaMap = asMap(metaByOrderId);
  const orderIds = [];
  const uploaderIds = [];

  (orders || []).forEach((order) => {
    const orderId = text(order?.id);
    if (!orderId) return;
    const meta = readObject(metaMap.get(orderId));
    const posted = orderPostedMs(order);
    const uploadMs = uploadedMs(meta);
    const receivedToday = isSubmittedOrder(order)
      && Number.isFinite(posted)
      && posted >= sinceMs
      && posted <= asOfMs;
    const invoicedToday = hasUploadedInvoice(meta)
      && Number.isFinite(uploadMs)
      && uploadMs >= sinceMs
      && uploadMs <= asOfMs;
    const stillPending = isOrderInvoiceBoardPending(order, meta, asOfMs);
    if (!receivedToday && !invoicedToday && !stillPending) return;
    orderIds.push(orderId);
    if (invoicedToday) {
      const uploaderId = text(meta?.invoiceUploadedBy);
      if (uploaderId) uploaderIds.push(uploaderId);
    }
  });

  return {
    orderIds: [...new Set(orderIds)],
    uploaderIds: [...new Set(uploaderIds)],
  };
}
