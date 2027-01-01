import {
  customerAccountCodesMatch,
  extractLeadingCustomerCodeAndName,
  isPlaceholderSalesmanValue,
  parseOutstandingSheetDate,
  pickOutstandingSalesmanName,
  resolveInvoiceAgingDays,
  resolveInvoiceDays,
} from "./outstanding.js";
import {
  buildSalesmanScopeMatchersFromCodes,
  salesmanValueMatchesScope,
} from "./mutualSalesmanGroups.js";
import {
  assignedSalesmanCodes,
  customerAssignmentMatchesScope,
  customerHasActiveSalesmanTransfer,
} from "./customerSalesmanAssignment.js";
import { customerMatchesSharedCodeSet } from "./customerShares.js";
import { activeScheduledVisitDate } from "./nextVisitDate.js";
import { canonicalizeSalesmanDisplayText } from "./salesmanSpellingAliases.js";

/** Same Eastern / Jeddah places as the collector visit plan (keep this file browser-safe). */
const COLLECTOR_QUEUE_EASTERN_CITY = /(dammam|khobar|khubar|jubayl|jubail|dhahran|qatif|saih)/i;
const COLLECTOR_QUEUE_JEDDAH_CITY = /(jeddah|jiddah)/i;

/** Mom/Dammam and Jeddah books stay off the Riyadh collector queue; BM books stay on. */
export function isOutsideRiyadhCollectorQueue(salesman = "", city = "") {
  const name = String(salesman || "").toUpperCase();
  const place = String(city || "");
  if (COLLECTOR_QUEUE_EASTERN_CITY.test(place) || name.includes("MOINUD")) return true;
  if (COLLECTOR_QUEUE_JEDDAH_CITY.test(place) || name.includes("BASHEER") || name.includes("FAWZI")) {
    return true;
  }
  return false;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizeLooseToken(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function comparableName(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loosePersonName(value) {
  return comparableName(value)
    .replace(/[^A-Z]/g, "")
    .replace(/[AEIOU]/g, "")
    .replace(/(.)\1+/g, "$1");
}

// Empty: Zia / Asrar Ahmed (building-material) books stay on the queue so
// collectors can enter collections. Keep the helper/filter for future exclusions.
export const COLLECTION_QUEUE_EXCLUDED_SALESMEN = [];

export function isExcludedCollectionQueueSalesman(value, {
  excludedNames = COLLECTION_QUEUE_EXCLUDED_SALESMEN,
} = {}) {
  const key = loosePersonName(value);
  if (!key) return false;
  return excludedNames.some((name) => loosePersonName(name) === key);
}

export function filterCollectionQueueInvoices(invoices, options = {}) {
  return (invoices || []).filter((invoice) => !isExcludedCollectionQueueSalesman(invoice?.salesman, options));
}

function customerMasterInScope(customer, scopeMatchers, scopeCodeSet) {
  return customerAssignmentMatchesScope(customer, scopeMatchers, scopeCodeSet);
}

/** True when upload salesman is the same person as the customer-master owner (ST107 Mr Belal ↔ BELAL). */
function invoiceSalesmanMatchesCustomerMaster(customer, customerInvoices, aggregateRowSalesman) {
  const masterCodes = assignedSalesmanCodes(customer);
  if (masterCodes.length === 0) return false;
  const masterMatchers = buildSalesmanScopeMatchersFromCodes(masterCodes);
  const candidates = [
    pickOutstandingSalesmanName(customerInvoices),
    aggregateRowSalesman,
    ...(customerInvoices || []).map((invoice) => invoice?.salesman),
  ];
  return candidates.some((name) => (
    name
    && !isPlaceholderSalesmanValue(name)
    && salesmanValueMatchesScope(name, masterMatchers)
  ));
}

export function customerMatchesCollectionScope({
  customer = {},
  customerInvoices = [],
  scopeMatchers,
  normalizedScopeCodes = [],
  sharedCustomerCodes = [],
  aggregateRowSalesman = "",
  hasAllAccess = false,
  riyadhCollectorBookOnly = false,
} = {}) {
  if (hasAllAccess) {
    // Riyadh collector queue: keep Mom/Dammam and Jeddah cities off even when
    // the upload salesman is Osama. Building-material books stay collectable.
    if (riyadhCollectorBookOnly) {
      const salesman = pickOutstandingSalesmanName(customerInvoices)
        || String(aggregateRowSalesman || "").trim()
        || String(customer?.current_salesman_code || customer?.salesman_name || "").trim();
      return !isOutsideRiyadhCollectorQueue(salesman, customer?.city || "");
    }
    return true;
  }

  if (customerMatchesSharedCodeSet(customer?.customer_code, sharedCustomerCodes)) {
    return true;
  }

  const scopeCodeSet = new Set(
    (normalizedScopeCodes || []).map((code) => normalizeCode(code)).filter(Boolean),
  );
  const uploadSalesman = pickOutstandingSalesmanName(customerInvoices);
  const invoiceSalesmen = (customerInvoices || [])
    .map((invoice) => invoice.salesman)
    .filter((name) => name && !isPlaceholderSalesmanValue(name));

  const invoiceOwned = (uploadSalesman && !isPlaceholderSalesmanValue(uploadSalesman)
    && salesmanValueMatchesScope(uploadSalesman, scopeMatchers))
    || invoiceSalesmen.some((name) => salesmanValueMatchesScope(name, scopeMatchers));

  const rowOwned = aggregateRowSalesman && !isPlaceholderSalesmanValue(aggregateRowSalesman)
    && salesmanValueMatchesScope(aggregateRowSalesman, scopeMatchers);
  const masterInScope = customerMasterInScope(customer, scopeMatchers, scopeCodeSet);
  const masterOwnsInvoiceSalesman = masterInScope
    && invoiceSalesmanMatchesCustomerMaster(customer, customerInvoices, aggregateRowSalesman);

  const hasInvoiceSalesman = Boolean(
    (uploadSalesman && !isPlaceholderSalesmanValue(uploadSalesman))
    || invoiceSalesmen.length > 0,
  );

  if (hasInvoiceSalesman) {
    return Boolean(invoiceOwned || rowOwned || masterOwnsInvoiceSalesman || (
      customerHasActiveSalesmanTransfer(customer) && masterInScope
    ));
  }

  return Boolean(masterInScope || rowOwned);
}

export function canViewerSeeScheduledRevisit(visit, _schedulerProfile, viewer = {}) {
  if (!visit?.next_visit_at || !visit?.created_by) return true;
  if (viewer.canSeeAllSchedulers) return true;

  const schedulerId = String(visit.created_by || visit.scheduled_by_id || "").trim();
  const allowedIds = (viewer.visibleSchedulerUserIds || [])
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  if (allowedIds.length === 0) {
    const viewerId = String(viewer.userId || "").trim();
    return Boolean(viewerId && viewerId === schedulerId);
  }

  return allowedIds.includes(schedulerId);
}

export function canViewerSeeCollectorScheduledRevisit(visit, schedulerProfile, viewer = {}) {
  return canViewerSeeScheduledRevisit(visit, schedulerProfile, viewer);
}

export function redactCollectionVisitScheduleForViewer(visit, schedulerProfile, viewer = {}) {
  if (!visit || canViewerSeeScheduledRevisit(visit, schedulerProfile, viewer)) {
    return visit;
  }

  return {
    ...visit,
    next_visit_at: null,
  };
}

export function shouldExcludeCollectionQueueRecord(record, options = {}) {
  const invoices = filterCollectionQueueInvoices(record?.invoices, options);
  if (invoices.length > 0) return false;

  const candidateNames = [
    record?.salesman_name,
    record?.salesman_code,
    record?.current_salesman_code,
  ].filter(Boolean);

  return candidateNames.some((name) => isExcludedCollectionQueueSalesman(name, options));
}

function toNumber(value) {
  const cleaned = String(value ?? "").replace(/,/g, "").trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateOnly(value) {
  return parseOutstandingSheetDate(value);
}

function shiftDateKey(dateKey, dayDelta) {
  const base = String(dateKey || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return "";
  const date = new Date(`${base}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + Number(dayDelta || 0));
  return date.toISOString().slice(0, 10);
}

/** Sum of amount_received on collection visits within the last `days` calendar days (inclusive of today). */
export function sumCollectionReceivedInLastDays(visits, {
  todayIso = new Date().toISOString(),
  days = 10,
} = {}) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const windowDays = Math.max(1, Math.floor(Number(days) || 10));
  const startKey = shiftDateKey(today, -(windowDays - 1));
  if (!startKey) return 0;

  return (visits || []).reduce((sum, visit) => {
    const saved = dateOnly(visit?.saved_at);
    if (!saved || saved < startKey || saved > today) return sum;
    return sum + toNumber(visit?.amount_received);
  }, 0);
}

export function collectionRowMatchesCustomerQuery(row, customerFilter) {
  const customerQuery = String(customerFilter || "").trim().toLowerCase();
  if (!customerQuery) return true;

  const fields = [
    row?.customer_code,
    row?.customer_name,
    extractLeadingCustomerCodeAndName(row?.customer_code).customer_code,
    extractLeadingCustomerCodeAndName(row?.customer_name).customer_code,
    extractLeadingCustomerCodeAndName(row?.customer_name).customer_name,
  ];
  if (fields.some((value) => String(value || "").toLowerCase().includes(customerQuery))) {
    return true;
  }

  const compactQuery = customerQuery.replace(/[^a-z0-9]/g, "");
  if (!compactQuery) return false;
  return fields.some((value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(compactQuery));
}

export function scheduledRevisitDate(record) {
  return activeScheduledVisitDate(
    record?.latest_collection?.next_visit_at,
    record?.latest_collection?.saved_at,
  );
}

export function hasCollectionVisit(record) {
  return Boolean(dateOnly(record?.latest_collection?.saved_at));
}

export function formatLatestCollectionVisitRemark(latestCollection) {
  const arabic = String(latestCollection?.remark_arabic || "").trim();
  const english = String(latestCollection?.remark_english || "").trim();
  if (arabic && english && arabic !== english) return `${arabic} / ${english}`;
  return arabic || english;
}

/** Display label for a collection-queue row's salesman (upload name, then invoices, then code). */
export function getCollectionSalesmanLabel(row) {
  const name = String(row?.salesman_name || "").trim();
  const code = String(row?.salesman_code || row?.current_salesman_code || "").trim();

  let label = "";
  if (name && !isPlaceholderSalesmanValue(name)) {
    if (
      code
      && !isPlaceholderSalesmanValue(code)
      && normalizeCode(code) !== normalizeCode(name)
    ) {
      label = `${code} - ${name}`;
    } else {
      label = name;
    }
  } else {
    const fromInvoices = pickOutstandingSalesmanName(row?.invoices);
    if (fromInvoices) label = fromInvoices;
    else if (code && !isPlaceholderSalesmanValue(code)) label = code;
  }

  return canonicalizeSalesmanDisplayText(label);
}

export function buildCollectionSalesmanOptions(rows) {
  const byKey = new Map();

  (rows || []).forEach((row) => {
    const label = getCollectionSalesmanLabel(row);
    const key = String(label || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!key) return;

    const existing = byKey.get(key);
    if (!existing || label.length > existing.length) {
      byKey.set(key, label);
    }
  });

  return [...byKey.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export const COLLECTION_VISIT_REMARK_REQUIRED_ERROR =
  "Remark is required when full overdue is not received.";

export const COLLECTION_VISIT_RECEIPT_REQUIRED_ERROR =
  "Receipt copy is compulsory when funds are received.";

/** Same gate as next-visit: remark is required whenever the visit does not clear full overdue. */
export function collectionVisitRequiresRemark(paymentStatus, visitOutcome) {
  return String(paymentStatus || "").trim().toUpperCase() !== "PAID"
    && String(visitOutcome || "").trim().toUpperCase() !== "TRANSFER_TO_LEGAL";
}

export function hasCollectionVisitRemark(remarkArabic, remarkEnglish) {
  return Boolean(String(remarkArabic || "").trim() || String(remarkEnglish || "").trim());
}

export function assertCollectionVisitRemark({
  paymentStatus,
  visitOutcome,
  remarkArabic,
  remarkEnglish,
}) {
  if (!collectionVisitRequiresRemark(paymentStatus, visitOutcome)) return;
  if (hasCollectionVisitRemark(remarkArabic, remarkEnglish)) return;
  throw new Error(COLLECTION_VISIT_REMARK_REQUIRED_ERROR);
}

/** Amount field text for a queue row. Empty when the open balance is not positive. */
export function defaultCollectionAmountReceived(row) {
  const amount = resolveQueueReceivableAmount(row);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  return String(Math.round(amount * 100) / 100);
}

/** Add calendar days to a YYYY-MM-DD key without using the phone timezone. */
export function addCalendarDays(dateKey, days) {
  const match = String(dateKey || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Number(days || 0));
  return new Date(utc).toISOString().slice(0, 10);
}

export function defaultCollectionNextVisitDate(todayKey, days = 7) {
  return addCalendarDays(todayKey, days);
}

/**
 * Funds Received hides next visit and remark once the typed amount clears overdue.
 * Other outcomes still need the follow-up fields. An empty funds amount waits
 * until the collector types or the open balance is filled in.
 */
export function collectionVisitShowsFollowUp(visitOutcome, amountReceived, totalDueAmount) {
  const outcome = String(visitOutcome || "").trim().toUpperCase();
  if (!outcome || outcome === "TRANSFER_TO_LEGAL") return false;
  if (outcome !== "FUNDS_RECEIVED") return true;
  const amount = Number(amountReceived || 0);
  if (!(amount > 0)) return false;
  return amount < Number(totalDueAmount || 0);
}

export function applyFundsReceivedDefaults(form, row, todayKey) {
  const next = { ...(form || {}) };
  if (!next.receiptMode) next.receiptMode = "CASH";
  if (!String(next.amountReceived || "").trim()) {
    next.amountReceived = defaultCollectionAmountReceived(row);
  }
  if (
    collectionVisitShowsFollowUp("FUNDS_RECEIVED", next.amountReceived, row?.total_due_amount)
    && !String(next.nextVisitAt || "").trim()
  ) {
    next.nextVisitAt = defaultCollectionNextVisitDate(todayKey, 7);
  }
  return next;
}

/**
 * Funds Received requires a receipt copy on this save. Collectors often attach the
 * only photo under Payment Copy; promote that file to receipt so the save is not
 * blocked by the Payment-vs-Receipt field mix-up. A prior visit's stored receipt
 * does not satisfy a new Funds Received save.
 */
export function resolveCollectionVisitCopyFiles({
  visitOutcome,
  receiptCopy = null,
  paymentCopy = null,
} = {}) {
  const needsReceipt = String(visitOutcome || "").trim().toUpperCase() === "FUNDS_RECEIVED";
  let nextReceipt = receiptCopy || null;
  let nextPayment = paymentCopy || null;
  let promotedPaymentToReceipt = false;

  if (needsReceipt && !nextReceipt && nextPayment) {
    nextReceipt = nextPayment;
    nextPayment = null;
    promotedPaymentToReceipt = true;
  }

  if (needsReceipt && !nextReceipt) {
    throw new Error(COLLECTION_VISIT_RECEIPT_REQUIRED_ERROR);
  }

  return {
    receiptCopy: nextReceipt,
    paymentCopy: nextPayment,
    promotedPaymentToReceipt,
  };
}

function scheduledRevisitTier(record, today) {
  const revisitAt = scheduledRevisitDate(record);
  if (revisitAt && revisitAt > today) return 1;
  return 0;
}

function compareScheduledRevisitPriority(left, right, today) {
  const byTier = scheduledRevisitTier(left, today) - scheduledRevisitTier(right, today);
  if (byTier !== 0) return byTier;

  if (scheduledRevisitTier(left, today) !== 1) return 0;

  const byDate = compareDateText(scheduledRevisitDate(left), scheduledRevisitDate(right));
  if (byDate !== 0) return byDate;

  return 0;
}

function compareDateText(left, right) {
  const a = dateOnly(left);
  const b = dateOnly(right);
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b);
}

function diffDays(later, earlier) {
  const a = new Date(later);
  const b = new Date(earlier);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.max(0, Math.floor((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000)));
}

function probabilityLabel(score) {
  if (score >= 70) return "High";
  if (score >= 40) return "Medium";
  return "Low";
}

export function invoiceHasCashRef(invoice) {
  const refText = String(invoice?.ref_no || "").trim();
  return /C/i.test(refText);
}

export function isInvoiceCashDue(invoice) {
  return invoiceHasCashRef(invoice) && toNumber(invoice?.pending_amount) > 0;
}

export function hasFutureScheduledRevisit(record, today) {
  const revisitAt = scheduledRevisitDate(record);
  return Boolean(revisitAt && revisitAt > today);
}

export function hasUpcomingScheduledRevisit(record, todayIso = new Date().toISOString()) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const revisitAt = scheduledRevisitDate(record);
  return Boolean(revisitAt && revisitAt >= today);
}

export function hasPendingScheduledRevisit(record) {
  return Boolean(scheduledRevisitDate(record));
}

export function isOverdueScheduledRevisit(record, todayIso = new Date().toISOString()) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const revisitAt = scheduledRevisitDate(record);
  return Boolean(revisitAt && revisitAt < today);
}

export function isScheduledRevisitQueueCustomer(record, todayIso = new Date().toISOString()) {
  if (!hasPendingScheduledRevisit(record)) return false;
  if (!hasCollectionVisit(record)) return false;

  const status = String(record?.latest_collection?.payment_status || "").trim().toUpperCase();
  return status !== "PAID";
}

export function hasCashDueInvoices(record) {
  if (toNumber(record?.outstanding_cash) > 0) return true;
  return Array.isArray(record?.invoices)
    && record.invoices.some((invoice) => isInvoiceCashDue(invoice));
}

export function shouldPrioritizeCashVisit(record, today) {
  return hasCashDueInvoices(record) && !hasFutureScheduledRevisit(record, today);
}

export function isInvoiceCreditDue(invoice, today) {
  if (toNumber(invoice?.pending_amount) <= 0) return false;
  if (isInvoiceCashDue(invoice)) return false;
  return isInvoicePastDue(invoice, today);
}

export function hasCreditDueInvoices(record, todayIso = new Date().toISOString()) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  return Array.isArray(record?.invoices)
    && record.invoices.some((invoice) => isInvoiceCreditDue(invoice, today));
}

export function isCashQueueCustomer(record, todayIso = new Date().toISOString()) {
  if (!hasCashDueInvoices(record)) return false;
  if (isScheduledRevisitQueueCustomer(record, todayIso)) return false;
  return true;
}

export function isCashOnlyQueueCustomer(record, todayIso = new Date().toISOString()) {
  return isCashQueueCustomer(record, todayIso) && !hasCreditDueInvoices(record, todayIso);
}

export function sortCashQueueCustomers(rows) {
  return [...(rows || [])].sort((left, right) => {
    const byCashAmount = toNumber(right?.outstanding_cash) - toNumber(left?.outstanding_cash);
    if (byCashAmount !== 0) return byCashAmount;

    const byExposure = Number(right?.exposure_score || 0) - Number(left.exposure_score || 0);
    if (byExposure !== 0) return byExposure;

    return String(left.customer_name || left.customer_code || "")
      .localeCompare(String(right.customer_name || right.customer_code || ""));
  });
}

function queueKeyFor(record) {
  const normalizedCode = normalizeCode(record?.customer_code);
  if (normalizedCode) return normalizedCode;
  return normalizeLooseToken(record?.customer_name);
}

export function normalizeWhatsappNumber(value, defaultCountryCode = "966") {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith(defaultCountryCode)) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `${defaultCountryCode}${digits.slice(1)}`;
  return digits;
}

export function collectionAgingWeight(invoiceDays) {
  const days = Math.max(0, Number(invoiceDays || 0));
  if (days > 120) return 3;
  if (days > 90) return 2.5;
  if (days > 60) return 2;
  return 1;
}

export function buildExposureScore(totalDueAmount, invoiceDays) {
  const amount = Math.max(0, Number(totalDueAmount || 0));
  const days = Math.max(0, Number(invoiceDays || 0));
  return amount * days;
}

export function buildExposureScoreFromInvoices(invoices, todayIso = new Date().toISOString()) {
  const today = `${dateOnly(todayIso) || new Date().toISOString().slice(0, 10)}T00:00:00`;

  return (invoices || []).reduce((sum, invoice) => {
    const amount = toNumber(invoice?.pending_amount);
    if (amount <= 0) return sum;
    const days = Math.max(0, resolveInvoiceDays(invoice, today));
    return sum + (amount * days * collectionAgingWeight(days));
  }, 0);
}

export function buildCollectionPriority(record) {
  const maxOverdueDays = Math.max(0, Number(record?.max_overdue_days || 0));
  const totalDueAmount = Math.max(0, Number(record?.total_due_amount || 0));
  const dueInvoiceCount = Math.max(0, Number(record?.due_invoice_count || 0));
  const exposureScore = Number(record?.exposure_score) > 0
    ? Number(record.exposure_score)
    : buildExposureScore(totalDueAmount, maxOverdueDays);
  const latestStatus = String(record?.latest_collection?.payment_status || "").trim().toUpperCase();
  const lastVisitAt = dateOnly(record?.latest_collection?.saved_at);
  const nextVisitAt = scheduledRevisitDate(record);
  const today = dateOnly(record?.today || new Date().toISOString());
  const daysSinceLastVisit = lastVisitAt && today ? diffDays(today, lastVisitAt) : 90;

  let score = 0;

  if (maxOverdueDays >= 120) score += 42;
  else if (maxOverdueDays >= 90) score += 36;
  else if (maxOverdueDays >= 60) score += 30;
  else if (maxOverdueDays >= 30) score += 22;
  else if (maxOverdueDays > 0) score += 12;
  else score += 4;

  if (totalDueAmount >= 50000) score += 20;
  else if (totalDueAmount >= 20000) score += 16;
  else if (totalDueAmount >= 5000) score += 12;
  else score += 7;

  if (exposureScore >= 2500000) score += 28;
  else if (exposureScore >= 1500000) score += 24;
  else if (exposureScore >= 1000000) score += 20;
  else if (exposureScore >= 500000) score += 14;
  else   if (exposureScore > 0) score += 8;

  if (toNumber(record?.outstanding_cash) > 0) score += 30;

  if (dueInvoiceCount >= 5) score += 14;
  else if (dueInvoiceCount >= 3) score += 11;
  else if (dueInvoiceCount >= 1) score += 8;

  score += Math.min(24, Math.floor(daysSinceLastVisit / 5));

  if (latestStatus === "PROMISED") score += 14;
  if (latestStatus === "PARTIAL") score += 10;
  if (latestStatus === "NOT_PAID") score += 4;
  if (latestStatus === "PAID") score -= 40;

  if (nextVisitAt && today && nextVisitAt <= today) {
    score += 8;
  }

  if (lastVisitAt) {
    score -= 15;
  }

  const normalizedScore = Math.max(0, Math.min(100, score));
  return {
    score: normalizedScore,
    label: probabilityLabel(normalizedScore),
  };
}

function only0to30Outstanding(record) {
  const b0to30 = toNumber(record?.outstanding_0_30);
  const b31to60 = toNumber(record?.outstanding_30_60);
  const b61to90 = toNumber(record?.outstanding_61_90);
  const b91to120 = toNumber(record?.outstanding_91_120);
  const b120plus = toNumber(record?.outstanding_above_120);
  return b0to30 > 0 && b31to60 <= 0 && b61to90 <= 0 && b91to120 <= 0 && b120plus <= 0;
}

export function isInvoicePastDue(invoice, today) {
  if (toNumber(invoice?.pending_amount) <= 0) return false;
  const dueDate = dateOnly(invoice?.due_date);
  if (dueDate && dueDate < today) return true;
  return resolveInvoiceAgingDays(invoice, `${today}T00:00:00`) > 0;
}

export function isInvoiceDueForCollection(invoice, today) {
  return isInvoicePastDue(invoice, today) || isInvoiceCashDue(invoice);
}

export function isInvoiceNotYetDue(invoice, today) {
  if (toNumber(invoice?.pending_amount) <= 0) return false;
  if (isInvoiceCashDue(invoice)) return false;
  return !isInvoicePastDue(invoice, today);
}

export function findLegalTransferForCustomer(transfers, customerCode) {
  const target = String(customerCode || "").trim();
  if (!target || !Array.isArray(transfers) || transfers.length === 0) return null;

  const active = (transfers || []).filter((transfer) => Boolean(transfer?.is_transferred));
  const direct = active.find((transfer) => String(transfer?.customer_code || "").trim() === target);
  if (direct) return direct;

  return active.find((transfer) => customerAccountCodesMatch(transfer?.customer_code, target)) || null;
}

export function findLegalTransferCustomerCode(transfers, customerCode) {
  return String(findLegalTransferForCustomer(transfers, customerCode)?.customer_code || "").trim();
}

export function findAllLegalTransferCustomerCodes(transfers, customerCode) {
  const target = String(customerCode || "").trim();
  if (!target || !Array.isArray(transfers) || transfers.length === 0) return [];

  return [...new Set(
    transfers
      .filter((transfer) => customerAccountCodesMatch(transfer?.customer_code, target))
      .map((transfer) => String(transfer?.customer_code || "").trim())
      .filter(Boolean),
  )];
}

export function buildAdvanceCollectionQueueRecord({
  customer = {},
  visits = [],
  salesmanName = "",
  salesmanCode = "",
} = {}) {
  const code = normalizeCode(customer?.customer_code);
  const history = Array.isArray(visits) ? visits.filter(Boolean) : [];
  const latest = history[0] || null;
  const masterCode = !isPlaceholderSalesmanValue(customer?.current_salesman_code)
    ? normalizeCode(customer.current_salesman_code)
    : "";
  const resolvedSalesmanCode = normalizeCode(salesmanCode) || masterCode;
  const resolvedSalesmanName = String(salesmanName || customer?.current_salesman_code || "").trim();

  return {
    customer_code: code,
    customer_name: String(customer?.customer_name || "").trim() || code,
    current_salesman_code: customer?.current_salesman_code || resolvedSalesmanCode || "",
    salesman_code: resolvedSalesmanCode,
    salesman_name: resolvedSalesmanName,
    city: customer?.city || "",
    area: customer?.area || "",
    mobile: customer?.mobile || "",
    latitude: customer?.latitude ?? null,
    longitude: customer?.longitude ?? null,
    invoices: [],
    latest_collection: latest,
    collection_history: history,
    legal_transfer: null,
    is_advance_entry: true,
    queue_key: code,
    due_invoice_count: 0,
    total_due_amount: 0,
    total_receivable_amount: 0,
    max_overdue_days: 0,
    earliest_due_date: "",
    scheduled_revisit_at: activeScheduledVisitDate(latest?.next_visit_at, latest?.saved_at) || "",
    exposure_score: 0,
    outstanding_cash: 0,
    has_cash_due: false,
    received_last_10_days: sumCollectionReceivedInLastDays(history, { days: 10 }),
    probability_score: 0,
    probability_label: "N/A",
    recommended_visit: true,
    outstanding_0_30: 0,
    outstanding_30_60: 0,
    outstanding_61_90: 0,
    outstanding_91_120: 0,
    outstanding_above_120: 0,
    total_outstanding: 0,
  };
}

/**
 * Map Machine Open settlement invoices onto the collection-queue invoice shape
 * so a receivable known from sales+receipts can appear even when Tally OS omitted it.
 */
export function buildCollectionInvoicesFromMachineOpen(settlementInvoices = [], {
  customerCode = "",
  customerName = "",
  salesmanName = "",
} = {}) {
  return (Array.isArray(settlementInvoices) ? settlementInvoices : [])
    .map((invoice) => {
      const pendingAmount = toNumber(
        invoice?.remaining ?? invoice?.fifo_remaining ?? invoice?.outstanding_pending,
      );
      if (pendingAmount <= 0.009) return null;
      const status = String(invoice?.status || "").trim();
      if (status === "Paid") return null;

      const invoiceDate = dateOnly(invoice?.invoice_date) || "";
      const openDays = Math.max(0, Number(invoice?.open_days || 0));
      const refNo = String(invoice?.voucher_number || invoice?.ref_no || "").trim();
      if (!refNo) return null;

      return {
        invoice_number: refNo,
        ref_no: refNo,
        invoice_date: invoiceDate,
        due_date: invoiceDate,
        pending_amount: pendingAmount,
        invoice_day: openDays || null,
        overdue_days: openDays || 0,
        salesman: String(salesmanName || "").trim(),
        customer_code: normalizeCode(customerCode),
        customer_name: String(customerName || "").trim(),
        open_source: "machine_open",
      };
    })
    .filter(Boolean);
}

export function buildMachineOpenCollectionSourceRecord({
  customer = {},
  visits = [],
  salesmanName = "",
  salesmanCode = "",
  invoices = [],
} = {}) {
  const base = buildAdvanceCollectionQueueRecord({
    customer,
    visits,
    salesmanName,
    salesmanCode,
  });
  const openInvoices = Array.isArray(invoices) ? invoices.filter((invoice) => toNumber(invoice?.pending_amount) > 0.009) : [];
  const totalOutstanding = openInvoices.reduce((sum, invoice) => sum + toNumber(invoice?.pending_amount), 0);

  return {
    ...base,
    invoices: openInvoices,
    is_advance_entry: false,
    is_machine_open_entry: true,
    total_outstanding: totalOutstanding,
  };
}

/** Customer's full open receivable for the "Total Receivable Amount" label (equals the aging-bucket sum). */
export function resolveQueueReceivableAmount(row) {
  if (row?.total_receivable_amount != null) return toNumber(row.total_receivable_amount);
  // Queue rows cached on the device (24h TTL) before this field existed.
  if (Array.isArray(row?.invoices) && row.invoices.length > 0) {
    return row.invoices.reduce((sum, invoice) => sum + Math.max(0, toNumber(invoice?.pending_amount)), 0);
  }
  return toNumber(row?.queue_kind === "not_due" ? row?.total_not_due_amount : row?.total_due_amount);
}

export function injectAdvanceCustomerIntoQueues(queues, advanceRow) {
  if (!advanceRow?.customer_code) return queues || { dueCustomers: [], notDueCustomers: [], legalCustomers: [] };

  const dueCustomers = Array.isArray(queues?.dueCustomers) ? [...queues.dueCustomers] : [];
  const notDueCustomers = Array.isArray(queues?.notDueCustomers) ? [...queues.notDueCustomers] : [];
  const legalCustomers = Array.isArray(queues?.legalCustomers) ? [...queues.legalCustomers] : [];
  const alreadyPresent = [...dueCustomers, ...notDueCustomers, ...legalCustomers]
    .some((row) => customerAccountCodesMatch(row?.customer_code, advanceRow.customer_code));

  if (alreadyPresent) {
    return { dueCustomers, notDueCustomers, legalCustomers };
  }

  if (advanceRow.is_advance_entry) {
    return {
      dueCustomers: [advanceRow, ...dueCustomers],
      notDueCustomers,
      legalCustomers,
    };
  }

  if (advanceRow.queue_kind === "not_due") {
    return {
      dueCustomers,
      notDueCustomers: [advanceRow, ...notDueCustomers],
      legalCustomers,
    };
  }

  if (advanceRow.legal_transfer?.is_transferred) {
    return {
      dueCustomers,
      notDueCustomers,
      legalCustomers: [advanceRow, ...legalCustomers],
    };
  }

  return {
    dueCustomers: [advanceRow, ...dueCustomers],
    notDueCustomers,
    legalCustomers,
  };
}

export function buildCollectionQueues(records, todayIso = new Date().toISOString()) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const dueCustomers = [];
  const notDueCustomers = [];
  const legalCustomers = [];

  (records || []).forEach((record) => {
    if (record?.is_advance_entry) {
      dueCustomers.push(buildAdvanceCollectionQueueRecord({
        customer: record,
        visits: record.collection_history || (record.latest_collection ? [record.latest_collection] : []),
        salesmanName: record.salesman_name,
        salesmanCode: record.salesman_code,
      }));
      return;
    }

    const filteredInvoices = filterCollectionQueueInvoices(record?.invoices);
    if (filteredInvoices.length === 0) return;

    const queueRecord = {
      ...record,
      invoices: filteredInvoices,
    };

    const dueInvoices = Array.isArray(queueRecord?.invoices)
      ? queueRecord.invoices.filter((invoice) => isInvoiceDueForCollection(invoice, today))
      : [];

    const notDueInvoices = Array.isArray(queueRecord?.invoices)
      ? queueRecord.invoices.filter((invoice) => isInvoiceNotYetDue(invoice, today))
      : [];

    const totalDueAmount = dueInvoices.reduce((sum, invoice) => sum + toNumber(invoice?.pending_amount), 0);
    // Matches the aging buckets, which count every open invoice (due and not yet due).
    const totalReceivableAmount = queueRecord.invoices.reduce(
      (sum, invoice) => sum + Math.max(0, toNumber(invoice?.pending_amount)),
      0,
    );
    const cashDueAmount = dueInvoices.reduce(
      (sum, invoice) => sum + (isInvoiceCashDue(invoice) ? toNumber(invoice?.pending_amount) : 0),
      0,
    );
    const maxOverdueDays = dueInvoices.reduce(
      (max, invoice) => Math.max(max, resolveInvoiceAgingDays(invoice, `${today}T00:00:00`)),
      0,
    );
    const earliestDueDate = dueInvoices
      .map((invoice) => dateOnly(invoice?.due_date))
      .filter(Boolean)
      .sort()[0] || "";
    const latestStatus = String(queueRecord?.latest_collection?.payment_status || "").trim().toUpperCase();
    const exposureScore = buildExposureScoreFromInvoices(dueInvoices, todayIso);
    const priority = buildCollectionPriority({
      ...queueRecord,
      total_due_amount: totalDueAmount,
      max_overdue_days: maxOverdueDays,
      due_invoice_count: dueInvoices.length,
      exposure_score: exposureScore,
      today,
    });

    const collectionHistory = Array.isArray(queueRecord?.collection_history)
      ? queueRecord.collection_history
      : (queueRecord?.latest_collection ? [queueRecord.latest_collection] : []);
    const receivedLast10Days = sumCollectionReceivedInLastDays(collectionHistory, {
      todayIso,
      days: 10,
    });

    const next = {
      ...queueRecord,
      queue_key: queueKeyFor(queueRecord),
      due_invoice_count: dueInvoices.length,
      total_due_amount: totalDueAmount,
      total_receivable_amount: totalReceivableAmount,
      max_overdue_days: maxOverdueDays,
      earliest_due_date: earliestDueDate,
      scheduled_revisit_at: scheduledRevisitDate(queueRecord),
      exposure_score: exposureScore,
      outstanding_cash: cashDueAmount,
      has_cash_due: cashDueAmount > 0,
      received_last_10_days: receivedLast10Days,
      invoices: Array.isArray(queueRecord?.invoices) ? queueRecord.invoices : [],
      probability_score: priority.score,
      probability_label: priority.label,
      recommended_visit: dueInvoices.length > 0 && latestStatus !== "PAID" && !queueRecord?.legal_transfer?.is_transferred,
    };

    // Add to legal queue if transferred
    if (queueRecord?.legal_transfer?.is_transferred) {
      legalCustomers.push(next);
      return;
    }

    if (dueInvoices.length > 0) {
      dueCustomers.push(next);
      return;
    }

    if (notDueInvoices.length === 0) return;

    const totalNotDueAmount = notDueInvoices.reduce((sum, invoice) => sum + toNumber(invoice?.pending_amount), 0);
    const earliestFutureDueDate = notDueInvoices
      .map((invoice) => dateOnly(invoice?.due_date))
      .filter(Boolean)
      .sort()[0] || "";

    notDueCustomers.push({
      ...next,
      queue_kind: "not_due",
      due_invoice_count: notDueInvoices.length,
      not_due_invoice_count: notDueInvoices.length,
      total_due_amount: totalNotDueAmount,
      total_not_due_amount: totalNotDueAmount,
      max_overdue_days: 0,
      earliest_due_date: earliestFutureDueDate,
      invoices: notDueInvoices,
      probability_score: 0,
      probability_label: "N/A",
      recommended_visit: false,
    });
  });

  dueCustomers.sort((left, right) => {
    const bySchedule = compareScheduledRevisitPriority(left, right, today);
    if (bySchedule !== 0) return bySchedule;

    const byExposure = Number(right.exposure_score || 0) - Number(left.exposure_score || 0);
    if (byExposure !== 0) return byExposure;

    const byVisitStatus = Number(hasCollectionVisit(left)) - Number(hasCollectionVisit(right));
    if (byVisitStatus !== 0) return byVisitStatus;

    const leftHasDue = Number(left.due_invoice_count > 0);
    const rightHasDue = Number(right.due_invoice_count > 0);
    const byDueStatus = rightHasDue - leftHasDue;
    if (byDueStatus !== 0) return byDueStatus;

    // Probability score
    const byScore = Number(right.probability_score || 0) - Number(left.probability_score || 0);
    if (byScore !== 0) return byScore;

    // Days overdue
    const byOverdue = Number(right.max_overdue_days || 0) - Number(left.max_overdue_days || 0);
    if (byOverdue !== 0) return byOverdue;

    // Earliest due date
    const byOldestDue = compareDateText(left?.earliest_due_date, right?.earliest_due_date);
    if (byOldestDue !== 0) return byOldestDue;
    const byAmount = Number(right.total_due_amount || 0) - Number(left.total_due_amount || 0);
    if (byAmount !== 0) return byAmount;
    return String(left.customer_name || left.customer_code || "").localeCompare(String(right.customer_name || right.customer_code || ""));
  });

  legalCustomers.sort((left, right) => {
    const byTransferredAt = compareDateText(right?.legal_transfer?.transferred_at, left?.legal_transfer?.transferred_at);
    if (byTransferredAt !== 0) return byTransferredAt;
    return Number(right.total_due_amount || 0) - Number(left.total_due_amount || 0);
  });

  notDueCustomers.sort((left, right) => {
    const byDueDate = compareDateText(left?.earliest_due_date, right?.earliest_due_date);
    if (byDueDate !== 0) return byDueDate;
    const byAmount = Number(right.total_not_due_amount || 0) - Number(left.total_not_due_amount || 0);
    if (byAmount !== 0) return byAmount;
    return String(left.customer_name || left.customer_code || "").localeCompare(String(right.customer_name || right.customer_code || ""));
  });

  return { dueCustomers, notDueCustomers, legalCustomers };
}