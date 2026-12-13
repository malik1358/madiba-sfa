import {
  extractLeadingCustomerCodeAndName,
  isSameOutstandingCustomer,
  normalizeName,
  toNumber,
} from "./outstanding.js";
import {
  addKsaCalendarDays,
  getKsaDateString,
  isKsaOrderDay,
} from "./workdayActivity.js";

/** Allow small bank/cash rounding differences (e.g. 4896.00 vs 4895.90). */
export const RECEIPT_AMOUNT_TOLERANCE = 1;
export const DEFAULT_DATE_WINDOW_DAYS = 5;
/** Drop near-identical double-saves by the same collector on the same day. */
export const DUPLICATE_VISIT_MINUTES = 5;
/** Order PDF: app receipts in this many KSA order days that are still missing from Tally. */
export const ORDER_PDF_PENDING_TALLY_WORKING_DAYS = 2;
const RECEIPT_MATCH_CUSTOMER_RANK_WEIGHT = 100000;
const RECEIPT_MATCH_DAY_GAP_WEIGHT = 1000;
const RECEIPT_MATCH_AMOUNT_GAP_WEIGHT = 10;
const RECEIPT_MATCH_MISSING_VOUCHER_PENALTY = 1;
const RECEIPT_MATCH_INDEX_TIEBREAKER_WEIGHT = 0.0001;

function parseIsoDate(value) {
  const text = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split("-").map(Number);
  return { year, month, day, iso: text };
}

function daysBetween(leftIso, rightIso) {
  const left = parseIsoDate(leftIso);
  const right = parseIsoDate(rightIso);
  if (!left || !right) return Number.POSITIVE_INFINITY;
  const leftUtc = Date.UTC(left.year, left.month - 1, left.day);
  const rightUtc = Date.UTC(right.year, right.month - 1, right.day);
  return Math.abs(Math.round((leftUtc - rightUtc) / 86400000));
}

function amountsMatch(left, right, tolerance = RECEIPT_AMOUNT_TOLERANCE) {
  return Math.abs(toNumber(left) - toNumber(right)) <= tolerance;
}

