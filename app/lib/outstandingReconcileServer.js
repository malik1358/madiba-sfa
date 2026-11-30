import {
  OUTSTANDING_DATASET_KEY,
  buildOutstandingRow,
  customerAccountCodesMatch,
  hydrateOutstandingInvoices,
  resolveCustomerAccountCode,
  resolveOutstandingInvoiceCustomerCode,
  toNumber,
} from "./outstanding.js";
import {
  RECEIPT_DATASET_KEY,
  normalizeReceiptDataset,
} from "./receiptRegister.js";
import { mergeSalesSnapshots } from "./salesHistory.js";
import {
  buildPaymentSettlementLedger,
  missingReferencedSalesVouchers,
  pickFullMissingReferencedSales,
} from "./paymentBehavior.js";
import {
  createSalesCoverageCollector,
  detectSalesCoverageGaps,
  isSalesCoverageGapDate,
  summarizeSalesCoverageGaps,
} from "./salesCoverage.js";
import {
  OUTSTANDING_RECONCILE_KEY,
  buildOutstandingReconcileRow,
  classifyOutstandingBillMismatch,
  emptyOutstandingReconcileDataset,
  normalizeBillRef,
  normalizeOutstandingReconcileDataset,
  sortOutstandingBillMismatches,
  sortOutstandingReconcileRows,
  summarizeOutstandingBillMismatches,
  summarizeOutstandingReconcileRows,
} from "./outstandingReconcile.js";
import { isMissingRpcError } from "./salesmanIdentityMatch.js";

const SALES_PAGE_SIZE = 1000;
const MISSING_VOUCHER_CHUNK = 80;
// import_batch_id is required so mergeSalesSnapshots can keep same-signature lines
// that share one active batch (customer-history already selects it).
const SALES_SELECT = "id,import_batch_id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,salesman_name,category,item_code,item_name,quantity,sales_amount";

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * Same as Payment Settlement history: when a CN names a voucher missing from
 * active_sales, pull the full invoice from sales_raw. Without this, residual
 * CN-mirror sales understate the bill and a real receipt (1258C 176,000 on
 * NFD/107) invents a false −176k Difference on Outstanding Compare.
 */
async function attachMissingReferencedSalesFromRaw(admin, customerCodes, transactions) {
  const source = Array.isArray(transactions) ? transactions : [];
  const missing = missingReferencedSalesVouchers(source);
  if (!missing.length) return source;

  const codeList = [...new Set(
    (Array.isArray(customerCodes) ? customerCodes : [])
      .map((code) => normalizeCode(code))
      .filter(Boolean),
  )];
  const historyRows = [];
  try {
    async function fetchChunk(chunk, { filterCustomer }) {
      let from = 0;
      const out = [];
      while (true) {
        let query = admin
          .from("sales_raw")
          .select(SALES_SELECT)
          .in("voucher_number", chunk)
          .order("id", { ascending: true })
          .range(from, from + SALES_PAGE_SIZE - 1);
        if (filterCustomer) {
          if (codeList.length === 1) {
            query = query.eq("customer_code", codeList[0]);
          } else if (codeList.length > 1) {
            query = query.in("customer_code", codeList);
          }
        }
        const { data, error } = await query;
        if (error) {
          if (isMissingTableError(error)) return null;
          throw error;
        }
        out.push(...(data || []));
        if (!data || data.length < SALES_PAGE_SIZE) break;
        from += SALES_PAGE_SIZE;
      }
      return out;
    }

    for (const chunk of chunkList(missing, MISSING_VOUCHER_CHUNK)) {
      const scoped = await fetchChunk(chunk, { filterCustomer: true });
      if (scoped == null) return source;
      historyRows.push(...scoped);
      const found = new Set(
        scoped
          .map((row) => String(row?.voucher_number || "").trim().toUpperCase())
          .filter(Boolean),
      );
      const stillMissing = chunk.filter(
        (voucher) => !found.has(String(voucher || "").trim().toUpperCase()),
      );
      if (stillMissing.length) {
        const unscoped = await fetchChunk(stillMissing, { filterCustomer: false });
        if (unscoped == null) return source;
        historyRows.push(...unscoped);
      }
    }
  } catch (error) {
    if (isMissingTableError(error)) return source;
    throw error;
  }

  const extra = pickFullMissingReferencedSales(source, historyRows);
  if (!extra.length) return source;
  return mergeSalesSnapshots([...source, ...extra]);
}

function parseJson(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function isMissingTableError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || message.includes("could not find the table")
    || (message.includes("relation") && message.includes("does not exist"));
}

async function readSettingJson(admin, key) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  return parseJson(data?.setting_value);
}

