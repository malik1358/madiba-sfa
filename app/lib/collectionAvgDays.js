import { buildPaymentBehavior, matchPaymentsFifo } from "./paymentBehavior.js";
import { resolveLastPaidInvoiceDays } from "./kpiUploadSummaryCategories.js";
import {
  customerAccountCodesMatch,
  resolveCustomerAccountCode,
  resolveInvoiceDays,
  toNumber,
} from "./outstanding.js";
import { attachTallyPostingStatusToCollectionRecords } from "./receiptsNotInTally.js";

const SALES_SELECT = [
  "transaction_date",
  "voucher_number",
  "reference",
  "customer_code",
  "customer_name",
  "sales_amount",
  "item_code",
  "item_name",
  "category",
  "quantity",
  "rate",
].join(",");

const SALES_CODE_CHUNK = 60;
const SALES_PAGE_SIZE = 1000;
/** How many customer-code chunks to page from active_sales at once. */
const SALES_FETCH_CONCURRENCY = 4;

function parseJson(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

function canonicalCustomerCode(value) {
  return resolveCustomerAccountCode(value);
}

function pushByCustomerCode(map, customerCode, row) {
  const key = canonicalCustomerCode(customerCode);
  if (!key) return;
  const list = map.get(key) || [];
  list.push(row);
  map.set(key, list);
}

export function lookupByCustomerCode(map, customerCode) {
  const key = canonicalCustomerCode(customerCode);
  if (!key) return [];
  if (map.has(key)) return map.get(key) || [];

  for (const [candidate, rows] of map.entries()) {
    if (customerAccountCodesMatch(candidate, key)) return rows || [];
  }
  return [];
}

export async function loadReceiptRowsByCustomer(admin) {
  const byCode = new Map();
  try {
    const {
      RECEIPT_DATASET_KEY,
      buildReceiptRow,
      normalizeReceiptDataset,
    } = await import("./receiptRegister.js");

    const { data, error } = await admin
      .from("system_settings")
      .select("setting_value")
      .eq("setting_key", RECEIPT_DATASET_KEY)
      .maybeSingle();
    if (error) throw error;

    const dataset = normalizeReceiptDataset(parseJson(data?.setting_value));
    (dataset.rows || []).forEach((raw) => {
      pushByCustomerCode(byCode, raw.customer_code, buildReceiptRow(raw));
    });
  } catch (error) {
    console.error("Unable to load receipt register for collection avg days:", error);
  }
  return byCode;
}

function salesLookupCodes(customerCode) {
  const raw = String(customerCode || "").trim().toUpperCase().replace(/\s+/g, " ");
  const canonical = canonicalCustomerCode(customerCode);
  const leading = raw.match(/^([A-Z0-9]+)/)?.[1] || "";
  return [...new Set([raw, canonical, leading].filter(Boolean))];
}

async function loadSalesRowsForCodeChunk(admin, chunk) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("active_sales")
      .select(SALES_SELECT)
      .in("customer_code", chunk)
      .order("transaction_date", { ascending: false })
      .range(from, from + SALES_PAGE_SIZE - 1);
    if (error) throw error;

    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < SALES_PAGE_SIZE) break;
    from += SALES_PAGE_SIZE;
  }
  return rows;
}

export async function loadSalesRowsByCustomer(admin, customerCodes = []) {
  const byCode = new Map();
  const codes = [...new Set(
    (customerCodes || []).flatMap((code) => salesLookupCodes(code)),
  )];
  if (!admin || codes.length === 0) return byCode;

  const chunks = [];
  for (let index = 0; index < codes.length; index += SALES_CODE_CHUNK) {
    chunks.push(codes.slice(index, index + SALES_CODE_CHUNK));
  }

  try {
    for (let index = 0; index < chunks.length; index += SALES_FETCH_CONCURRENCY) {
      const batch = chunks.slice(index, index + SALES_FETCH_CONCURRENCY);
      const pages = await Promise.all(
        batch.map((chunk) => loadSalesRowsForCodeChunk(admin, chunk)),
      );
      pages.flat().forEach((row) => {
        pushByCustomerCode(byCode, row.customer_code, row);
      });
    }
  } catch (error) {
    console.error("Unable to load sales for collection avg days:", error);
  }

  return byCode;
}

export function resolveCollectionAvgDaysBehavior({
  transactions = [],
  receipts = [],
  invoices = [],
  totalOutstanding = 0,
  todayIso = new Date().toISOString(),
} = {}) {
  return buildPaymentBehavior({
    transactions,
    receipts,
    outstandingCustomer: {
      total_outstanding: toNumber(totalOutstanding),
      open_invoices: Array.isArray(invoices) ? invoices.length : 0,
    },
    outstandingInvoices: Array.isArray(invoices) ? invoices : [],
    todayIso,
  });
}