function comparableReceiptCustomerName(customerCode, customerName) {
  const rawName = String(customerName || "").trim();
  const rawCode = String(customerCode || "").trim();
  // Prefer the party name only — do not append the account code, or different
  // codes for the same trading name (1106 vs 1108) would never match.
  const fromName = extractLeadingCustomerCodeAndName(rawName);
  let name = fromName.customer_name || rawName;
  if (!name && rawCode) {
    name = extractLeadingCustomerCodeAndName(rawCode).customer_name || "";
  }
  if (rawCode) {
    const escaped = rawCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    name = name
      .replace(new RegExp(`^${escaped}[\\s_-]+`, "i"), "")
      .replace(new RegExp(`[\\s_-]+${escaped}$`, "i"), "")
      .trim();
  }
  return normalizeName(name)
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Receipt reconcile match: prefer account-code identity, but also accept the same
 * trading name when Tally and the app use different customer codes (e.g. 1106 vs 1108).
 */
export function isSameReceiptCustomer(receiptCode, receiptName, visitCode, visitName) {
  if (isSameOutstandingCustomer(receiptCode, receiptName, visitCode, visitName)) {
    return true;
  }
  const left = comparableReceiptCustomerName(receiptCode, receiptName);
  const right = comparableReceiptCustomerName(visitCode, visitName);
  return Boolean(left && right && left.length >= 8 && left === right);
}

function receiptCustomerMatchRank(receipt, visit) {
  if (isSameOutstandingCustomer(
    receipt.customer_code,
    receipt.customer_name || receipt.particulars,
    visit.customer_code,
    visit.customer_name,
  )) {
    return 0;
  }
  if (isSameReceiptCustomer(
    receipt.customer_code,
    receipt.customer_name || receipt.particulars,
    visit.customer_code,
    visit.customer_name,
  )) {
    return 1;
  }
  return null;
}

function normalizeAppVisit(visit) {
  const row = visit && typeof visit === "object" ? visit : {};
  const savedAt = row.saved_at || row.savedAt || "";
  const visitDate = row.visit_date || row.visitDate || (savedAt ? getKsaDateString(new Date(savedAt)) : "");
  return {
    id: row.id || "",
    customer_code: String(row.customer_code || row.customerCode || "").trim(),
    customer_name: String(row.customer_name || row.customerName || "").trim(),
    amount_received: toNumber(row.amount_received ?? row.amountReceived),
    receipt_mode: String(row.receipt_mode || row.receiptMode || "").trim(),
    payment_status: String(row.payment_status || row.paymentStatus || "").trim(),
    visit_outcome: String(row.visit_outcome || row.visitOutcome || "").trim(),
    saved_at: savedAt,
    visit_date: visitDate,
    salesman_code: String(row.salesman_code || row.salesmanCode || "").trim(),
    created_by: row.created_by || row.createdBy || "",
    collector_name: String(row.collector_name || row.collectorName || "").trim(),
  };
}

function normalizeTallyReceipt(receipt) {
  const row = receipt && typeof receipt === "object" ? receipt : {};
  return {
    receipt_date: String(row.receipt_date || row.receiptDate || "").trim().slice(0, 10),
    customer_code: String(row.customer_code || row.customerCode || "").trim(),
    customer_name: String(row.customer_name || row.customerName || row.particulars || "").trim(),
    particulars: String(row.particulars || "").trim(),
    vch_type: String(row.vch_type || row.vchType || "").trim(),
    vch_no: String(row.vch_no || row.vchNo || "").trim(),
    amount: toNumber(row.amount),
    matched: Boolean(row.matched),
  };
}

function visitTimestampMs(visit) {
  const ts = Date.parse(String(visit?.saved_at || ""));
  return Number.isFinite(ts) ? ts : null;
}

function isNearDuplicateAppVisit(left, right, {
  amountTolerance = RECEIPT_AMOUNT_TOLERANCE,
  withinMinutes = DUPLICATE_VISIT_MINUTES,
} = {}) {
  if (!left || !right) return false;
  if (String(left.customer_code || "").trim().toUpperCase()
    !== String(right.customer_code || "").trim().toUpperCase()) {
    return false;
  }
  if (String(left.created_by || "") !== String(right.created_by || "")) return false;
  if (!amountsMatch(left.amount_received, right.amount_received, amountTolerance)) return false;
  if (String(left.visit_date || "") !== String(right.visit_date || "")) return false;

  const leftTs = visitTimestampMs(left);
  const rightTs = visitTimestampMs(right);
  if (leftTs === null || rightTs === null) return true;
  return Math.abs(leftTs - rightTs) <= Math.max(0, Number(withinMinutes) || 0) * 60 * 1000;
}

/**
 * Keep the earliest visit when the same collector records the same customer + amount
 * on the same day within a short time window (typical double-save).
 */
export function dedupeAppReceiptVisits(appVisits = [], {
  amountTolerance = RECEIPT_AMOUNT_TOLERANCE,
  withinMinutes = DUPLICATE_VISIT_MINUTES,
} = {}) {
  const sorted = (Array.isArray(appVisits) ? appVisits : [])
    .map(normalizeAppVisit)
    .sort((left, right) => {
      if (left.visit_date !== right.visit_date) return left.visit_date.localeCompare(right.visit_date);
      const leftTs = visitTimestampMs(left);
      const rightTs = visitTimestampMs(right);
      if (leftTs !== null && rightTs !== null && leftTs !== rightTs) return leftTs - rightTs;
      return String(left.id || "").localeCompare(String(right.id || ""));
    });

  const kept = [];
  const duplicatesDropped = [];

  sorted.forEach((visit) => {
    const original = kept.find((candidate) => isNearDuplicateAppVisit(candidate, visit, {
      amountTolerance,
      withinMinutes,
    }));
    if (original) {
      duplicatesDropped.push({
        id: visit.id,
        duplicateOf: original.id,
        visit_date: visit.visit_date,
        customer_code: visit.customer_code,
        amount_received: visit.amount_received,
        created_by: visit.created_by,
        saved_at: visit.saved_at,
      });
      return;
    }
    kept.push(visit);
  });

  return { visits: kept, duplicatesDropped };
}

/**
 * Soft-join app FUNDS_RECEIVED visits to Tally receipt register rows.
 * Matching: same customer + amount within tolerance + date within windowDays.
 * Exact-date matches run first so nearby visits do not steal same-day vouchers.
 * Each Tally row is consumed at most once.
 * Near-duplicate app visits (same collector/customer/amount/day within a few minutes)
 * are collapsed before matching so double-saves are not listed as missing.
 */
export function reconcileAppReceiptsToTally({
  appVisits = [],
  tallyReceipts = [],
  windowDays = DEFAULT_DATE_WINDOW_DAYS,
  amountTolerance = RECEIPT_AMOUNT_TOLERANCE,
  duplicateWithinMinutes = DUPLICATE_VISIT_MINUTES,
} = {}) {
  const { visits: dedupedVisits, duplicatesDropped } = dedupeAppReceiptVisits(
    (Array.isArray(appVisits) ? appVisits : []).map(normalizeAppVisit).filter((visit) => (
      visit.amount_received > 0
      && (visit.visit_outcome === "FUNDS_RECEIVED" || !visit.visit_outcome)
      && visit.visit_date
    )),
    { amountTolerance, withinMinutes: duplicateWithinMinutes },
  );

  const visits = dedupedVisits.sort((left, right) => {
    if (left.visit_date !== right.visit_date) return left.visit_date.localeCompare(right.visit_date);
    return String(left.saved_at || "").localeCompare(String(right.saved_at || ""));
  });

  const tallyPool = (Array.isArray(tallyReceipts) ? tallyReceipts : [])
    .map(normalizeTallyReceipt)
    .filter((row) => row.amount > 0 && row.receipt_date)
    .map((row, index) => ({ ...row, _index: index, _used: false }));

  const matchedByVisitId = new Map();

  function findBestReceipt(visit, maxDayGap) {
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;

    tallyPool.forEach((receipt) => {
      if (receipt._used) return;
      if (!amountsMatch(visit.amount_received, receipt.amount, amountTolerance)) return;
      const customerRank = receiptCustomerMatchRank(receipt, visit);
      if (customerRank === null) return;

      const dayGap = daysBetween(visit.visit_date, receipt.receipt_date);
      if (dayGap > maxDayGap) return;

      const amountGap = Math.abs(visit.amount_received - receipt.amount);
      // Prefer exact customer codes, closer dates, then closer amounts.
      const score = (customerRank * RECEIPT_MATCH_CUSTOMER_RANK_WEIGHT)
        + (dayGap * RECEIPT_MATCH_DAY_GAP_WEIGHT)
        + (amountGap * RECEIPT_MATCH_AMOUNT_GAP_WEIGHT)
        + (receipt.vch_no ? 0 : RECEIPT_MATCH_MISSING_VOUCHER_PENALTY)
        + (receipt._index * RECEIPT_MATCH_INDEX_TIEBREAKER_WEIGHT);
      if (score < bestScore) {
        bestScore = score;
        best = receipt;
      }
    });

    return best;
  }

  function tryMatchVisit(visit, maxDayGap) {
    if (matchedByVisitId.has(visit.id)) return;
    const best = findBestReceipt(visit, maxDayGap);
    if (!best) return;
    best._used = true;
    matchedByVisitId.set(visit.id, {
      visit,
      tally: {
        receipt_date: best.receipt_date,
        customer_code: best.customer_code,
        customer_name: best.customer_name,
        particulars: best.particulars,
        vch_type: best.vch_type,
        vch_no: best.vch_no,
        amount: best.amount,
        matched: best.matched,
      },
      dayGap: daysBetween(visit.visit_date, best.receipt_date),
    });
  }

  // Pass 1: exact date only.
  visits.forEach((visit) => tryMatchVisit(visit, 0));
  // Pass 2: nearby dates within window.
  if (windowDays > 0) {
    visits.forEach((visit) => tryMatchVisit(visit, windowDays));
  }

  const matched = [];
  const missingInTally = [];
  visits.forEach((visit) => {
    const row = matchedByVisitId.get(visit.id);
    if (row) matched.push(row);
    else missingInTally.push(visit);
  });

  const appTotal = visits.reduce((sum, visit) => sum + visit.amount_received, 0);
  const missingTotal = missingInTally.reduce((sum, visit) => sum + visit.amount_received, 0);
  const matchedTotal = matched.reduce((sum, row) => sum + row.visit.amount_received, 0);

  return {
    appCount: visits.length,
    matchedCount: matched.length,
    missingCount: missingInTally.length,
    duplicateCount: duplicatesDropped.length,
    appTotal,
    matchedTotal,
    missingTotal,
    windowDays,
    amountTolerance,
    duplicateWithinMinutes,
    missingInTally,
    matched,
    duplicatesDropped,
  };
}

export function shiftIsoDate(isoDate, days) {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) return "";
  const utc = Date.UTC(parsed.year, parsed.month - 1, parsed.day + Number(days || 0));
  const date = new Date(utc);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Earliest KSA calendar date that still falls inside the last `workingDays`
 * order days (Friday excluded; Saturday counts), walking back from today.
 */
export function recentKsaOrderDayWindowStart(
  todayKey = getKsaDateString(),
  workingDays = ORDER_PDF_PENDING_TALLY_WORKING_DAYS,
) {
  const today = String(todayKey || "").trim() || getKsaDateString();
  const limit = Math.max(1, Number(workingDays) || ORDER_PDF_PENDING_TALLY_WORKING_DAYS);
  let countedDays = 0;
  let dateKey = today;
  // Cap calendar walk so a bad calendar never loops forever.
  for (let guard = 0; guard < 60; guard += 1) {
    if (isKsaOrderDay(dateKey)) {
      countedDays += 1;
      if (countedDays >= limit) return dateKey;
    }
    dateKey = addKsaCalendarDays(dateKey, -1);
  }
  return dateKey;
}

export function isIsoDateWithinRecentKsaOrderDays(dateKey, {
  todayKey = getKsaDateString(),
  workingDays = ORDER_PDF_PENDING_TALLY_WORKING_DAYS,
} = {}) {
  const visitKey = String(dateKey || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visitKey) || !isKsaOrderDay(visitKey)) return false;
  const startKey = recentKsaOrderDayWindowStart(todayKey, workingDays);
  const today = String(todayKey || "").trim() || getKsaDateString();
  return visitKey >= startKey && visitKey <= today;
}