/** Outstanding upload grouped by customer so the scan never rescans the whole dataset per customer. */
export function indexOutstandingByCustomer(dataset) {
  const invoicesByCode = new Map();
  hydrateOutstandingInvoices(dataset).forEach((invoice) => {
    const code = normalizeCode(resolveOutstandingInvoiceCustomerCode(invoice));
    if (!code) return;
    if (!invoicesByCode.has(code)) invoicesByCode.set(code, []);
    invoicesByCode.get(code).push(invoice);
  });

  const customersByCode = new Map();
  (Array.isArray(dataset?.rows) ? dataset.rows : []).forEach((rawRow) => {
    const row = buildOutstandingRow(rawRow);
    const code = normalizeCode(resolveOutstandingInvoiceCustomerCode({
      customer_code: row.customer_code,
      customer_name: row.customer_name,
    }));
    if (!code) return;
    customersByCode.set(code, row);
  });

  return { invoicesByCode, customersByCode };
}

/** Bill lines for a sales account, including 1035 bills stored on 1035C. Skip the empty synthetic total when real refs exist. */
export function outstandingInvoicesForAccount(invoicesByCode, code) {
  const target = normalizeCode(code);
  const gathered = [];
  invoicesByCode.forEach((invoices, key) => {
    if (key === target || customerAccountCodesMatch(key, target)) {
      gathered.push(...(Array.isArray(invoices) ? invoices : []));
    }
  });
  const withRefs = gathered.filter((invoice) => String(invoice?.ref_no || "").trim());
  return withRefs.length ? withRefs : gathered;
}

/** Receipt register grouped by customer code (unmatched rows are keyed by their parsed code). */
export function indexReceiptsByCustomer(dataset) {
  const byCode = new Map();
  (Array.isArray(dataset?.rows) ? dataset.rows : []).forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    if (!code) return;
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(row);
  });
  return byCode;
}

/**
 * Group 1171 / 1171C so reconcile matches Payment Settlement history, which already
 * merges related account codes for sales and receipts.
 */
export function reconcileAccountGroupKey(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return "";
  const digitLetter = normalized.match(/^(\d{3,6})([A-Z])$/);
  if (digitLetter) return digitLetter[1];
  const account = normalizeCode(resolveCustomerAccountCode(normalized));
  const accountDigitLetter = account.match(/^(\d{3,6})([A-Z])$/);
  if (accountDigitLetter) return accountDigitLetter[1];
  return account || normalized;
}

/** Receipts for this account, including related codes (1171 + 1171C). */
export function receiptsForAccount(receiptsByCode, code) {
  const target = normalizeCode(code);
  if (!target || !(receiptsByCode instanceof Map)) return [];
  const gathered = [];
  receiptsByCode.forEach((rows, key) => {
    if (key === target || customerAccountCodesMatch(key, target)) {
      gathered.push(...(Array.isArray(rows) ? rows : []));
    }
  });
  return gathered;
}

/** Prefer the outstanding-upload code, then the longer variant (1171C over 1171). */
export function preferredReconcileCustomerCode(codes = [], customersByCode = new Map()) {
  const list = [...new Set((Array.isArray(codes) ? codes : []).map(normalizeCode).filter(Boolean))];
  if (!list.length) return "";
  const onOutstanding = list.find((code) => customersByCode.has(code));
  if (onOutstanding) return onOutstanding;
  return [...list].sort((left, right) => right.length - left.length || left.localeCompare(right))[0];
}

async function readHistoryPage(admin, { useOffset, from, cursor }) {
  if (!useOffset && typeof admin?.rpc === "function") {
    const { data, error } = await admin.rpc("active_sales_history_page", {
      after_customer: cursor ? (cursor.customer_code ?? null) : null,
      after_date: cursor ? (cursor.transaction_date ?? null) : null,
      after_id: cursor ? (cursor.id ?? null) : null,
      page_limit: SALES_PAGE_SIZE,
    });
    if (!error) return { rows: data || [], useOffset: false };
    if (!isMissingRpcError(error)) {
      if (isMissingTableError(error)) return { rows: [], done: true, useOffset: false };
      throw error;
    }
  }

  const { data, error } = await admin
    .from("active_sales")
    .select(SALES_SELECT)
    .order("customer_code", { ascending: true })
    .order("transaction_date", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + SALES_PAGE_SIZE - 1);
  if (error) {
    if (isMissingTableError(error)) return { rows: [], done: true, useOffset: true };
    throw error;
  }
  return { rows: data || [], useOffset: true };
}

/**
 * Streams the active sales snapshot ordered by customer so each customer's history is handed
 * over once and released before the next one. Keeps memory flat over the whole view.
 * Prefers a keyset page so each call stops after one page. Falls back to offset pages when
 * active_sales_history_page is not deployed yet.
 */