export function resolveCollectionAvgDaysToPay(options = {}) {
  const behavior = resolveCollectionAvgDaysBehavior(options);
  return behavior?.avgDaysToPay ?? null;
}

/**
 * Latest positive Tally receipt for a customer: date (YYYY-MM-DD) and
 * the sum of positive amounts on that date. Empty date / 0 when none.
 */
export function resolveLastPayment(receipts = []) {
  let latestDate = "";
  let amountOnDate = 0;
  (Array.isArray(receipts) ? receipts : []).forEach((row) => {
    const date = String(row?.receipt_date || "").trim().slice(0, 10);
    const amount = toNumber(row?.amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount <= 0) return;
    if (!latestDate || date > latestDate) {
      latestDate = date;
      amountOnDate = amount;
      return;
    }
    if (date === latestDate) amountOnDate += amount;
  });
  return { date: latestDate, amount: amountOnDate };
}

/** Latest receipt_date (YYYY-MM-DD) from receipt register rows, or "". */
export function resolveLastReceiptDate(receipts = []) {
  return resolveLastPayment(receipts).date;
}

function shiftIsoDays(isoDate, daysBack = 0) {
  const base = String(isoDate || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return "";
  const parsed = Date.parse(`${base}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed - (Math.max(0, Number(daysBack) || 0) * 86400000)).toISOString().slice(0, 10);
}

function synthesizeInvoicesFromOutstandingBuckets(record, todayIso = new Date().toISOString()) {
  const bucketAges = [
    { key: "outstanding_0_30", days: 15 },
    { key: "outstanding_30_60", days: 45 },
    { key: "outstanding_61_90", days: 75 },
    { key: "outstanding_91_120", days: 105 },
    { key: "outstanding_above_120", days: 135 },
  ];

  return bucketAges
    .map(({ key, days }) => {
      const pendingAmount = toNumber(record?.[key]);
      if (pendingAmount <= 0) return null;
      return {
        pending_amount: pendingAmount,
        invoice_day: days,
        invoice_date: shiftIsoDays(todayIso, days),
      };
    })
    .filter(Boolean);
}

/** Attach avg_days_to_pay, last_paid_invoice_days, and last_receipt_date. */
export function attachAvgDaysToPayToRecords(records, {
  salesByCustomer = new Map(),
  receiptsByCustomer = new Map(),
  todayIso = new Date().toISOString(),
} = {}) {
  return (records || []).map((record) => {
    const code = record?.customer_code;
    const invoices = Array.isArray(record?.invoices) ? record.invoices : [];
    const hasUsableInvoiceAge = invoices.some(
      (invoice) => resolveInvoiceDays(invoice, todayIso) > 0,
    );
    const effectiveInvoices = hasUsableInvoiceAge
      ? invoices
      : synthesizeInvoicesFromOutstandingBuckets(record, todayIso);
    const totalOutstanding = effectiveInvoices.reduce(
      (sum, invoice) => sum + toNumber(invoice?.pending_amount),
      0,
    );
    const receipts = lookupByCustomerCode(receiptsByCustomer, code);
    const salesRows = lookupByCustomerCode(salesByCustomer, code);
    const behavior = resolveCollectionAvgDaysBehavior({
      transactions: salesRows,
      receipts,
      invoices: effectiveInvoices,
      totalOutstanding,
      todayIso,
    });
    const { allocations } = matchPaymentsFifo(salesRows, receipts);
    return {
      ...record,
      avg_days_to_pay: behavior?.avgDaysToPay ?? null,
      avg_days_to_pay_6m: behavior?.avgDaysToPay6m ?? null,
      avg_days_paid_only: behavior?.avgDaysPaidOnly ?? null,
      last_paid_invoice_days: resolveLastPaidInvoiceDays(allocations),
      last_receipt_date: resolveLastReceiptDate(receipts),
    };
  });
}

export async function enrichCollectionRecordsWithAvgDays(admin, records, {
  todayIso = new Date().toISOString(),
} = {}) {
  const list = Array.isArray(records) ? records : [];
  if (!admin || list.length === 0) return list;

  const customerCodes = list.map((row) => row?.customer_code).filter(Boolean);
  const [receiptsByCustomer, salesByCustomer] = await Promise.all([
    loadReceiptRowsByCustomer(admin),
    loadSalesRowsByCustomer(admin, customerCodes),
  ]);

  const withAvgDays = attachAvgDaysToPayToRecords(list, {
    salesByCustomer,
    receiptsByCustomer,
    todayIso,
  });
  return attachTallyPostingStatusToCollectionRecords(withAvgDays, receiptsByCustomer);
}