/**
 * Keep only unmatched app receipts whose visit date falls in the last N
 * KSA order days (default 2). Reuses the same soft-match as the report.
 */
export function selectRecentReceiptsMissingFromTally({
  appVisits = [],
  tallyReceipts = [],
  workingDays = ORDER_PDF_PENDING_TALLY_WORKING_DAYS,
  todayKey = getKsaDateString(),
  windowDays = DEFAULT_DATE_WINDOW_DAYS,
  amountTolerance = RECEIPT_AMOUNT_TOLERANCE,
  duplicateWithinMinutes = DUPLICATE_VISIT_MINUTES,
} = {}) {
  const reconciliation = reconcileAppReceiptsToTally({
    appVisits,
    tallyReceipts,
    windowDays,
    amountTolerance,
    duplicateWithinMinutes,
  });
  const missing = reconciliation.missingInTally.filter((visit) => (
    isIsoDateWithinRecentKsaOrderDays(visit.visit_date, { todayKey, workingDays })
  ));
  return {
    ...reconciliation,
    workingDays,
    todayKey: String(todayKey || "").trim() || getKsaDateString(),
    windowStart: recentKsaOrderDayWindowStart(todayKey, workingDays),
    missingInTally: missing,
    missingCount: missing.length,
    missingTotal: missing.reduce((sum, visit) => sum + toNumber(visit.amount_received), 0),
  };
}