export async function forEachCustomerSalesHistory(admin, onCustomer) {
  let from = 0;
  let cursor = null;
  let useOffset = false;
  let currentCode = "";
  let buffer = [];

  while (true) {
    const page = await readHistoryPage(admin, { useOffset, from, cursor });
    useOffset = page.useOffset;
    if (page.done) return;

    const rows = page.rows || [];
    for (const row of rows) {
      const code = normalizeCode(row.customer_code);
      if (code !== currentCode) {
        if (currentCode && buffer.length) await onCustomer(currentCode, buffer);
        currentCode = code;
        buffer = [];
      }
      buffer.push(row);
    }

    if (rows.length < SALES_PAGE_SIZE) break;
    if (useOffset) from += SALES_PAGE_SIZE;
    else cursor = rows[rows.length - 1];
  }

  if (currentCode && buffer.length) await onCustomer(currentCode, buffer);
}

/**
 * Precomputes Tally vs SFA outstanding for every customer and keeps only the difference rows.
 * Runs on upload so the report screen and the email read a saved dataset instead of
 * recomputing every customer ledger in the browser.
 */
export async function buildOutstandingReconcileDataset(admin, { trigger = "manual" } = {}) {
  const outstandingDataset = await readSettingJson(admin, OUTSTANDING_DATASET_KEY);
  const receiptDataset = normalizeReceiptDataset(await readSettingJson(admin, RECEIPT_DATASET_KEY));
  const { invoicesByCode, customersByCode } = indexOutstandingByCustomer(outstandingDataset);
  const receiptsByCode = indexReceiptsByCustomer(receiptDataset);

  const rows = [];
  const seenCodes = new Set();
  // Ref → customers that own it in sales, so a bill billed to the wrong customer is visible.
  const voucherOwners = new Map();
  const pendingMismatches = [];
  // Per-day salesman counts, so a date wiped by a partial upload is visible.
  const coverage = createSalesCoverageCollector();
  let scannedCount = 0;
  let failedCount = 0;

  function evaluate(code, transactions) {
    const outstandingCustomer = customersByCode.get(code)
      || [...customersByCode.entries()].find(([key]) => customerAccountCodesMatch(key, code))?.[1]
      || null;
    const reportCode = normalizeCode(outstandingCustomer?.customer_code) || normalizeCode(code);
    const outstandingInvoices = outstandingInvoicesForAccount(invoicesByCode, reportCode);
    const receipts = receiptsForAccount(receiptsByCode, reportCode);

    transactions.forEach((entry) => {
      const ref = normalizeBillRef(entry.voucher_number);
      if (!ref) return;
      if (!voucherOwners.has(ref)) voucherOwners.set(ref, new Set());
      voucherOwners.get(ref).add(reportCode);
    });

    const ledger = buildPaymentSettlementLedger({
      transactions,
      receipts,
      outstandingCustomer,
      outstandingInvoices,
    });
    const totals = ledger.outstandingCompareTotals || {};
    const tallyOutstanding = outstandingCustomer
      ? toNumber(outstandingCustomer.total_outstanding)
      : toNumber(totals.tally_open);

    const customerName = outstandingCustomer?.customer_name
      || transactions.find((entry) => entry.customer_name)?.customer_name
      || "";
    const salesmanName = outstandingCustomer?.salesman
      || outstandingInvoices.find((invoice) => invoice.salesman)?.salesman
      || "";

    const reversedRefs = new Set(
      (ledger.reversedInvoices || []).map((invoice) => normalizeBillRef(invoice.voucher_number)),
    );
    const realInvoices = (ledger.invoices || []).filter((invoice) => invoice.open_source !== "outstanding");

    (ledger.invoices || [])
      .filter((invoice) => invoice.open_source === "outstanding")
      .forEach((invoice) => {
        const billRef = normalizeBillRef(invoice.voucher_number);
        pendingMismatches.push({
          customer_code: reportCode,
          customer_name: customerName,
          salesman_name: salesmanName,
          bill_ref: String(invoice.voucher_number || ""),
          bill_date: String(invoice.invoice_date || ""),
          pending_amount: toNumber(invoice.amount_incl_vat),
          invoice_days: Number(invoice.open_days || 0),
          reversed_in_sfa: reversedRefs.has(billRef),
          same_amount_vouchers: realInvoices
            .filter((row) => Math.abs(toNumber(row.amount_incl_vat) - toNumber(invoice.amount_incl_vat)) <= 0.02)
            .map((row) => `${row.voucher_number} ${row.invoice_date}`),
        });
      });

    const row = buildOutstandingReconcileRow({
      customer: {
        customer_code: reportCode,
        customer_name: customerName,
        salesman_name: salesmanName,
      },
      totals,
      tallyOutstanding,
    });

    if (row.has_difference) rows.push(row);
  }

  let groupKey = "";
  let groupCodes = [];
  let groupSales = [];

  async function flushSalesGroup() {
    if (!groupCodes.length) return;
    const preferred = preferredReconcileCustomerCode(groupCodes, customersByCode);
    scannedCount += 1;
    groupCodes.forEach((code) => seenCodes.add(code));
    try {
      const merged = mergeSalesSnapshots(groupSales);
      const withMissingSales = await attachMissingReferencedSalesFromRaw(
        admin,
        groupCodes,
        merged,
      );
      withMissingSales.forEach((row) => coverage.add(row));
      evaluate(preferred, withMissingSales);
    } catch (error) {
      failedCount += 1;
      console.error(`Outstanding reconcile failed for ${preferred}:`, error);
    }
    groupKey = "";
    groupCodes = [];
    groupSales = [];
  }

  await forEachCustomerSalesHistory(admin, async (code, salesRows) => {
    const key = reconcileAccountGroupKey(code) || normalizeCode(code);
    if (groupKey && key !== groupKey) await flushSalesGroup();
    groupKey = key;
    if (!groupCodes.includes(normalizeCode(code))) groupCodes.push(normalizeCode(code));
    groupSales.push(...(Array.isArray(salesRows) ? salesRows : []));
  });
  await flushSalesGroup();

  // Customers on the Tally upload with no sales history still show up as a full difference.
  for (const code of customersByCode.keys()) {
    const alreadySeen = [...seenCodes].some(
      (seen) => seen === code || customerAccountCodesMatch(seen, code),
    );
    if (alreadySeen) continue;
    scannedCount += 1;
    try {
      evaluate(code, []);
    } catch (error) {
      failedCount += 1;
      console.error(`Outstanding reconcile failed for ${code}:`, error);
    }
  }

  const sortedRows = sortOutstandingReconcileRows(rows);
  const coverageGaps = detectSalesCoverageGaps(coverage.days());

  // Owners are only complete after the whole scan, so classify at the end.
  const mismatchRows = sortOutstandingBillMismatches(pendingMismatches.map((entry) => {
    const refOwners = [...(voucherOwners.get(normalizeBillRef(entry.bill_ref)) || [])];
    const { mismatch_type: mismatchType, note } = classifyOutstandingBillMismatch({
      customerCode: entry.customer_code,
      billRef: entry.bill_ref,
      refOwners,
      reversedInSfa: entry.reversed_in_sfa,
      salesDayIncomplete: isSalesCoverageGapDate(coverageGaps, entry.bill_date),
    });
    return {
      customer_code: entry.customer_code,
      customer_name: entry.customer_name,
      salesman_name: entry.salesman_name,
      bill_ref: entry.bill_ref,
      bill_date: entry.bill_date,
      pending_amount: entry.pending_amount,
      invoice_days: entry.invoice_days,
      mismatch_type: mismatchType,
      note,
      ref_owners: refOwners,
      same_amount_vouchers: entry.same_amount_vouchers,
    };
  }));

  return {
    builtAt: new Date().toISOString(),
    trigger: String(trigger || "manual"),
    scannedCount,
    failedCount,
    outstandingUploadedAt: String(outstandingDataset?.uploadedAt || ""),
    receiptUploadedAt: String(receiptDataset?.uploadedAt || ""),
    rows: sortedRows,
    summary: summarizeOutstandingReconcileRows(sortedRows),
    mismatchRows,
    mismatchSummary: summarizeOutstandingBillMismatches(mismatchRows),
    coverageGaps,
    coverageSummary: summarizeSalesCoverageGaps(coverageGaps),
  };
}

export async function saveOutstandingReconcileDataset(admin, dataset) {
  const { error } = await admin
    .from("system_settings")
    .upsert({
      setting_key: OUTSTANDING_RECONCILE_KEY,
      setting_value: JSON.stringify(dataset),
    }, { onConflict: "setting_key" });
  if (error) throw error;
  return dataset;
}

export async function readOutstandingReconcileDataset(admin) {
  const raw = await readSettingJson(admin, OUTSTANDING_RECONCILE_KEY);
  if (!raw) return emptyOutstandingReconcileDataset();
  return normalizeOutstandingReconcileDataset(raw);
}

export async function rebuildOutstandingReconcileDataset(admin, { trigger = "manual" } = {}) {
  const dataset = await buildOutstandingReconcileDataset(admin, { trigger });
  await saveOutstandingReconcileDataset(admin, dataset);
  return dataset;
}