function isFundsReceivedVisit(visit) {
  const amount = toNumber(visit?.amount_received);
  const outcome = String(visit?.visit_outcome || "").trim();
  return amount > 0 && (outcome === "FUNDS_RECEIVED" || !outcome);
}

function flattenReceiptRowsByCustomer(receiptsByCustomer) {
  const rows = [];
  if (!(receiptsByCustomer instanceof Map)) return rows;
  for (const list of receiptsByCustomer.values()) {
    if (Array.isArray(list)) rows.push(...list);
  }
  return rows;
}

/**
 * Soft-match Funds Received visits to the Tally receipt register and return
 * visitId → "posted" | "pending". Near-duplicate app saves inherit the kept
 * visit's status so Last 3 Visits can badge every visible row.
 */
export function buildCollectionVisitTallyPostingStatusMap({
  appVisits = [],
  tallyReceipts = [],
  windowDays = DEFAULT_DATE_WINDOW_DAYS,
  amountTolerance = RECEIPT_AMOUNT_TOLERANCE,
  duplicateWithinMinutes = DUPLICATE_VISIT_MINUTES,
} = {}) {
  const statusById = new Map();
  const fundsVisits = (Array.isArray(appVisits) ? appVisits : []).filter(isFundsReceivedVisit);
  if (fundsVisits.length === 0) return statusById;

  const reconciliation = reconcileAppReceiptsToTally({
    appVisits: fundsVisits,
    tallyReceipts,
    windowDays,
    amountTolerance,
    duplicateWithinMinutes,
  });

  reconciliation.matched.forEach((row) => {
    const id = String(row?.visit?.id || "").trim();
    if (id) statusById.set(id, "posted");
  });
  reconciliation.missingInTally.forEach((visit) => {
    const id = String(visit?.id || "").trim();
    if (id) statusById.set(id, "pending");
  });
  reconciliation.duplicatesDropped.forEach((dup) => {
    const id = String(dup?.id || "").trim();
    const parentId = String(dup?.duplicateOf || "").trim();
    if (!id || !parentId) return;
    const parentStatus = statusById.get(parentId);
    if (parentStatus) statusById.set(id, parentStatus);
  });

  return statusById;
}

function annotateVisitWithTallyPostingStatus(visit, statusById) {
  if (!visit || typeof visit !== "object") return visit;
  if (!isFundsReceivedVisit(visit)) {
    return { ...visit, tally_posting_status: null };
  }
  if (visit.pending_sync) {
    return { ...visit, tally_posting_status: "pending" };
  }
  const id = String(visit.id || "").trim();
  const status = id ? (statusById.get(id) || "pending") : "pending";
  return { ...visit, tally_posting_status: status };
}

/**
 * Stamp each queue record's latest_collection / collection_history with
 * tally_posting_status for Funds Received visits (posted when soft-matched to
 * receipt_register_dataset_v1, otherwise pending).
 */
export function attachTallyPostingStatusToCollectionRecords(records, receiptsByCustomer = new Map()) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return list;

  const appVisits = [];
  list.forEach((record) => {
    const history = Array.isArray(record?.collection_history) ? record.collection_history : [];
    const visits = history.length > 0
      ? history
      : (record?.latest_collection ? [record.latest_collection] : []);
    visits.forEach((visit) => {
      if (!visit || !isFundsReceivedVisit(visit)) return;
      appVisits.push({
        ...visit,
        customer_code: visit.customer_code || record.customer_code || "",
        customer_name: visit.customer_name || record.customer_name || "",
      });
    });
  });

  const statusById = buildCollectionVisitTallyPostingStatusMap({
    appVisits,
    tallyReceipts: flattenReceiptRowsByCustomer(receiptsByCustomer),
  });

  return list.map((record) => {
    const history = Array.isArray(record?.collection_history)
      ? record.collection_history.map((visit) => annotateVisitWithTallyPostingStatus(visit, statusById))
      : record?.collection_history;
    let latest = record?.latest_collection
      ? annotateVisitWithTallyPostingStatus(record.latest_collection, statusById)
      : null;
    if (latest && Array.isArray(history) && history[0] && String(history[0].id || "") === String(latest.id || "")) {
      latest = history[0];
    }
    return {
      ...record,
      collection_history: history,
      latest_collection: latest,
    };
  });
}
