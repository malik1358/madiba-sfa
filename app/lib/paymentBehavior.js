import {
  parseOutstandingSheetDate,
  resolveInvoiceDays,
  resolveOverdueDaysFromDueDate,
  toNumber,
} from "./outstanding.js";
import { VAT_RATE, amountInclVatFromExcl, vatRateForProduct } from "./regionalPricing.js";
import {
  HISTORIC_PERFORMANCE_MONTHS,
  ksaMonthKey,
  shiftMonthKey,
} from "./monthlyPerformanceMonths.js";
import { getKsaDateString } from "./workdayActivity.js";
import { isPaymentVoucherType } from "./receiptRegister.js";
import { OUTSTANDING_RECONCILE_TOLERANCE } from "./outstandingReconcile.js";
import { settlementSalesBillDelta } from "./settlementOpenDelta.js";

export const HISTORIC_PERFORMANCE_SHORT_LABEL = `${HISTORIC_PERFORMANCE_MONTHS}m`;
export const HISTORIC_PERFORMANCE_PERIOD_LABEL = `Last ${HISTORIC_PERFORMANCE_MONTHS} months`;

function dateOnly(value) {
  return parseOutstandingSheetDate(value) || String(value || "").slice(0, 10);
}

function isoDaysBetween(laterIso, earlierIso) {
  const offset = isoDayOffset(earlierIso, laterIso);
  if (offset == null) return null;
  return Math.max(0, offset);
}

/** Signed day gap from `fromIso` → `toIso` (negative when toIso is earlier). */
function isoDayOffset(fromIso, toIso) {
  const from = dateOnly(fromIso);
  const to = dateOnly(toIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.round((toMs - fromMs) / 86400000);
}

function roundDays(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number);
}

function median(values) {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

/** Same-day / next-day full CNs reverse immediately; exact item+qty mirrors reverse on any later date. */
export const IMMEDIATE_REVERSAL_MAX_DAYS = 1;
/**
 * A leftover named credit note may void an exact later mirror this many days
 * after the note. The next day stays a live reissue (customer 1224, sale 2397).
 * Customer 1009: credit note 127 voids sale 2446 four days later.
 */
export const LEFTOVER_FORWARD_MIRROR_MAX_DAYS = 7;
/** Two amounts count as the same bill (exact Payment↔Purchase, compare). Not a reason to drop money. */
const AMOUNT_TOLERANCE = 0.02;
/**
 * Tally refund Payments on a reversed sale can be up to SAR 1 short of the
 * collection (1020C: P-1061 1,661 vs receipt 378 / invoice 2214 at 1,661.75).
 */
const REVERSAL_REFUND_TOLERANCE = 1;
/** Float noise only. A posted halala (0.01) is real money and must still settle. */
const SETTLEMENT_DUST = 0.0000005;

/**
 * Half-up to the halala. Invoice VAT is excl × 1.15, so a raw total can be a
 * halala away from the sum of voucher amounts rounded first (customer 1073:
 * 59,119.48 vs 59,119.49). The nudge keeps 86,362.50 × 1.15 at 99,316.88
 * instead of the binary value 99,316.874999 falling to 99,316.87.
 */
function roundMoney(value) {
  const number = toNumber(value);
  if (!Number.isFinite(number)) return 0;
  const sign = number < 0 ? -1 : 1;
  return Math.round((number * sign + 1e-8) * 100) / 100 * sign;
}

function sumMoney(values) {
  const cents = (Array.isArray(values) ? values : []).reduce(
    (total, value) => total + Math.round(roundMoney(value) * 100),
    0,
  );
  return cents / 100;
}

function hasSettlementAmount(amount) {
  return Math.abs(toNumber(amount)) > SETTLEMENT_DUST;
}

function invoiceKey(invoiceDate, voucherNumber) {
  return `${dateOnly(invoiceDate)}::${String(voucherNumber || "").trim()}`;
}

/**
 * Cash sales vouchers (RC / DC / JC / …): region letter(s) + C in the voucher
 * type/prefix (before /). Credit-style codes like CNFD / CN / RNFD are excluded.
 */
export function isCashSalesVoucher(voucherNumber = "") {
  const raw = String(voucherNumber || "").trim().toUpperCase();
  if (!raw) return false;
  if (
    /^(CN|SR)([\s\/-]|$)/.test(raw)
    || /\bCN\b/.test(raw)
    || raw.includes("CREDIT NOTE")
    || raw.includes("SALES RETURN")
  ) {
    return false;
  }
  const prefix = (raw.split(/[\/\-\s]/)[0] || raw).replace(/[^A-Z0-9]/g, "");
  // RC, DC, JC, C, RC100 — not CNFD / NFD / RNFD.
  return /^[A-Z]{0,2}C\d*$/.test(prefix);
}

/** Voucher type such as RIYADH CASH SALES or CASH SALES NON FOOD DIVISION. */
export function isCashSalesVoucherType(voucherType = "") {
  return String(voucherType || "").toUpperCase().includes("CASH");
}

/**
 * Left out of avg days only. FIFO Paid/Open is unchanged.
 * RC/DC/JC, a CASH voucher type (CNFD cash sales, Riyadh/Dammam cash), or a
 * voucher already marked from sales history.
 */
export function isExcludedFromAvgDays(row = {}, cashRefs = null) {
  if (row?.exclude_from_avg_days || row?.is_cash) return true;
  if (isCashSalesVoucherType(row?.voucher_type)) return true;
  const ref = String(row?.ref_no || row?.voucher_number || "").trim();
  if (isCashSalesVoucher(ref)) return true;
  const key = String(ref || "").trim().toUpperCase().replace(/\s+/g, "");
  return Boolean(key && cashRefs?.has?.(key));
}

function normalizeRef(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Tally sometimes writes the same voucher as BR/2/NFD/425 on a credit-note
 * Ref. No. while sales store BR2/NFD/425 (no slash after the letter prefix).
 * Keep both forms so named CN matching does not miss the real bill.
 * Also bridge compact PREFIX123 ↔ PREFIX/123 (customer 1171C CN 498/499
 * Ref NFD1534 / NFD1533 vs sales NFD/1534 / NFD/1533).
 */
export function voucherRefAliases(value) {
  const raw = normalizeRef(value);
  if (!raw) return [];
  const aliases = new Set([raw]);
  // BR/2/NFD/425 → BR2/NFD/425
  aliases.add(raw.replace(/([A-Z]+)\/(\d+)\//g, "$1$2/"));
  // BR2/NFD/425 → BR/2/NFD/425
  aliases.add(raw.replace(/([A-Z]+)(\d+)\//g, "$1/$2/"));
  // NFD/1533 → NFD1533
  if (/^[A-Z]+\/\d+$/.test(raw)) {
    aliases.add(raw.replace("/", ""));
  }
  // NFD1533 → NFD/1533
  if (/^[A-Z]+\d+$/.test(raw)) {
    aliases.add(raw.replace(/^([A-Z]+)(\d+)$/, "$1/$2"));
  }
  return [...aliases].filter(Boolean);
}

/**
 * Split a credit-note Ref. No. into invoice vouchers.
 * Tally often packs two same-day voids as `NFD/1341-1340` (customer 1424 CN 447).
 * Comma/semicolon lists are also accepted. A single voucher is returned as-is.
 * Each chunk also expands BR/2 ↔ BR2 style aliases.
 */
export function parseCreditNoteReferences(reference = "") {
  const raw = normalizeRef(reference);
  if (!raw) return [];

  const chunks = raw.split(/[,;&]+/).map((part) => part.trim()).filter(Boolean);
  const out = [];
  for (const chunk of chunks) {
    // PREFIX/123-456 → PREFIX/123 + PREFIX/456 (not PREFIX/123-456 as one id).
    const ranged = chunk.match(/^([A-Z0-9]*\/)(\d+(?:-\d+)+)$/i);
    if (ranged) {
      const prefix = ranged[1].toUpperCase();
      for (const num of ranged[2].split("-")) {
        if (num) out.push(...voucherRefAliases(`${prefix}${num}`));
      }
      continue;
    }
    out.push(...voucherRefAliases(chunk));
  }
  return [...new Set(out.filter(Boolean))];
}

function amountsMatch(left, right, tolerance = AMOUNT_TOLERANCE) {
  return Math.abs(toNumber(left) - toNumber(right)) <= tolerance;
}

function receiptEventKey(date, vchNo) {
  return `${dateOnly(date)}::${String(vchNo || "").trim()}`;
}

/**
 * When a sale is immediately reversed by CN, a same-amount collection on that
 * bill and a near-amount Payment refund must not settle other open invoices.
 * Pair them to the reversed voucher (1020C: receipt 378 + P-1061 → 2214).
 * A same-amount collection with **no** Payment refund is real AR cash — leave
 * it in FIFO (1424: JV/Coll/2026/0411 settles twin DC/005, not voided DNFD/038).
 */
export function pairRefundsForReversedSales(reversals = [], receipts = []) {
  const cashRows = buildSortedReceipts(receipts);
  const usedReceipt = new Set();
  const usedPayment = new Set();
  const cancelledReceiptKeys = new Set();
  const refundedPaymentKeys = new Set();
  const refundMatches = [];

  const sortedReversals = [...(Array.isArray(reversals) ? reversals : [])].sort((left, right) => {
    const byDate = String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    if (byDate !== 0) return byDate;
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  for (const reversal of sortedReversals) {
    const invoiceAmount = toNumber(reversal.amount_incl_vat);
    const invoiceDate = dateOnly(reversal.invoice_date);
    const cnDate = dateOnly(reversal.credit_note_date);
    if (!invoiceDate || !cnDate || invoiceAmount <= AMOUNT_TOLERANCE) continue;

    let bestReceiptIndex = -1;
    let bestReceiptGap = Infinity;
    cashRows.forEach((row, index) => {
      if (usedReceipt.has(index)) return;
      if (!(toNumber(row.amount) > 0)) return;
      if (receiptSettlementKind(row) !== "receipt") return;
      if (!amountsMatch(row.amount, invoiceAmount)) return;
      if (row.receipt_date < invoiceDate || row.receipt_date > cnDate) return;
      const dayGap = Math.abs(isoDayOffset(row.receipt_date, invoiceDate) ?? 9999);
      if (dayGap < bestReceiptGap) {
        bestReceiptGap = dayGap;
        bestReceiptIndex = index;
      }
    });

    const receiptRow = bestReceiptIndex >= 0 ? cashRows[bestReceiptIndex] : null;
    const targetAmount = receiptRow ? toNumber(receiptRow.amount) : invoiceAmount;

    let bestPaymentIndex = -1;
    let bestPaymentGap = Infinity;
    cashRows.forEach((row, index) => {
      if (usedPayment.has(index)) return;
      if (receiptSettlementKind(row) !== "payment") return;
      const payAmt = Math.abs(toNumber(row.amount));
      if (
        !amountsMatch(payAmt, targetAmount, REVERSAL_REFUND_TOLERANCE)
        && !amountsMatch(payAmt, invoiceAmount, REVERSAL_REFUND_TOLERANCE)
      ) return;
      if (row.receipt_date < invoiceDate || row.receipt_date > cnDate) return;
      const dayGap = Math.abs(isoDayOffset(row.receipt_date, cnDate) ?? 9999);
      if (dayGap < bestPaymentGap) {
        bestPaymentGap = dayGap;
        bestPaymentIndex = index;
      }
    });

    // Need the Payment refund to treat this as a voided collection cycle.
    // Without it the receipt is ordinary cash and must settle open sales.
    if (bestPaymentIndex < 0) continue;

    if (bestReceiptIndex >= 0) {
      usedReceipt.add(bestReceiptIndex);
      cancelledReceiptKeys.add(receiptEventKey(receiptRow.receipt_date, receiptRow.vch_no));
    }
    const paymentRow = cashRows[bestPaymentIndex];
    usedPayment.add(bestPaymentIndex);
    refundedPaymentKeys.add(receiptEventKey(paymentRow.receipt_date, paymentRow.vch_no));
    refundMatches.push({
      invoice_date: invoiceDate,
      invoice_voucher: String(reversal.voucher_number || "").trim(),
      credit_note_date: cnDate,
      credit_note_voucher: String(reversal.credit_note_voucher || "").trim(),
      receipt_date: receiptRow ? receiptRow.receipt_date : "",
      receipt_voucher: receiptRow ? String(receiptRow.vch_no || "").trim() : "",
      receipt_amount: receiptRow ? toNumber(receiptRow.amount) : 0,
      payment_date: paymentRow.receipt_date,
      payment_voucher: String(paymentRow.vch_no || "").trim(),
      amount: Math.abs(toNumber(paymentRow.amount)),
      status: "Refund",
    });
  }

  return { cancelledReceiptKeys, refundedPaymentKeys, refundMatches };
}

function lineVatInclAmount(row, amountExclVat) {
  const vatRate = vatRateForProduct({
    category: row?.category,
    item_name: row?.item_name,
    item_code: row?.item_code,
  });
  return amountInclVatFromExcl(amountExclVat, vatRate);
}

/** Stable line fingerprint for cross-matching CN ↔ invoice within ±1 day. */
function lineItemFingerprint(row = {}) {
  const code = normalizeRef(row.item_code || row.item_name || "");
  if (!code) return "";
  const qty = Math.abs(toNumber(row.quantity));
  const amount = Math.abs(toNumber(row.sales_amount));
  return `${code}|${qty.toFixed(3)}|${amount.toFixed(2)}`;
}

function pushItemFingerprint(target, row) {
  const code = normalizeRef(row?.item_code || row?.item_name || "");
  const fingerprint = lineItemFingerprint(row);
  if (!Array.isArray(target.items)) target.items = [];
  if (!Array.isArray(target.item_codes)) target.item_codes = [];
  if (fingerprint) target.items.push(fingerprint);
  if (code) target.item_codes.push(code);
}

function itemOverlapCount(leftItems = [], rightItems = []) {
  const right = new Map();
  (Array.isArray(rightItems) ? rightItems : []).forEach((key) => {
    right.set(key, (right.get(key) || 0) + 1);
  });
  let overlap = 0;
  (Array.isArray(leftItems) ? leftItems : []).forEach((key) => {
    const available = right.get(key) || 0;
    if (available <= 0) return;
    overlap += 1;
    right.set(key, available - 1);
  });
  return overlap;
}

/** Multiset equality for fingerprint lists (order-independent). */
function fingerprintMultisetsEqual(leftItems = [], rightItems = []) {
  const left = Array.isArray(leftItems) ? leftItems.filter(Boolean) : [];
  const right = Array.isArray(rightItems) ? rightItems.filter(Boolean) : [];
  if (left.length === 0 || right.length === 0) return false;
  if (left.length !== right.length) return false;
  return itemOverlapCount(left, right) === left.length;
}

/** code|qty only — ignores line amount so CN sign/abs differences still match. */
function itemQtyFingerprints(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((fingerprint) => {
      const parts = String(fingerprint || "").split("|");
      if (parts.length < 2) return "";
      return `${parts[0]}|${parts[1]}`;
    })
    .filter(Boolean);
}

/**
 * True when both vouchers share the same item codes and quantities
 * (full mirror return / reissue cancel), regardless of line-amount sign.
 */
export function itemsAndQtyExactlyMatch(leftItems = [], rightItems = []) {
  return fingerprintMultisetsEqual(
    itemQtyFingerprints(leftItems),
    itemQtyFingerprints(rightItems),
  );
}

function itemCodeOverlapCount(leftCodes = [], rightCodes = []) {
  const right = new Map();
  (Array.isArray(rightCodes) ? rightCodes : []).forEach((code) => {
    const key = normalizeRef(code);
    if (!key) return;
    right.set(key, (right.get(key) || 0) + 1);
  });
  let overlap = 0;
  (Array.isArray(leftCodes) ? leftCodes : []).forEach((code) => {
    const key = normalizeRef(code);
    if (!key) return;
    const available = right.get(key) || 0;
    if (available <= 0) return;
    overlap += 1;
    right.set(key, available - 1);
  });
  return overlap;
}

/** Credit notes / sales returns: typed voucher, CN/SR voucher codes, or negative amount/qty. */
export function isCreditNoteTransaction(row = {}) {
  const type = String(row?.voucher_type || "").trim().toUpperCase();
  if (
    type.includes("CREDIT NOTE")
    || type.includes("CREDITNOTE")
    || type === "CN"
    || type.includes("SALES RETURN")
    || /\bSR\b/.test(type)
    || type.includes("RETURN")
  ) {
    return true;
  }

  const voucher = String(row?.voucher_number || "").trim().toUpperCase();
  const reference = String(row?.reference || "").trim().toUpperCase();
  const haystack = `${voucher} ${reference}`.trim();
  // Common Tally-style codes: CN/149, SR-12, CN 88 — even when amount is stored positive.
  if (
    /^(CN|SR)([\s\/-]|$)/.test(voucher)
    || /\b(CN|SR)\b/.test(haystack)
    || haystack.includes("CREDIT NOTE")
    || haystack.includes("SALES RETURN")
  ) {
    return true;
  }

  if (toNumber(row?.sales_amount) < 0) return true;
  if (toNumber(row?.quantity) < 0) return true;
  return false;
}

function sortVoucherRows(rows) {
  return [...rows].sort((left, right) => {
    const leftDate = left.invoice_date || left.credit_date || "";
    const rightDate = right.invoice_date || right.credit_date || "";
    if (leftDate !== rightDate) return String(leftDate).localeCompare(String(rightDate));
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });
}

/**
 * Collapse sales history lines into invoice-level rows (voucher + date).
 * Sales amounts are exclusive of VAT; receipts are inclusive, so each line is
 * grossed up at 15% unless it is a catalog gloves product. Building-material
 * safety gloves stay at 15%.
 */
export function buildSalesInvoices(transactions = []) {
  const map = new Map();

  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (isCreditNoteTransaction(row)) return;
    const invoiceDate = dateOnly(row?.transaction_date);
    if (!invoiceDate) return;
    const amountExclVat = toNumber(row?.sales_amount);
    if (amountExclVat <= 0) return;

    const amountInclVat = lineVatInclAmount(row, amountExclVat);
    const voucherNumber = String(row?.voucher_number || "").trim();
    const reference = String(row?.reference || "").trim();
    // Keep voucher identity on voucher_number; do not promote reference into it
    // when both exist (sale NFD/1173 references CN 396).
    const voucher = voucherNumber || reference;
    const voucherType = String(row?.voucher_type || "").trim();
    const lineExcluded = isCashSalesVoucher(voucher) || isCashSalesVoucherType(voucherType);
    const key = `${invoiceDate}::${voucher || "NO-VOUCHER"}`;
    const current = map.get(key) || {
      invoice_date: invoiceDate,
      voucher_number: voucher,
      voucher_type: voucherType,
      reference: "",
      amount_excl_vat: 0,
      amount: 0,
      remaining: 0,
      exclude_from_avg_days: lineExcluded,
      items: [],
      item_codes: [],
    };
    current.amount_excl_vat += amountExclVat;
    current.amount += amountInclVat;
    current.remaining = current.amount;
    current.exclude_from_avg_days = current.exclude_from_avg_days && lineExcluded;
    if (voucherType && !current.voucher_type) current.voucher_type = voucherType;
    if (voucherNumber && reference && !current.reference) current.reference = reference;
    pushItemFingerprint(current, row);
    map.set(key, current);
  });

  return sortVoucherRows([...map.values()].map(roundVoucherMoney));
}

/**
 * Collapse credit-note / sales-return lines into vouchers (absolute amounts, VAT-incl).
 * Detects negative sales amounts and Credit Note / Sales Return voucher types
 * (even when the Excel amount is stored as a positive figure).
 */
export function buildCreditNotes(transactions = []) {
  const map = new Map();

  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (!isCreditNoteTransaction(row)) return;
    const creditDate = dateOnly(row?.transaction_date);
    if (!creditDate) return;
    const rawAmount = toNumber(row?.sales_amount);
    if (rawAmount === 0) return;
    const absExcl = Math.abs(rawAmount);

    const amountInclVat = lineVatInclAmount(row, absExcl);
    const voucher = String(row?.voucher_number || row?.reference || "").trim();
    const reference = String(row?.reference || "").trim();
    const voucherType = String(row?.voucher_type || "").trim();
    const key = `${creditDate}::${voucher || "NO-VOUCHER"}`;
    const current = map.get(key) || {
      credit_date: creditDate,
      voucher_number: voucher,
      reference,
      voucher_type: voucherType,
      kind: classifyCreditNoteKind(voucherType, voucher),
      amount_excl_vat: 0,
      amount: 0,
      remaining: 0,
      items: [],
      item_codes: [],
    };
    current.amount_excl_vat += absExcl;
    current.amount += amountInclVat;
    current.remaining = current.amount;
    pushItemFingerprint(current, row);
    if (reference && !current.reference) current.reference = reference;
    if (voucherType && !current.voucher_type) {
      current.voucher_type = voucherType;
      current.kind = classifyCreditNoteKind(voucherType, voucher);
    }
    map.set(key, current);
  });

  return sortVoucherRows([...map.values()].map(roundVoucherMoney));
}

function roundVoucherMoney(voucher) {
  const amount = roundMoney(voucher.amount);
  return { ...voucher, amount, remaining: amount };
}

export function classifyCreditNoteKind(voucherType = "", voucherNumber = "") {
  const haystack = `${voucherType} ${voucherNumber}`.toUpperCase();
  if (/\bSR\b/.test(haystack) || haystack.includes("SALES RETURN") || haystack.includes("RETURN")) {
    return "Sales Return";
  }
  if (/\bCN\b/.test(haystack) || haystack.includes("CREDIT")) {
    return "Credit Note";
  }
  return "Credit Note / Return";
}

/**
 * Guess a sales voucher type for a synthesized missing invoice from its prefix.
 * Jeddah credit uses JNFD (same series as Tally order allocation).
 */
function syntheticSalesVoucherType(voucherNumber = "") {
  const raw = String(voucherNumber || "").trim().toUpperCase();
  if (raw.startsWith("JNFD/") || raw.startsWith("JC/")) return "SALES-NON FOOD DIVISION";
  if (raw.startsWith("DNFD/") || raw.startsWith("DC/")) return "DAMMAM W/S CREDIT";
  if (raw.startsWith("RNFD/") || raw.startsWith("RC/") || raw.startsWith("RS/")) return "RIYADH W/S CREDIT";
  if (raw.startsWith("NFD/")) return "SALES-NON FOOD DIVISION";
  return "Sales";
}

/**
 * Credit-note Ref. No. values that name a sales voucher absent from the live
 * transaction list (customer 1258C CN 93 → NFD/107 when the live batch kept
 * only the credit notes).
 */
export function missingReferencedSalesVouchers(transactions = []) {
  const present = new Set();
  const needed = new Set();
  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (isCreditNoteTransaction(row)) {
      parseCreditNoteReferences(row?.reference).forEach((ref) => {
        if (ref) needed.add(ref);
      });
      return;
    }
    const voucher = normalizeRef(row?.voucher_number || row?.reference);
    if (!voucher) return;
    // Present set includes slash aliases so NFD1533 is not "missing" when
    // active sales already hold NFD/1533 (and the reverse).
    voucherRefAliases(voucher).forEach((alias) => present.add(alias));
  });
  const missing = [];
  const emitted = new Set();
  for (const ref of needed) {
    if (present.has(ref)) continue;
    const aliases = voucherRefAliases(ref);
    if (aliases.some((alias) => present.has(alias))) continue;
    // Prefer PREFIX/123 for sales_raw lookups (stored voucher_number form).
    const preferred = aliases.find((alias) => alias.includes("/")) || ref;
    if (emitted.has(preferred)) continue;
    aliases.forEach((alias) => emitted.add(alias));
    emitted.add(preferred);
    missing.push(preferred);
  }
  return missing;
}

/**
 * When a credit note names a voucher that is not in sales (e.g. Ref "37") but a
 * unique same-customer sale of the same excl amount sits on the CN date (±1 day),
 * treat that sale as the real target and skip inventing a synthetic invoice.
 * Customer 1114C: CN 25 Ref 37 vs sale 1371 (both 2,347.50 on 2025-10-11).
 */
export function resolveMisnamedCreditNoteSale(bundle = {}, transactions = []) {
  const lines = Array.isArray(bundle?.lines) ? bundle.lines : [];
  if (!lines.length) return "";
  const creditDate = dateOnly(bundle.creditDate || lines[0]?.transaction_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(creditDate)) return "";

  const customerCode = normalizeRef(lines[0]?.customer_code);
  let mirroredExcl = 0;
  lines.forEach((row) => {
    mirroredExcl = roundMoney(mirroredExcl + Math.abs(toNumber(row?.sales_amount)));
  });
  if (mirroredExcl <= AMOUNT_TOLERANCE) return "";

  /** @type {Map<string, { date: string, amount: number }>} */
  const salesByVoucher = new Map();
  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (isCreditNoteTransaction(row)) return;
    if (customerCode && normalizeRef(row?.customer_code) !== customerCode) return;
    const voucher = String(row?.voucher_number || "").trim();
    if (!voucher) return;
    const date = dateOnly(row?.transaction_date);
    if (!date) return;
    const current = salesByVoucher.get(voucher) || { date, amount: 0 };
    if (!current.date || date < current.date) current.date = date;
    current.amount = roundMoney(current.amount + Math.abs(toNumber(row?.sales_amount)));
    salesByVoucher.set(voucher, current);
  });

  const matches = [];
  salesByVoucher.forEach((entry, voucher) => {
    const offset = isoDayOffset(entry.date, creditDate);
    if (offset == null || Math.abs(offset) > IMMEDIATE_REVERSAL_MAX_DAYS) return;
    if (!amountsMatch(entry.amount, mirroredExcl)) return;
    matches.push(voucher);
  });
  return matches.length === 1 ? matches[0] : "";
}

/**
 * Bills Receivable sometimes keeps a wrong Ref. No. for an open sale (customer
 * 1140: OS RNFD/0696 pending 7,576.78 while live sale is RNFD/774 same day /
 * same amount). Exact ref match fails, so Machine Open sits on the real voucher
 * with Tally Open 0 and Open Δ ≈ +pending — even though the party ledger lines
 * already match. When a unique same-day open sale has the same remaining (or
 * gross incl) as the unmatched pending bill, attach that pending to the sale
 * instead of inventing a Sales-0 tally-only row.
 */
export function resolveMisnamedOutstandingSale(outstandingBill = {}, invoiceRows = [], {
  matchedRefs = new Set(),
  tolerance = OUTSTANDING_RECONCILE_TOLERANCE,
} = {}) {
  const pending = roundMoney(toNumber(outstandingBill?.pending_amount));
  const billDate = dateOnly(outstandingBill?.invoice_date);
  if (pending <= tolerance || !/^\d{4}-\d{2}-\d{2}$/.test(billDate)) return null;

  const candidates = (Array.isArray(invoiceRows) ? invoiceRows : []).filter((row) => {
    if (!row || row.tally_only || row.open_source === "outstanding" || row.open_source === "outstanding_reversed") {
      return false;
    }
    const voucherKey = normalizeRef(row.voucher_number);
    if (!voucherKey || matchedRefs.has(voucherKey)) return false;
    if (toNumber(row.outstanding_pending) > tolerance) return false;
    if (dateOnly(row.invoice_date) !== billDate) return false;
    const remaining = roundMoney(toNumber(row.remaining ?? row.fifo_remaining));
    if (remaining <= tolerance) return false;
    const gross = roundMoney(toNumber(row.gross_amount_incl_vat ?? row.amount_incl_vat));
    return Math.abs(remaining - pending) <= tolerance || Math.abs(gross - pending) <= tolerance;
  });

  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Prefer the full historic sales voucher from `sales_raw` when the live batch
 * dropped it but a credit note still names it. Returns every line from the
 * newest import batch for each missing voucher (not only the CN's item codes).
 * Customer 1258C NFD/107: CN 93 returns two TVs; the real invoice is 10 lines
 * / 456,823 excl VAT in later batches.
 * Jeddah uploads sometimes park the sale under a wrong customer code (Saleem)
 * while the CN lands on 1691 — accept a unique foreign-customer voucher and
 * remap the lines onto the CN customer (JNFD/004 / JNFD/005).
 */
export function pickFullMissingReferencedSales(activeRows = [], historyRows = []) {
  const source = Array.isArray(activeRows) ? activeRows : [];
  const missing = new Set(missingReferencedSalesVouchers(source));
  if (!missing.size) return [];

  /** @type {Map<string, { code: string, name: string }>} */
  const cnCustomerByRef = new Map();
  source.forEach((row) => {
    if (!isCreditNoteTransaction(row)) return;
    const customer = normalizeRef(row?.customer_code);
    if (!customer) return;
    const displayCode = String(row?.customer_code || "").trim();
    const displayName = String(row?.customer_name || "").trim();
    parseCreditNoteReferences(row?.reference).forEach((ref) => {
      if (!ref || !missing.has(ref)) return;
      if (!cnCustomerByRef.has(ref)) {
        cnCustomerByRef.set(ref, { code: displayCode || customer, name: displayName });
      }
    });
  });

  /** @type {Map<string, { batch: number, rows: object[] }>} */
  const byCustomerVoucher = new Map();
  (Array.isArray(historyRows) ? historyRows : []).forEach((row) => {
    if (isCreditNoteTransaction(row)) return;
    const voucher = normalizeRef(row?.voucher_number);
    if (!voucher || !missing.has(voucher)) return;
    const customer = normalizeRef(row?.customer_code);
    const key = `${customer}\u0000${voucher}`;
    const batch = Number(row?.import_batch_id) || 0;
    const current = byCustomerVoucher.get(key);
    if (!current || batch > current.batch) {
      byCustomerVoucher.set(key, { batch, rows: [row] });
      return;
    }
    if (batch === current.batch) current.rows.push(row);
  });

  /** @type {Map<string, { rows: object[], remapTo: { code: string, name: string } | null }>} */
  const chosen = new Map();
  missing.forEach((voucher) => {
    const cnCustomer = cnCustomerByRef.get(voucher) || null;
    const cnKey = normalizeRef(cnCustomer?.code);
    const sameCustomer = [];
    const foreign = [];
    byCustomerVoucher.forEach((group, key) => {
      const sep = key.indexOf("\u0000");
      const customer = sep >= 0 ? key.slice(0, sep) : "";
      const groupVoucher = sep >= 0 ? key.slice(sep + 1) : key;
      if (groupVoucher !== voucher) return;
      if (cnKey && customer === cnKey) sameCustomer.push(group);
      else foreign.push({ customer, group });
    });

    if (sameCustomer.length) {
      const best = sameCustomer.sort((left, right) => right.batch - left.batch)[0];
      chosen.set(voucher, { rows: best.rows, remapTo: null });
      return;
    }

    // Unique wrong-code sale (Saleem vs 1691) — remap onto the CN customer.
    if (foreign.length === 1 && cnCustomer?.code) {
      chosen.set(voucher, { rows: foreign[0].group.rows, remapTo: cnCustomer });
    }
  });

  const extra = [];
  chosen.forEach((entry) => {
    const seen = new Set();
    entry.rows.forEach((row) => {
      const lineKey = [
        dateOnly(row?.transaction_date) || "",
        normalizeRef(row?.item_code || row?.item_name),
        Number(row?.quantity) || 0,
        Number(row?.sales_amount) || 0,
      ].join("|");
      if (seen.has(lineKey)) return;
      seen.add(lineKey);
      if (!entry.remapTo) {
        extra.push(row);
        return;
      }
      extra.push({
        ...row,
        customer_code: entry.remapTo.code || row?.customer_code || "",
        customer_name: entry.remapTo.name || row?.customer_name || "",
        remapped_missing_sale_customer: true,
      });
    });
  });
  return extra;
}

/**
 * When a credit note names a sales voucher that never landed in `active_sales`
 * (Jeddah JNFD uploads often ship CNs only), rebuild that sale so the customer
 * ledger / settlement can show it — but only when the outstanding file still
 * carries that bill. Lines mirror the CN items; any Tally open residual is
 * added so Machine Open matches pending after the named CN settles (customer
 * 1691 JNFD/015 + CN 801).
 * Prefer `pickFullMissingReferencedSales` from `sales_raw` first when the full
 * voucher exists in a later batch — CN mirroring understates Sales (1258C
 * NFD/107 was ~303,775 from CN+outstanding residual vs real 456,823).
 * A bare CN Ref to a voucher that is in neither `sales_raw` nor outstanding
 * (1261C CN 192 → 3128) must not invent a phantom that immediately voids and
 * hides the credit note from Balance Confirmation / the ledger.
 */
export function augmentTransactionsWithMissingReferencedSales(
  transactions = [],
  outstandingInvoices = [],
) {
  const source = Array.isArray(transactions) ? transactions : [];
  const existingSaleRefs = new Set();
  source.forEach((row) => {
    if (isCreditNoteTransaction(row)) return;
    const voucher = normalizeRef(row?.voucher_number || row?.reference);
    if (!voucher) return;
    voucherRefAliases(voucher).forEach((alias) => existingSaleRefs.add(alias));
  });

  const outstandingByRef = new Map();
  (Array.isArray(outstandingInvoices) ? outstandingInvoices : []).forEach((invoice) => {
    const ref = normalizeRef(invoice?.ref_no || invoice?.voucher_number);
    if (!ref || existingSaleRefs.has(ref)) return;
    const pending = toNumber(invoice?.pending_amount);
    const current = outstandingByRef.get(ref) || {
      ref_no: String(invoice?.ref_no || invoice?.voucher_number || "").trim(),
      invoice_date: dateOnly(invoice?.invoice_date) || "",
      pending_amount: 0,
      customer_code: String(invoice?.customer_code || "").trim(),
      customer_name: String(invoice?.customer_name || "").trim(),
      salesman: String(invoice?.salesman || invoice?.salesman_name || "").trim(),
    };
    if (!current.invoice_date && invoice?.invoice_date) {
      current.invoice_date = dateOnly(invoice.invoice_date) || current.invoice_date;
    }
    if (!current.ref_no) {
      current.ref_no = String(invoice?.ref_no || invoice?.voucher_number || "").trim();
    }
    if (!current.customer_code && invoice?.customer_code) {
      current.customer_code = String(invoice.customer_code).trim();
    }
    if (!current.customer_name && invoice?.customer_name) {
      current.customer_name = String(invoice.customer_name).trim();
    }
    if (!current.salesman && (invoice?.salesman || invoice?.salesman_name)) {
      current.salesman = String(invoice.salesman || invoice.salesman_name).trim();
    }
    current.pending_amount = roundMoney(current.pending_amount + Math.max(0, pending));
    outstandingByRef.set(ref, current);
  });

  /** @type {Map<string, { displayVoucher: string, lines: object[], creditDate: string }>} */
  const missingByRef = new Map();
  source.forEach((row) => {
    if (!isCreditNoteTransaction(row)) return;
    const refs = parseCreditNoteReferences(row?.reference);
    if (!refs.length) return;
    refs.forEach((ref) => {
      if (!ref || existingSaleRefs.has(ref)) return;
      const current = missingByRef.get(ref) || {
        displayVoucher: String(row?.reference || "").trim() || ref,
        lines: [],
        creditDate: "",
      };
      const creditDate = dateOnly(row?.transaction_date) || "";
      if (creditDate && (!current.creditDate || creditDate < current.creditDate)) {
        current.creditDate = creditDate;
      }
      // Prefer the Ref. No. text from the CN when it is a single voucher.
      if (refs.length === 1 && String(row?.reference || "").trim()) {
        current.displayVoucher = String(row.reference).trim();
      }
      current.lines.push(row);
      missingByRef.set(ref, current);
    });
  });

  const synthetic = [];
  const emitRefs = new Set([...missingByRef.keys(), ...outstandingByRef.keys()]);
  emitRefs.forEach((ref) => {
    if (existingSaleRefs.has(ref)) return;
    const bundle = missingByRef.get(ref) || null;
    const outstanding = outstandingByRef.get(ref) || null;
    // Only rebuild when a CN names the missing voucher. Bare outstanding-only
    // bills already appear as Tally open rows without inventing item lines.
    if (!bundle?.lines?.length) return;

    // Historic sales_raw recovery is the caller's job (pickFullMissing…).
    // Without an outstanding row for this Ref, a CN-only mirror invents a
    // phantom that same-day reverses (1261C CN 192 → Invoice 3128) and drops
    // both from Balance Confirmation — looking like the CN "did not upload".
    if (!outstanding) return;

    // Wrong Ref. No. (37 instead of 1371) must not invent a phantom invoice when
    // a unique same-day same-amount sale already exists for this customer.
    if (resolveMisnamedCreditNoteSale(bundle, source)) return;

    const invoiceDate = outstanding?.invoice_date || bundle.creditDate;
    if (!invoiceDate) return;
    const displayVoucher = outstanding?.ref_no || bundle.displayVoucher || ref;
    const voucherType = syntheticSalesVoucherType(displayVoucher);
    const salesman = outstanding?.salesman
      || String(bundle.lines[0]?.salesman_name || bundle.lines[0]?.salesman_code || "").trim();
    const customerCode = outstanding?.customer_code
      || String(bundle.lines[0]?.customer_code || "").trim();
    const customerName = outstanding?.customer_name
      || String(bundle.lines[0]?.customer_name || "").trim();

    let mirroredExcl = 0;
    bundle.lines.forEach((row) => {
      const excl = Math.abs(toNumber(row?.sales_amount));
      if (excl <= SETTLEMENT_DUST && Math.abs(toNumber(row?.quantity)) <= SETTLEMENT_DUST) return;
      mirroredExcl = roundMoney(mirroredExcl + excl);
      synthetic.push({
        transaction_date: invoiceDate,
        voucher_number: displayVoucher,
        voucher_type: voucherType,
        reference: "",
        customer_code: customerCode || row?.customer_code || "",
        customer_name: customerName || row?.customer_name || "",
        salesman_code: salesman || row?.salesman_code || "",
        salesman_name: salesman || row?.salesman_name || "",
        item_code: row?.item_code || "",
        item_name: row?.item_name || "",
        category: row?.category || "",
        quantity: Math.abs(toNumber(row?.quantity)),
        rate: toNumber(row?.rate),
        sales_amount: excl,
        synthetic_missing_sale: true,
      });
    });

    const pendingIncl = Math.max(0, toNumber(outstanding?.pending_amount));
    if (pendingIncl > AMOUNT_TOLERANCE) {
      // Outstanding pending is VAT-inclusive. Rebuild the open residual as excl
      // so FIFO remaining after the named CN equals that pending.
      const residualExcl = roundMoney(pendingIncl / (1 + VAT_RATE));
      if (residualExcl > AMOUNT_TOLERANCE) {
        synthetic.push({
          transaction_date: invoiceDate,
          voucher_number: displayVoucher,
          voucher_type: voucherType,
          reference: "",
          customer_code: customerCode,
          customer_name: customerName,
          salesman_code: salesman,
          salesman_name: salesman,
          item_code: "",
          item_name: "Open balance (sales file missing)",
          category: "",
          quantity: 1,
          rate: residualExcl,
          sales_amount: residualExcl,
          synthetic_missing_sale: true,
          synthetic_outstanding_residual: true,
        });
      }
    } else if (mirroredExcl <= AMOUNT_TOLERANCE) {
      return;
    }
  });

  if (!synthetic.length) return source;
  return source.concat(synthetic);
}

/**
 * Attach unpaired credit notes / sales returns under matching invoices for display.
 * Matching order:
 * 1) invoices that share the CN's item codes (reference preferred)
 * 2) reference → invoice when the CN has no item lines
 * 3) ±1 day same amount (+ item fingerprints) — reissue pairs
 * 4) oldest invoice on/before the credit date (capacity fill)
 * Does not affect payment-days / FIFO cash.
 */
export function attachCreditNotesToInvoices(invoiceRows = [], creditNotes = []) {
  const invoices = Array.isArray(invoiceRows) ? invoiceRows : [];
  invoices.forEach((invoice) => {
    if (!Array.isArray(invoice.credit_notes)) invoice.credit_notes = [];
  });

  const notes = (Array.isArray(creditNotes) ? creditNotes : []).map((note) => ({
    ...note,
    remaining: toNumber(note.amount_incl_vat ?? note.amount),
    applied_to_voucher: note.applied_to_voucher || "",
    applied_to_date: note.applied_to_date || "",
    applied_parts: Array.isArray(note.applied_parts) ? [...note.applied_parts] : [],
  }));

  function pushCreditChild(invoice, note, amount) {
    if (amount <= AMOUNT_TOLERANCE) return;
    const noteIncl = toNumber(note.amount_incl_vat ?? note.amount);
    const noteExcl = toNumber(note.amount_excl_vat);
    const exclShare = noteIncl > 0.009 ? amount * (noteExcl / noteIncl) : amount;
    invoice.credit_notes.push({
      type: "credit_note",
      credit_date: note.credit_date,
      voucher_number: note.voucher_number,
      kind: note.kind || classifyCreditNoteKind(note.voucher_type, note.voucher_number),
      reference: note.reference || "",
      amount,
      amount_excl_vat: exclShare,
      days: null,
    });
    note.remaining = Math.max(0, toNumber(note.remaining) - amount);
    note.applied_parts.push({
      voucher_number: invoice.voucher_number,
      invoice_date: invoice.invoice_date,
      amount,
    });
    note.applied_to_voucher = note.applied_parts
      .map((part) => part.voucher_number)
      .filter(Boolean)
      .join(", ");
    note.applied_to_date = note.applied_parts[0]?.invoice_date || invoice.invoice_date;
  }

  function invoiceCreditCapacity(invoice) {
    return Math.max(0, toNumber(invoice.amount_incl_vat) - (invoice.credit_notes || [])
      .reduce((total, row) => total + toNumber(row.amount), 0));
  }

  function invoiceMatchesRef(invoice, ref) {
    if (!ref) return false;
    const voucher = normalizeRef(invoice.voucher_number);
    if (!voucher) return false;
    const named = parseCreditNoteReferences(ref);
    if (named.length) return named.includes(voucher);
    return ref.includes(voucher) || voucher.includes(ref);
  }

  // Pass 1: item-code overlap (reference is preference only).
  notes.forEach((note) => {
    if (toNumber(note.remaining) <= AMOUNT_TOLERANCE) return;
    const noteCodes = Array.isArray(note.item_codes) ? note.item_codes : [];
    if (!noteCodes.length) return;

    const ref = normalizeRef(note.reference);
    const candidates = invoices
      .map((invoice, index) => {
        if (String(note.credit_date || "") < String(invoice.invoice_date || "")) return null;
        const capacity = invoiceCreditCapacity(invoice);
        if (capacity <= AMOUNT_TOLERANCE) return null;
        const overlap = itemCodeOverlapCount(noteCodes, invoice.item_codes);
        if (overlap <= 0) return null;
        const refHit = invoiceMatchesRef(invoice, ref);
        return {
          invoice,
          index,
          score: (refHit ? 1000 : 0) + (overlap * 10) - index,
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score || left.index - right.index);

    for (const candidate of candidates) {
      const remaining = toNumber(note.remaining);
      if (remaining <= AMOUNT_TOLERANCE) break;
      const capacity = invoiceCreditCapacity(candidate.invoice);
      if (capacity <= AMOUNT_TOLERANCE) continue;
      pushCreditChild(candidate.invoice, note, Math.min(remaining, capacity));
    }
  });

  // Pass 2: no item lines — trust Tally reference.
  notes.forEach((note) => {
    const remaining = toNumber(note.remaining);
    if (remaining <= AMOUNT_TOLERANCE) return;
    if (Array.isArray(note.item_codes) && note.item_codes.length > 0) return;
    const ref = normalizeRef(note.reference);
    if (!ref) return;
    const invoice = invoices.find((row) => {
      if (String(note.credit_date || "") < String(row.invoice_date || "")) return false;
      return invoiceMatchesRef(row, ref);
    });
    if (!invoice) return;
    const capacity = invoiceCreditCapacity(invoice);
    if (capacity <= AMOUNT_TOLERANCE) return;
    pushCreditChild(invoice, note, Math.min(remaining, capacity));
  });

  // Pass 3: ±1 day amount + items (reissue orphans).
  notes.forEach((note) => {
    const remaining = toNumber(note.remaining);
    if (remaining <= AMOUNT_TOLERANCE) return;

    const candidates = invoices
      .map((invoice, index) => {
        const offset = isoDayOffset(note.credit_date, invoice.invoice_date);
        if (offset == null || Math.abs(offset) > IMMEDIATE_REVERSAL_MAX_DAYS) return null;
        const invoiceAmount = toNumber(invoice.amount_incl_vat ?? invoice.amount);
        const amountOk = amountsMatch(remaining, invoiceAmount)
          || amountsMatch(note.amount_incl_vat ?? note.amount, invoiceAmount);
        if (!amountOk) return null;
        const capacity = invoiceCreditCapacity(invoice);
        if (capacity <= AMOUNT_TOLERANCE) return null;
        const overlap = itemOverlapCount(note.items, invoice.items);
        const codeOverlap = itemCodeOverlapCount(note.item_codes, invoice.item_codes);
        const noteHasItems = Array.isArray(note.items) && note.items.length > 0;
        const invoiceHasItems = Array.isArray(invoice.items) && invoice.items.length > 0;
        if (noteHasItems && invoiceHasItems && overlap <= 0 && codeOverlap <= 0) return null;
        return {
          invoice,
          index,
          score: (Math.max(overlap, codeOverlap) * 100) + 50 - Math.abs(offset),
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score || left.index - right.index);

    const best = candidates[0];
    if (!best) return;
    pushCreditChild(best.invoice, note, Math.min(remaining, invoiceCreditCapacity(best.invoice)));
  });

  // Pass 4: capacity fill oldest-first.
  const sortedInvoices = [...invoices].sort((left, right) => {
    if (left.invoice_date !== right.invoice_date) {
      return String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    }
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  notes.forEach((note) => {
    let remaining = toNumber(note.remaining);
    if (remaining <= AMOUNT_TOLERANCE) return;
    for (const invoice of sortedInvoices) {
      if (remaining <= AMOUNT_TOLERANCE) break;
      if (String(note.credit_date || "") < String(invoice.invoice_date || "")) continue;
      const capacity = invoiceCreditCapacity(invoice);
      if (capacity <= AMOUNT_TOLERANCE) continue;
      pushCreditChild(invoice, note, Math.min(remaining, capacity));
      remaining = toNumber(note.remaining);
    }
  });

  invoices.forEach((invoice) => {
    invoice.credit_notes.sort((left, right) => {
      if (left.credit_date !== right.credit_date) {
        return String(left.credit_date || "").localeCompare(String(right.credit_date || ""));
      }
      return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
    });
  });

  return notes.map((note) => {
    const { remaining, ...rest } = note;
    return rest;
  });
}

/**
 * Pair invoices with credit notes that fully reverse them.
 *
 * 1) Explicit Ref. No. → voucher (amount match) claims first — oldest CN first — so
 *    identical same-day baskets (e.g. 1818/1819/1820) do not steal each other's CN.
 *    A CN dated before its referenced invoice is still allowed when the reference
 *    names that voucher (Tally forward Ref. No.); blank / unreferenced early CNs
 *    must not reverse a later reissue.
 *    A compound Ref. No. like `NFD/1341-1340` that names two or more vouchers and
 *    matches their combined amount voids every named bill together (customer 1424
 *    CN 447). Partial named notes still settle FIFO, not here.
 *    If the named voucher is the same day as the credit note and an exact
 *    amount-and-items invoice from the day before is still open, the credit note
 *    reverses that earlier invoice (customer 1486: CN 552 → RNFD/414). The
 *    same-day named voucher stays open as the reissue.
 *    A sale that names the credit note voucher (invoice.reference → CN) also
 *    claims in this pass when amounts match. Prefer the CN's named bill when
 *    that bill amount-matches; otherwise reverse the back-referenced sale
 *    (customer 1171C: CN 396 names NFD/898 but reverses NFD/1173 which refs 396).
 * 2) Same-day or next-day full amount (classic void / reissue cancel).
 *    A CN that already names a different voucher is skipped here unless the
 *    candidate sale itself references that CN.
 * 3) Any later date when amount AND items+qty exactly match (full mirror CN).
 *    A named CN is skipped here too unless the mirror is the named voucher or
 *    the sale references the CN.
 *    A credit note dated before the invoice does not void that later sale,
 *    except a leftover named note whose own bill is already reversed: it may
 *    void an exact mirror up to LEFTOVER_FORWARD_MIRROR_MAX_DAYS later
 *    (customer 1009: credit note 127 voids 2446). The next day stays a reissue
 *    (customer 1224: 2397 stays open).
 *
 * Orphan / blank CNs stay unpaired when a vouchered CN already covers the void.
 */
export function findImmediateCreditNoteReversals(
  invoices = [],
  creditNotes = [],
  { maxDays = IMMEDIATE_REVERSAL_MAX_DAYS } = {},
) {
  const unusedNotes = (Array.isArray(creditNotes) ? creditNotes : []).map((note) => ({
    ...note,
    remaining: toNumber(note.amount),
  }));
  const reversals = [];
  const reversedKeys = new Set();
  const invoiceList = Array.isArray(invoices) ? invoices : [];

  function noteAmountMatchesInvoice(note, invoiceAmount) {
    return amountsMatch(note.remaining, invoiceAmount)
      || amountsMatch(note.amount, invoiceAmount);
  }

  function noteRefsInvoice(note, invoice) {
    const named = new Set(parseCreditNoteReferences(note.reference));
    const invoiceAliases = voucherRefAliases(invoice.voucher_number);
    if (!named.size || !invoiceAliases.length) return false;
    return invoiceAliases.some((alias) => named.has(alias));
  }

  function invoiceRefsNote(invoice, note) {
    const invoiceRef = normalizeRef(invoice.reference);
    const noteVoucher = normalizeRef(note.voucher_number);
    if (!invoiceRef || !noteVoucher) return false;
    return invoiceRef.includes(noteVoucher) || noteVoucher.includes(invoiceRef);
  }

  function pushReversal(invoice, note, days, { consumeNote = true } = {}) {
    const invoiceAmount = toNumber(invoice.amount);
    if (consumeNote) {
      note.remaining = 0;
    } else {
      note.remaining = Math.max(0, toNumber(note.remaining) - invoiceAmount);
    }
    const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
    reversedKeys.add(key);
    reversals.push({
      invoice_date: invoice.invoice_date,
      voucher_number: invoice.voucher_number,
      amount_excl_vat: toNumber(invoice.amount_excl_vat),
      amount_incl_vat: invoiceAmount,
      credit_note_date: note.credit_date,
      credit_note_voucher: note.voucher_number,
      credit_note_amount: toNumber(note.amount),
      credit_note_reference: note.reference || "",
      reversal_days: days,
      status: "Reversed",
    });
  }

  // Pass 1: referenced CNs claim their named invoice before fingerprint matching.
  // Oldest credit note first so an earlier explicit void (e.g. CN 44 → 1820) wins
  // over a later same-ref mirror; the later CN can still void another same-amount bill.
  const notesByDate = [...unusedNotes].sort((left, right) => {
    const byDate = String(left.credit_date || "").localeCompare(String(right.credit_date || ""));
    if (byDate !== 0) return byDate;
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  // Pass 1a: one CN that names several vouchers and fully voids their combined
  // amount (1424: CN 447 Ref NFD/1341-1340 → both same-day invoices).
  for (const note of notesByDate) {
    if (toNumber(note.remaining) <= AMOUNT_TOLERANCE) continue;
    const namedRefs = parseCreditNoteReferences(note.reference);
    if (namedRefs.length < 2) continue;

    const targets = invoiceList
      .map((invoice) => {
        const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
        if (reversedKeys.has(key)) return null;
        const invoiceAmount = toNumber(invoice.amount);
        if (invoiceAmount <= AMOUNT_TOLERANCE) return null;
        if (!noteRefsInvoice(note, invoice)) return null;
        const offset = isoDayOffset(invoice.invoice_date, note.credit_date);
        if (offset == null) return null;
        if (offset < 0 || offset > maxDays) return null;
        return { invoice, offset, invoiceAmount };
      })
      .filter(Boolean);

    if (targets.length < 2) continue;
    const namedSum = targets.reduce((total, row) => total + row.invoiceAmount, 0);
    if (!amountsMatch(note.remaining, namedSum) && !amountsMatch(note.amount, namedSum)) {
      continue;
    }

    for (const target of targets) {
      pushReversal(target.invoice, note, target.offset, { consumeNote: false });
    }
    note.remaining = 0;
  }

  for (const note of notesByDate) {
    if (toNumber(note.remaining) <= AMOUNT_TOLERANCE) continue;
    const hasNamedRef = Boolean(normalizeRef(note.reference));
    const hasBackRefTarget = invoiceList.some((invoice) => invoiceRefsNote(invoice, note));
    if (!hasNamedRef && !hasBackRefTarget) continue;

    const targets = invoiceList
      .map((invoice, index) => {
        const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
        if (reversedKeys.has(key)) return null;
        const invoiceAmount = toNumber(invoice.amount);
        if (invoiceAmount <= AMOUNT_TOLERANCE) return null;
        const namedHit = noteRefsInvoice(note, invoice);
        const backHit = invoiceRefsNote(invoice, note);
        if (!namedHit && !backHit) return null;
        if (!noteAmountMatchesInvoice(note, invoiceAmount)) return null;
        const offset = isoDayOffset(invoice.invoice_date, note.credit_date);
        if (offset == null) return null;
        const exactMirror = itemsAndQtyExactlyMatch(note.items, invoice.items);
        return {
          invoice,
          index,
          offset,
          namedHit,
          backHit,
          score: (namedHit ? 3000 : 0)
            + (backHit ? 1500 : 0)
            + (offset >= 0 ? 2000 : 0)
            + (exactMirror ? 500 : 0)
            - Math.abs(offset)
            - index,
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score || left.index - right.index);

    const best = targets[0];
    if (!best) continue;

    // Same-day named voucher is the reissue. Reverse the bill made the day
    // before the credit note when it is the same amount and the same items.
    // Do not redirect a sale→CN back-reference onto an earlier unrelated bill.
    let chosen = best;
    if (best.offset === 0 && best.namedHit && !best.backHit) {
      const earlier = invoiceList
        .map((invoice, index) => {
          const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
          if (reversedKeys.has(key)) return null;
          const invoiceAmount = toNumber(invoice.amount);
          if (invoiceAmount <= AMOUNT_TOLERANCE) return null;
          if (!noteAmountMatchesInvoice(note, invoiceAmount)) return null;
          const offset = isoDayOffset(invoice.invoice_date, note.credit_date);
          if (offset == null || offset <= 0 || offset > maxDays) return null;
          if (!itemsAndQtyExactlyMatch(note.items, invoice.items)) return null;
          return { invoice, index, offset };
        })
        .filter(Boolean)
        .sort((left, right) => left.offset - right.offset || left.index - right.index)[0];
      if (earlier) chosen = earlier;
    }

    pushReversal(chosen.invoice, note, chosen.offset);
  }

  // Pass 2: fingerprint / ±1-day window for notes and invoices still free.
  const orderedInvoices = [...invoiceList].sort((left, right) => {
    const byDate = String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    if (byDate !== 0) return byDate;
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  for (const invoice of orderedInvoices) {
    const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
    if (reversedKeys.has(key)) continue;
    const invoiceAmount = toNumber(invoice.amount);
    if (invoiceAmount <= AMOUNT_TOLERANCE) continue;

    const candidates = unusedNotes
      .map((note, index) => {
        if (toNumber(note.remaining) <= AMOUNT_TOLERANCE) return null;

        const offset = isoDayOffset(invoice.invoice_date, note.credit_date);
        if (offset == null) return null;
        const invoiceAfterNote = offset < 0;
        const days = Math.abs(offset);
        // Next-day bills dated after the credit note are reissues (2397).
        // Farther than a week is a new sale, not this note.
        if (invoiceAfterNote && (days <= maxDays || days > LEFTOVER_FORWARD_MIRROR_MAX_DAYS)) {
          return null;
        }

        if (!noteAmountMatchesInvoice(note, invoiceAmount)) return null;

        const noteVoucher = String(note.voucher_number || "").trim();
        const explicitRef = normalizeRef(note.reference);
        const namedHit = noteRefsInvoice(note, invoice);
        const backHit = invoiceRefsNote(invoice, note);
        const refHit = namedHit || backHit;
        // A named credit note may void only that voucher while the named bill
        // is still open. Once that bill is already reversed, a later CN with the
        // same Ref. No. may still clear a leftover same-amount twin. A sale that
        // itself names this CN is the void pair even when the CN also names an
        // older open bill it cannot fully reverse (1171C 396 → NFD/1173).
        const namedBills = explicitRef
          ? invoiceList.filter((candidate) => noteRefsInvoice(note, candidate))
          : [];
        if (explicitRef && !refHit && namedBills.length) {
          const namedStillOpen = namedBills.some((candidate) => {
            const namedKey = invoiceKey(candidate.invoice_date, candidate.voucher_number);
            return !reversedKeys.has(namedKey);
          });
          if (namedStillOpen) return null;
        }
        const itemOverlap = itemCodeOverlapCount(note.item_codes, invoice.item_codes)
          || itemOverlapCount(note.items, invoice.items);
        const noteHasItems = (Array.isArray(note.item_codes) && note.item_codes.length > 0)
          || (Array.isArray(note.items) && note.items.length > 0);
        const invoiceHasItems = (Array.isArray(invoice.item_codes) && invoice.item_codes.length > 0)
          || (Array.isArray(invoice.items) && invoice.items.length > 0);
        const exactMirror = noteHasItems
          && invoiceHasItems
          && itemsAndQtyExactlyMatch(note.items, invoice.items);
        const withinWindow = !invoiceAfterNote && days <= maxDays;

        if (invoiceAfterNote && (!explicitRef || !namedBills.length || !exactMirror)) return null;
        if (!withinWindow && !exactMirror) return null;
        if (withinWindow && noteHasItems && invoiceHasItems && itemOverlap <= 0 && !refHit) {
          return null;
        }

        return {
          note,
          index,
          days,
          score: (exactMirror ? 5000 : 0)
            + (refHit ? 1000 : 0)
            + (itemOverlap * 50)
            + 100
            + (noteVoucher ? 25 : 0)
            - days,
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score || left.index - right.index);

    const best = candidates[0];
    if (!best) continue;
    pushReversal(invoice, best.note, best.days);
  }

  return { reversals, reversedKeys };
}

/**
 * A supplier Payment often lands a few days before the Purchase voucher.
 * Customer 1620 Payment 117 (20 Jan 2026) is the advance for Purchase 29 (25 Jan).
 * Longer gaps stay untouched so an April payment does not swallow June purchases
 * (customer 1030).
 */
export const PAYMENT_PURCHASE_ADVANCE_DAYS = 31;

/**
 * Purchase vouchers from a dual customer+supplier day book / party ledger.
 * They open supplier AP and must not be treated as cash collections.
 */
export function isPurchaseVoucherType(vchType) {
  const text = String(vchType || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return false;
  if (text === "purchase") return true;
  if (text.startsWith("purchase ")) return true;
  if (text.includes("purchase voucher")) return true;
  return false;
}

/**
 * Credit notes belong in sales history. A Credit Note / Sales Return row in the
 * receipt register is not a collection — often one line of a sales credit note.
 */
export function isCreditNoteReceiptType(vchType) {
  const text = String(vchType || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!text) return false;
  if (text.includes("CREDIT NOTE") || text.includes("CREDITNOTE") || text === "CN") return true;
  if (text.includes("SALES RETURN") || text === "SR" || /\bSR\b/.test(text)) return true;
  return false;
}

/** Purchase register rows (AP bills) sorted oldest-first. */
export function buildPurchaseRegisterRows(receipts = []) {
  return (Array.isArray(receipts) ? receipts : [])
    .filter((row) => isPurchaseVoucherType(row?.vch_type))
    .map((row) => ({
      purchase_date: dateOnly(row?.receipt_date),
      amount: Math.abs(toNumber(row?.amount)),
      vch_no: String(row?.vch_no || "").trim(),
      vch_type: String(row?.vch_type || "Purchase").trim() || "Purchase",
    }))
    .filter((row) => row.purchase_date && row.amount > 0)
    .sort((left, right) => {
      if (left.purchase_date !== right.purchase_date) {
        return left.purchase_date.localeCompare(right.purchase_date);
      }
      return String(left.vch_no || "").localeCompare(String(right.vch_no || ""));
    });
}

/**
 * Negative Payment vouchers (and older negatives with no voucher type) settle
 * purchases, then sales. Any other debit — Round Off Dr, for example — is a
 * payment against the receipt and must reduce Paid.
 */
export function receiptSettlementKind(row) {
  if (!(toNumber(row?.amount) < 0)) return "receipt";
  const type = String(row?.vch_type || "").trim();
  if (!type || isPaymentVoucherType(type)) return "payment";
  return "receipt_reversal";
}

function receiptVoucherKey(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// DG-JV/MAY/00001 and JV/MAY/00001 are the same 1,680. Keep the DG- receipt.
// VAT-DG- stays, because 252 is not the same amount.
export function omitPlainDiscountReceiptCopies(receipts = []) {
  return dropPlainCopyOfDiscountReceipt(receipts);
}

function dropPlainCopyOfDiscountReceipt(receipts) {
  const discountCopies = new Set();
  receipts.forEach((row) => {
    const key = receiptVoucherKey(row.vch_no);
    if (!key.startsWith("DG") || key.startsWith("VAT")) return;
    discountCopies.add(`${row.receipt_date}|${key.slice(2)}|${Math.round(Math.abs(row.amount) * 100)}`);
  });
  return receipts.filter((row) => {
    const key = receiptVoucherKey(row.vch_no);
    if (!key || key.startsWith("DG") || key.startsWith("VAT")) return true;
    return !discountCopies.has(`${row.receipt_date}|${key}|${Math.round(Math.abs(row.amount) * 100)}`);
  });
}

function receiptVoucherTail(value) {
  const match = String(value || "").match(/(\d+)\s*$/);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
}

// Receipt 1880 is this customer's 40,000. Receipt 1879 is the same amount one number earlier.
function dropAdjacentReceiptCopies(receipts) {
  const grouped = new Map();
  receipts.forEach((row) => {
    const tail = receiptVoucherTail(row.vch_no);
    if (tail == null) return;
    const stamp = `${row.receipt_date}|${Math.round(Math.abs(row.amount) * 100)}`;
    const list = grouped.get(stamp) || [];
    list.push({ row, tail });
    grouped.set(stamp, list);
  });
  const drop = new Set();
  grouped.forEach((list) => {
    list.forEach((left) => {
      if (list.some((right) => right.tail === left.tail + 1)) drop.add(left.row);
    });
  });
  return receipts.filter((row) => !drop.has(row));
}

export function buildSortedReceipts(receipts = []) {
  const sorted = dropAdjacentReceiptCopies(dropPlainCopyOfDiscountReceipt((Array.isArray(receipts) ? receipts : [])
    // Purchases are AP bills, not cash collections / payments.
    // Credit notes are settled from sales history, not as cash.
    .filter((row) => !isPurchaseVoucherType(row?.vch_type) && !isCreditNoteReceiptType(row?.vch_type))
    .map((row) => ({
      receipt_date: dateOnly(row?.receipt_date),
      amount: toNumber(row?.amount),
      vch_no: String(row?.vch_no || "").trim(),
      vch_type: String(row?.vch_type || "").trim(),
    }))
    // Keep Payment vouchers stored as negative amounts so collected totals net correctly.
    .filter((row) => row.receipt_date && Math.abs(row.amount) > 0)));
  return sorted.sort((left, right) => {
      if (left.receipt_date !== right.receipt_date) {
        return left.receipt_date.localeCompare(right.receipt_date);
      }
      // Same day: apply positive receipts before negative payment reversals.
      if (left.amount !== right.amount && (left.amount > 0) !== (right.amount > 0)) {
        return left.amount > 0 ? -1 : 1;
      }
      return String(left.vch_no || "").localeCompare(String(right.vch_no || ""));
    });
}

/**
 * FIFO-match receipts onto sales invoices to estimate days-to-pay.
 * Cash sales vouchers (RC / DC / JC — C in the voucher prefix) take the first
 * receipt on/after the invoice before older credit bills; any leftover then
 * follows normal oldest-open FIFO across remaining invoices. A receipt dated
 * before the cash invoice only takes that slot when no older bill is still open.
 * Invoices reversed immediately by credit notes are excluded from matching.
 * Unpaired credit notes settle open AR like receipts (VAT-incl) and count in Paid.
 * A CN with an explicit Ref. No. settles that named invoice first. Only what
 * the named bill cannot take (already paid, or the note is larger than the bill)
 * follows oldest-open FIFO on the other invoices. Sales on the named bill stay
 * the gross figure; the credit note shows in Paid.
 * Unreferenced orphans follow normal oldest-open FIFO with cash in date order.
 * A receipt that exactly equals one still-fully-open invoice (VAT-incl) claims
 * that bill before oldest-open FIFO — same idea as Payment↔Purchase Matched —
 * so an exact collection is not parked on an older open bill (1171C 1797→1411).
 * Dual-party Payment vouchers (negative) settle open Purchase bills first,
 * including a Purchase dated up to PAYMENT_PURCHASE_ADVANCE_DAYS later
 * (supplier advance — 1620 Payment 117 → Purchase 29). Any
 * leftover then settles open sales invoices like a receipt (party-ledger netting).
 * A Purchase still open after those Payments settles sales invoices already
 * dated on or before the purchase (oldest first). It does not prepay a later
 * invoice, and it is not cash: it stays out of Collected and avg days.
 * A debit on any other voucher (Round Off Dr) is a negative receipt: after cash
 * is applied it reduces Paid on the newest invoice, so Machine Open stays on
 * the newest bill and older invoices stay paid.
 * When a sale is immediately reversed by CN, a same-amount collection on that
 * bill and a near-amount Payment refund pair to the reversed voucher instead of
 * advancing the receipt onto a later invoice or leaving the Payment unadjusted
 * (1020C: 378 + P-1061 → 2214, not 2270).
 * Payment leftover that still cannot settle open sales nets against prior
 * unmatched overcollection first (1424 Jun/Bpmt0057 refunds the 3,340.75 leftover
 * from receipt 957 after cash CNFD/APR/014 was already paid by 675). That reduces
 * Collected without reopening paid invoices.
 * A receipt dated before the earliest sales invoice is a short advance only when
 * that first invoice is within PAYMENT_PURCHASE_ADVANCE_DAYS (same window as
 * Payment→Purchase advances). Older pre-history credits (often NSTC JV reclass
 * onto the party months before the first booked sale) stay unmatched and must
 * not prepaid-FIFO onto later invoices — otherwise customer 1620’s June 2025
 * NSTC JVs 00072/00068/00077 cut NFD/1815 Machine Open by 712.68 below the
 * Tally outstanding 21,398.08. A day-before advance onto the first invoice
 * (receipt 537 → NFD/334) still settles.
 * A voucher is never discarded because it is SAR 0.02 or less.
 */
export function matchPaymentsFifo(transactions = [], receipts = [], options = {}) {
  // Incentive credits the collection month. A receipt must not settle a bill
  // dated after the money arrived, or a later sales upload rewrites an earlier
  // month by parking that receipt on an invoice that did not exist yet.
  const receiptOnOrAfterInvoice = Boolean(options.receiptOnOrAfterInvoice);
  const allInvoices = buildSalesInvoices(transactions).map((invoice) => ({ ...invoice }));
  const creditNotes = buildCreditNotes(transactions);
  const { reversals, reversedKeys } = findImmediateCreditNoteReversals(allInvoices, creditNotes);
  const {
    cancelledReceiptKeys,
    refundedPaymentKeys,
    refundMatches: reversedSaleRefunds,
  } = pairRefundsForReversedSales(reversals, receipts);
  const invoices = allInvoices
    .filter((invoice) => !reversedKeys.has(invoiceKey(invoice.invoice_date, invoice.voucher_number)))
    .map((invoice) => {
      const isCash = isCashSalesVoucher(invoice.voucher_number)
        || isCashSalesVoucherType(invoice.voucher_type)
        || Boolean(invoice.exclude_from_avg_days);
      return {
        ...invoice,
        remaining: toNumber(invoice.amount),
        is_cash: isCash,
        exclude_from_avg_days: Boolean(invoice.exclude_from_avg_days) || isCash,
        cash_first_receipt_used: false,
      };
    });
  // Earliest open sales date in this settlement set. Receipts before it are
  // outside the sales history window and must not settle later invoices.
  const earliestInvoiceDate = invoices.reduce((earliest, invoice) => {
    const date = dateOnly(invoice?.invoice_date);
    if (!date) return earliest;
    if (!earliest || date < earliest) return date;
    return earliest;
  }, "");
  const pairedCreditNoteKeys = new Set(
    reversals.map((row) => invoiceKey(row.credit_note_date, row.credit_note_voucher)),
  );
  const unpairedNotes = creditNotes.filter(
    (note) => !pairedCreditNoteKeys.has(invoiceKey(note.credit_date, note.voucher_number)),
  );

  const allocations = [];
  const creditNoteAllocations = [];
  const purchaseAllocations = [];
  const purchaseSalesAllocations = [];
  const matchedPurchasePayments = [];
  const paymentUnmatchedRefunds = [];
  const purchases = [];
  let unmatchedReceiptAmount = 0;
  let paymentAppliedToPurchases = 0;
  let paymentAppliedToSales = 0;
  let paymentRefundedUnmatched = 0;

  const events = [
    ...unpairedNotes.map((note) => ({
      kind: "credit_note",
      date: dateOnly(note.credit_date),
      amount: toNumber(note.amount),
      amount_excl_vat: toNumber(note.amount_excl_vat),
      voucher_number: note.voucher_number || "",
      reference: note.reference || "",
    })),
    ...buildPurchaseRegisterRows(receipts).map((row) => ({
      kind: "purchase",
      date: row.purchase_date,
      amount: row.amount,
      vch_no: row.vch_no,
    })),
    ...buildSortedReceipts(receipts)
      .filter((row) => {
        const key = receiptEventKey(row.receipt_date, row.vch_no);
        if (cancelledReceiptKeys.has(key)) return false;
        if (refundedPaymentKeys.has(key)) return false;
        return true;
      })
      .map((row) => ({
        kind: receiptSettlementKind(row),
        date: row.receipt_date,
        amount: Math.abs(row.amount),
        signed_amount: row.amount,
        vch_no: row.vch_no,
        vch_type: row.vch_type || "",
      })),
  ]
    .filter((row) => row.date && row.amount > 0)
    .sort((left, right) => {
      if (left.date !== right.date) return left.date.localeCompare(right.date);
      // Same day: CN → purchase (open AP) → receipts → payment (settle AP then AR).
      const kindRank = (kind) => (
        kind === "credit_note" ? 0
          : kind === "purchase" ? 1
            : kind === "receipt" ? 2
              : 3
      );
      const rankDelta = kindRank(left.kind) - kindRank(right.kind);
      if (rankDelta !== 0) return rankDelta;
      return String(left.vch_no || left.voucher_number || "").localeCompare(
        String(right.vch_no || right.voucher_number || ""),
      );
    });

  function hasOlderOpenInvoice(list, cashInvoice) {
    return list.some((other) => other !== cashInvoice
      && hasSettlementAmount(other.remaining)
      && other.invoice_date
      && other.invoice_date < cashInvoice.invoice_date);
  }

  function receiptBeforeInvoice(event, invoice) {
    return receiptOnOrAfterInvoice
      && event?.kind === "receipt"
      && event.date
      && invoice?.invoice_date
      && event.date < invoice.invoice_date;
  }

  function applyToInvoice(event, invoice, remaining) {
    if (!hasSettlementAmount(remaining) || !hasSettlementAmount(invoice.remaining)) return remaining;
    if (receiptBeforeInvoice(event, invoice)) return remaining;
    if (event.kind === "credit_note" && event.date < invoice.invoice_date) return remaining;
    const applied = Math.min(remaining, invoice.remaining);
    if (event.kind === "receipt" && applied > 0) {
      const days = isoDaysBetween(event.date, invoice.invoice_date);
      if (days != null) {
        allocations.push({
          invoice_date: invoice.invoice_date,
          voucher_number: invoice.voucher_number,
          receipt_date: event.date,
          vch_no: event.vch_no,
          amount: applied,
          days,
          is_payment: Boolean(event.is_payment),
          exclude_from_avg_days: Boolean(invoice.exclude_from_avg_days || invoice.is_cash),
        });
      }
    } else if (event.kind === "credit_note" && applied > 0) {
      const exclRatio = hasSettlementAmount(event.amount)
        ? toNumber(event.amount_excl_vat) / toNumber(event.amount)
        : 1;
      creditNoteAllocations.push({
        invoice_date: invoice.invoice_date,
        voucher_number: invoice.voucher_number,
        credit_date: event.date,
        credit_voucher: event.voucher_number || "",
        amount: applied,
        amount_excl_vat: applied * exclRatio,
      });
    } else if (event.kind === "purchase_credit" && applied > 0) {
      purchaseSalesAllocations.push({
        invoice_date: invoice.invoice_date,
        voucher_number: invoice.voucher_number,
        purchase_date: event.date,
        purchase_voucher: event.vch_no || "",
        amount: applied,
      });
    }
    invoice.remaining = Math.max(0, invoice.remaining - applied);
    return Math.max(0, remaining - applied);
  }

  /**
   * Exact full-bill Payment↔Purchase pairs (same amount within tolerance), like
   * immediate CN reversals. Prefer same-day, then closest earlier purchase.
   */
  function claimExactPurchasePayment(event) {
    const candidates = purchases
      .filter((purchase) => (
        toNumber(purchase.remaining) > AMOUNT_TOLERANCE
        && amountsMatch(purchase.amount, event.amount)
        && amountsMatch(purchase.remaining, purchase.amount)
        && (!purchase.purchase_date || !event.date || purchase.purchase_date <= event.date)
      ))
      .map((purchase) => {
        const dayGap = Math.abs(isoDayOffset(purchase.purchase_date, event.date) ?? 9999);
        return {
          purchase,
          sameDay: purchase.purchase_date === event.date,
          dayGap,
        };
      })
      .sort((left, right) => {
        if (left.sameDay !== right.sameDay) return left.sameDay ? -1 : 1;
        if (left.dayGap !== right.dayGap) return left.dayGap - right.dayGap;
        if (left.purchase.purchase_date !== right.purchase.purchase_date) {
          return left.purchase.purchase_date.localeCompare(right.purchase.purchase_date);
        }
        return String(left.purchase.vch_no || "").localeCompare(String(right.purchase.vch_no || ""));
      });

    const best = candidates[0];
    if (!best) return event.amount;

    const purchase = best.purchase;
    const applied = toNumber(purchase.remaining);
    purchase.remaining = 0;
    purchase.exact_matched = true;
    paymentAppliedToPurchases += applied;
    matchedPurchasePayments.push({
      purchase_date: purchase.purchase_date,
      purchase_voucher: purchase.vch_no,
      purchase_amount: toNumber(purchase.amount),
      payment_date: event.date,
      payment_voucher: event.vch_no,
      amount: applied,
      match_days: isoDaysBetween(event.date, purchase.purchase_date),
      status: "Matched",
    });
    return 0;
  }

  /**
   * Purchases already on the books, plus a supplier advance against a Purchase
   * booked within PAYMENT_PURCHASE_ADVANCE_DAYS. Exact full-bill matches stay
   * limited to purchases dated on or before the payment.
   */
  function paymentCanSettlePurchase(event, purchase) {
    if (!purchase?.purchase_date || !event?.date) return true;
    if (purchase.purchase_date <= event.date) return true;
    const gap = isoDayOffset(event.date, purchase.purchase_date);
    return gap != null && gap >= 0 && gap <= PAYMENT_PURCHASE_ADVANCE_DAYS;
  }

  /** Apply Payment to open Purchase bills: exact full match first, then oldest-open FIFO. */
  function applyPaymentToPurchases(event) {
    let remaining = claimExactPurchasePayment(event);
    if (!hasSettlementAmount(remaining)) return 0;

    for (const purchase of purchases) {
      if (!hasSettlementAmount(remaining)) break;
      if (!hasSettlementAmount(purchase.remaining)) continue;
      if (purchase.exact_matched) continue;
      if (!paymentCanSettlePurchase(event, purchase)) continue;
      const applied = Math.min(remaining, purchase.remaining);
      if (!hasSettlementAmount(applied)) continue;
      purchase.remaining = Math.max(0, purchase.remaining - applied);
      remaining = Math.max(0, remaining - applied);
      paymentAppliedToPurchases += applied;
      purchaseAllocations.push({
        purchase_date: purchase.purchase_date,
        purchase_voucher: purchase.vch_no,
        payment_date: event.date,
        vch_no: event.vch_no,
        amount: applied,
      });
    }
    return remaining;
  }

  /**
   * Leftover Payment after Purchases: settle open sales like a receipt so dual-party
   * Payments can reduce Machine Open toward Tally (party-ledger netting).
   * A Payment is not a customer prepayment — it only settles invoices already
   * dated on or before the payment. Later bills stay open for a real receipt.
   * What still cannot settle open AR nets against prior unmatched overcollection
   * (refund) instead of leaving the Payment unadjusted with Collected 0.
   */
  function paymentCanSettleInvoice(event, invoice) {
    if (!event?.date || !invoice?.invoice_date) return true;
    return event.date >= invoice.invoice_date;
  }

  function findPaidInvoiceForUnmatchedRefund(amount, paymentDate) {
    const candidates = invoices
      .filter((invoice) => (
        !hasSettlementAmount(invoice.remaining)
        && amountsMatch(invoice.amount, amount)
        && (!invoice.invoice_date || !paymentDate || invoice.invoice_date <= paymentDate)
      ))
      .map((invoice) => ({
        invoice,
        cash: Boolean(invoice.is_cash || invoice.exclude_from_avg_days),
        dayGap: Math.abs(isoDayOffset(invoice.invoice_date, paymentDate) ?? 9999),
      }))
      .sort((left, right) => {
        if (left.cash !== right.cash) return left.cash ? -1 : 1;
        if (left.dayGap !== right.dayGap) return left.dayGap - right.dayGap;
        if (left.invoice.invoice_date !== right.invoice.invoice_date) {
          return String(right.invoice.invoice_date || "").localeCompare(
            String(left.invoice.invoice_date || ""),
          );
        }
        return String(left.invoice.voucher_number || "").localeCompare(
          String(right.invoice.voucher_number || ""),
        );
      });
    return candidates[0]?.invoice || null;
  }

  function unpayInvoice(event, invoice, requested, options = {}) {
    const capacity = Math.max(0, toNumber(invoice.amount) - toNumber(invoice.remaining));
    const applied = Math.min(toNumber(requested), capacity);
    if (!(applied > SETTLEMENT_DUST)) return 0;
    invoice.remaining = toNumber(invoice.remaining) + applied;
    allocations.push({
      invoice_date: invoice.invoice_date,
      voucher_number: invoice.voucher_number,
      receipt_date: event.date,
      vch_no: event.vch_no,
      amount: -applied,
      days: isoDaysBetween(event.date, invoice.invoice_date),
      // Payment leftovers that return cash to the party keep is_payment so the
      // UI labels Dr/Payment (customer 1231 Payment 384).
      is_payment: Boolean(options.is_payment),
      exclude_from_avg_days: Boolean(invoice.exclude_from_avg_days || invoice.is_cash),
    });
    return applied;
  }

  // Drop newest positive receipt allocations on an invoice (FIFO prepaid undo).
  function reducePositiveReceiptAllocations(invoice, amountToRemove) {
    let left = toNumber(amountToRemove);
    if (!(left > SETTLEMENT_DUST)) return 0;
    let removed = 0;
    for (let index = allocations.length - 1; index >= 0; index -= 1) {
      if (!(left > SETTLEMENT_DUST)) break;
      const row = allocations[index];
      if (String(row.voucher_number || "") !== String(invoice.voucher_number || "")) continue;
      if (String(row.invoice_date || "") !== String(invoice.invoice_date || "")) continue;
      if (row.is_payment) continue;
      const rowAmount = toNumber(row.amount);
      if (!(rowAmount > SETTLEMENT_DUST)) continue;
      const take = Math.min(left, rowAmount);
      const nextAmount = rowAmount - take;
      if (nextAmount > SETTLEMENT_DUST) {
        allocations[index] = { ...row, amount: nextAmount };
      } else {
        allocations.splice(index, 1);
      }
      left -= take;
      removed += take;
    }
    return removed;
  }

  function refundUnmatchedOvercollection(event, left) {
    if (!(hasSettlementAmount(left) && unmatchedReceiptAmount > SETTLEMENT_DUST)) {
      return left;
    }
    const refunded = Math.min(left, unmatchedReceiptAmount);
    if (!hasSettlementAmount(refunded)) return left;
    unmatchedReceiptAmount = Math.max(0, unmatchedReceiptAmount - refunded);
    paymentRefundedUnmatched += refunded;
    const labeled = findPaidInvoiceForUnmatchedRefund(refunded, event.date);
    paymentUnmatchedRefunds.push({
      payment_date: event.date,
      payment_voucher: event.vch_no,
      amount: refunded,
      invoice_date: labeled?.invoice_date || "",
      invoice_voucher: labeled?.voucher_number || "",
      status: "Refund",
      target_kind: labeled ? "sales" : "unmatched",
      unmatched_collection: true,
    });
    return Math.max(0, left - refunded);
  }

  function applyPaymentLeftoverToSales(event, remaining) {
    let left = remaining;
    // 1) Net prior unmatched overcollection first so a Payment that returns an
    // overcollection does not reopen paid invoices (1424 Bpmt0057).
    left = refundUnmatchedOvercollection(event, left);

    // 1b) Receipt FIFO may have prepaid invoices dated after this Payment with
    // that same overcollection (957 → later DNFD/NFD). Restore those bills into
    // unmatched (up to this leftover), then refund — otherwise unmatched is 0
    // and Collected stays 0 / Not adjusted unless we incorrectly unpay earlier
    // paid invoices.
    if (hasSettlementAmount(left)) {
      let restoredTotal = 0;
      const futurePrepaid = [...invoices]
        .filter((invoice) => (
          invoice.invoice_date
          && event.date
          && invoice.invoice_date > event.date
          && (toNumber(invoice.amount) - toNumber(invoice.remaining)) > SETTLEMENT_DUST
        ))
        .sort((leftInv, rightInv) => {
          const byDate = String(rightInv.invoice_date || "").localeCompare(
            String(leftInv.invoice_date || ""),
          );
          if (byDate !== 0) return byDate;
          return String(rightInv.voucher_number || "").localeCompare(
            String(leftInv.voucher_number || ""),
          );
        });
      for (const invoice of futurePrepaid) {
        const room = left - restoredTotal;
        if (!(room > SETTLEMENT_DUST)) break;
        const capacity = Math.max(0, toNumber(invoice.amount) - toNumber(invoice.remaining));
        const take = Math.min(room, capacity);
        if (!(take > SETTLEMENT_DUST)) continue;
        const restored = reducePositiveReceiptAllocations(invoice, take);
        if (!(restored > SETTLEMENT_DUST)) continue;
        invoice.remaining = toNumber(invoice.remaining) + restored;
        unmatchedReceiptAmount += restored;
        restoredTotal += restored;
      }
      left = refundUnmatchedOvercollection(event, left);
    }

    // 2) Remaining leftover is money paid to the party: unpay newest already-paid
    // sales dated on or before the payment (1231 Payment 384). Capacity is only
    // prior Paid — do not inflate open above the bill or prepay a later invoice.
    const beforeUnpay = left;
    const newestPaid = [...invoices].sort((leftInv, rightInv) => {
      const byDate = String(rightInv.invoice_date || "").localeCompare(String(leftInv.invoice_date || ""));
      if (byDate !== 0) return byDate;
      return String(rightInv.voucher_number || "").localeCompare(String(leftInv.voucher_number || ""));
    });
    for (const invoice of newestPaid) {
      if (!hasSettlementAmount(left)) break;
      if (!paymentCanSettleInvoice(event, invoice)) continue;
      left -= unpayInvoice(event, invoice, left, { is_payment: true });
    }
    paymentAppliedToSales += Math.max(0, beforeUnpay - left);
    if (hasSettlementAmount(left)) unmatchedReceiptAmount += left;
    return left;
  }

  function applyDebitReceiptReversal(event) {
    let left = toNumber(event.amount);
    // Cash already paid the oldest invoices. A debit reduces the receipt, so
    // the open balance stays on the newest bill.
    const newestPaid = [...invoices].sort((leftInv, rightInv) => {
      const byDate = String(rightInv.invoice_date || "").localeCompare(String(leftInv.invoice_date || ""));
      if (byDate !== 0) return byDate;
      return String(rightInv.voucher_number || "").localeCompare(String(leftInv.voucher_number || ""));
    });
    for (const invoice of newestPaid) {
      if (!(left > SETTLEMENT_DUST)) break;
      left -= unpayInvoice(event, invoice, left);
    }
    if (left > SETTLEMENT_DUST) unmatchedReceiptAmount -= left;
  }

  // Payments close Purchases before any sales credit is replayed, so a covered
  // Purchase does not also reduce AR. Register every purchase first so a Payment
  // can settle one booked a few days later (1620: 117 → 29). The uncovered
  // remainder is a party credit on the purchase date and is applied with
  // receipts, not after them.
  const paymentSalesEvents = [];
  for (const event of events) {
    if (event.kind !== "purchase") continue;
    purchases.push({
      purchase_date: event.date,
      vch_no: event.vch_no || "",
      amount: event.amount,
      remaining: event.amount,
    });
  }
  for (const event of events) {
    if (event.kind !== "payment") continue;
    const left = applyPaymentToPurchases(event);
    if (hasSettlementAmount(left)) {
      paymentSalesEvents.push({
        ...event,
        kind: "payment_sales",
        amount: left,
      });
    }
  }

  const arEvents = [
    ...events.filter((event) => (
      event.kind === "credit_note"
      || event.kind === "receipt"
      || event.kind === "receipt_reversal"
    )),
    ...purchases
      .filter((purchase) => hasSettlementAmount(purchase.remaining))
      .map((purchase) => ({
        kind: "purchase_credit",
        date: purchase.purchase_date,
        amount: toNumber(purchase.remaining),
        vch_no: purchase.vch_no || "",
        purchase,
      })),
    ...paymentSalesEvents,
  ].sort((left, right) => {
    if (left.date !== right.date) return left.date.localeCompare(right.date);
    const kindRank = (kind) => (
      kind === "credit_note" ? 0
        : kind === "purchase_credit" ? 1
          : kind === "receipt" ? 2
            : kind === "payment_sales" ? 3
              : 4
    );
    const rankDelta = kindRank(left.kind) - kindRank(right.kind);
    if (rankDelta !== 0) return rankDelta;
    return String(left.vch_no || left.voucher_number || "").localeCompare(
      String(right.vch_no || right.voucher_number || ""),
    );
  });

  for (const event of arEvents) {
    if (event.kind === "receipt_reversal") continue;
    let remaining = event.amount;

    if (event.kind === "purchase_credit") {
      for (const invoice of invoices) {
        if (!hasSettlementAmount(remaining)) break;
        if (invoice.invoice_date && event.date && invoice.invoice_date > event.date) continue;
        remaining = applyToInvoice(event, invoice, remaining);
      }
      if (event.purchase) event.purchase.remaining = remaining;
      continue;
    }

    if (event.kind === "payment_sales") {
      applyPaymentLeftoverToSales(event, remaining);
      continue;
    }

    // Referenced credit notes settle the named Ref. No. first (including
    // compound refs like NFD/1341-1340). Leftover (bill already paid, or the
    // note is larger than the bill) then follows oldest-open FIFO elsewhere.
    if (event.kind === "credit_note") {
      const referencedVouchers = parseCreditNoteReferences(event.reference);
      if (referencedVouchers.length) {
        const namedSet = new Set(referencedVouchers);
        for (const named of referencedVouchers) {
          for (const invoice of invoices) {
            if (!hasSettlementAmount(remaining)) break;
            if (normalizeRef(invoice.voucher_number) !== named) continue;
            remaining = applyToInvoice(event, invoice, remaining);
          }
        }
        for (const invoice of invoices) {
          if (!hasSettlementAmount(remaining)) break;
          if (namedSet.has(normalizeRef(invoice.voucher_number))) continue;
          remaining = applyToInvoice(event, invoice, remaining);
        }
        continue;
      }
    }

    // Receipts: first receipt after each cash invoice settles that cash bill first.
    if (event.kind === "receipt") {
      // Pre-history credit: only a short advance onto the first invoice is
      // allowed. Older credits (1620 NSTC JV 00072/00068/00077) stay unmatched.
      if (earliestInvoiceDate && event.date && event.date < earliestInvoiceDate) {
        const advanceGap = isoDayOffset(event.date, earliestInvoiceDate);
        if (advanceGap == null || advanceGap > PAYMENT_PURCHASE_ADVANCE_DAYS) {
          if (hasSettlementAmount(remaining)) unmatchedReceiptAmount += remaining;
          continue;
        }
      }
      for (const invoice of invoices) {
        if (!hasSettlementAmount(remaining)) break;
        if (!invoice.is_cash || invoice.cash_first_receipt_used) continue;
        if (!hasSettlementAmount(invoice.remaining)) continue;
        if (receiptBeforeInvoice(event, invoice)) continue;
        // Money taken before the cash sale only belongs to it once every older bill is settled.
        if (event.date < invoice.invoice_date && hasOlderOpenInvoice(invoices, invoice)) continue;
        remaining = applyToInvoice(event, invoice, remaining);
        invoice.cash_first_receipt_used = true;
      }

      // Exact full-bill receipt↔invoice (same amount, still fully open), like
      // Payment↔Purchase Matched. Prefer same-day, then closest earlier bill.
      // Without this, oldest-open FIFO parks an exact receipt on an older open
      // (1171C: 1797→1215 instead of 1411; 1336→898 instead of 1023) and invents
      // a customer Open Δ vs Tally (−1,106.30) while the named bill stays open.
      if (hasSettlementAmount(remaining)) {
        const exactCandidates = invoices
          .filter((invoice) => (
            hasSettlementAmount(invoice.remaining)
            && amountsMatch(invoice.remaining, invoice.amount)
            && amountsMatch(remaining, invoice.remaining)
            && !receiptBeforeInvoice(event, invoice)
            && (!invoice.invoice_date || !event.date || invoice.invoice_date <= event.date)
          ))
          .map((invoice) => {
            const dayGap = Math.abs(isoDayOffset(invoice.invoice_date, event.date) ?? 9999);
            return {
              invoice,
              sameDay: invoice.invoice_date === event.date,
              dayGap,
            };
          })
          .sort((left, right) => {
            if (left.sameDay !== right.sameDay) return left.sameDay ? -1 : 1;
            if (left.dayGap !== right.dayGap) return left.dayGap - right.dayGap;
            if (left.invoice.invoice_date !== right.invoice.invoice_date) {
              return left.invoice.invoice_date.localeCompare(right.invoice.invoice_date);
            }
            return String(left.invoice.voucher_number || "")
              .localeCompare(String(right.invoice.voucher_number || ""));
          });
        const exact = exactCandidates[0];
        if (exact) {
          remaining = applyToInvoice(event, exact.invoice, remaining);
        }
      }
    }

    // Balance (receipts + unreferenced CNs): normal oldest-open FIFO.
    for (const invoice of invoices) {
      if (!hasSettlementAmount(remaining)) break;
      remaining = applyToInvoice(event, invoice, remaining);
    }

    if (event.kind === "receipt" && hasSettlementAmount(remaining)) {
      unmatchedReceiptAmount += remaining;
    }
  }

  events
    .filter((event) => event.kind === "receipt_reversal")
    .forEach((event) => applyDebitReceiptReversal(event));

  return {
    invoices,
    allocations,
    creditNoteAllocations,
    purchaseAllocations,
    purchaseSalesAllocations,
    matchedPurchasePayments,
    paymentUnmatchedRefunds,
    purchases,
    paymentAppliedToPurchases,
    paymentAppliedToSales,
    paymentRefundedUnmatched,
    unmatchedReceiptAmount,
    reversedInvoices: reversals,
    reversedSaleRefunds,
    cancelledReceiptKeys,
  };
}

function summarizeOutstandingUnpaid(outstandingCustomer = null, outstandingInvoices = [], todayIso) {
  const invoices = (Array.isArray(outstandingInvoices) ? outstandingInvoices : [])
    .map((invoice) => {
      const pending = toNumber(invoice?.pending_amount);
      if (pending <= 0) return null;
      const invoiceDate = dateOnly(invoice?.invoice_date);
      const overdueDays = resolveOverdueDaysFromDueDate(invoice, todayIso);
      // Prefer the outstanding file's invoice age so Unpaid / oldest matches the upload table.
      const invoiceDays = resolveInvoiceDays(invoice, todayIso);
      const calendarDays = invoiceDate ? (isoDaysBetween(todayIso, invoiceDate) || 0) : 0;
      const openDays = invoiceDays > 0 ? invoiceDays : calendarDays;
      return {
        invoice_date: invoiceDate,
        ref_no: String(invoice?.ref_no || "").trim(),
        pending_amount: pending,
        open_days: openDays,
        overdue_days: overdueDays,
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.open_days - left.open_days || right.pending_amount - left.pending_amount);

  // Prefer invoice / bucket totals so Unpaid Bills matches the outstanding tables
  // (customer total_outstanding can be a rounded/header figure off by ~1).
  const invoiceSum = invoices.reduce((total, row) => total + row.pending_amount, 0);
  const bucketSum = Object.values(outstandingCustomer?.buckets || {}).reduce(
    (total, value) => total + toNumber(value),
    0,
  );
  const headerTotal = toNumber(outstandingCustomer?.total_outstanding);
  const totalOutstanding = invoiceSum > 0
    ? invoiceSum
    : (bucketSum > 0 ? bucketSum : headerTotal);
  const openInvoiceCount = invoices.length > 0
    ? invoices.length
    : (toNumber(outstandingCustomer?.open_invoices) || 0);
  const oldestOpenDays = invoices.length ? invoices[0].open_days : 0;
  const overdueCount = invoices.filter((row) => row.overdue_days > 0).length;

  return {
    totalOutstanding,
    openInvoiceCount,
    oldestOpenDays,
    overdueCount,
    invoices,
  };
}

/**
 * Days observations for amount-weighted avg days to pay.
 * Paid chunks use sales→receipt days. Open unpaid use current age, but only
 * when older than the paid-only average so fresh large invoices cannot pull
 * the avg down — open age can raise the metric, never reduce it.
 * Cash vouchers (RC/DC/JC and CASH voucher types) are omitted.
 *
 * @param {number|null} [minOpenDaysExclusive] When set, open invoices with
 *   open_days <= this floor are excluded from the blend.
 */
export function buildDaysToPayObservations({
  allocations = [],
  openInvoices = [],
  minOpenDaysExclusive = null,
} = {}) {
  const observations = [];
  const openFloor = minOpenDaysExclusive == null ? null : Number(minOpenDaysExclusive);

  (Array.isArray(allocations) ? allocations : []).forEach((row) => {
    if (isExcludedFromAvgDays(row)) return;
    const amount = toNumber(row?.amount);
    const days = Number(row?.days);
    if (amount > 0.009 && Number.isFinite(days) && days >= 0) {
      observations.push({ amount, days, source: "paid" });
    }
  });

  (Array.isArray(openInvoices) ? openInvoices : []).forEach((row) => {
    if (isExcludedFromAvgDays(row)) return;
    const amount = toNumber(row?.pending_amount ?? row?.remaining);
    const days = Number(row?.open_days);
    if (!(amount > 0.009 && Number.isFinite(days) && days >= 0)) return;
    if (openFloor != null && Number.isFinite(openFloor) && !(days > openFloor)) return;
    observations.push({ amount, days, source: "open" });
  });

  return observations;
}

export function weightedAverageDays(observations = []) {
  const totalAmount = (Array.isArray(observations) ? observations : [])
    .reduce((total, row) => total + toNumber(row.amount), 0);
  if (totalAmount <= 0.009) return null;
  const weighted = observations.reduce(
    (total, row) => total + (Number(row.days) * toNumber(row.amount)),
    0,
  );
  return weighted / totalAmount;
}

/**
 * First day of the month that starts the rolling historic-performance avg-days
 * window (same span as the BI performance months helper).
 */
export function avgDaysHistoricPerformanceFromIso(todayIso = new Date().toISOString().slice(0, 10)) {
  const today = dateOnly(todayIso) || getKsaDateString();
  const currentMonth = /^\d{4}-\d{2}-\d{2}$/.test(today)
    ? today.slice(0, 7)
    : ksaMonthKey();
  const fromMonth = shiftMonthKey(currentMonth, -HISTORIC_PERFORMANCE_MONTHS);
  return fromMonth ? `${fromMonth}-01` : "";
}

export function filterPaymentLedgerFromDate({
  transactions = [],
  receipts = [],
  outstandingInvoices = [],
  fromIso = "",
} = {}) {
  const from = dateOnly(fromIso);
  if (!from) {
    return {
      transactions: Array.isArray(transactions) ? transactions : [],
      receipts: Array.isArray(receipts) ? receipts : [],
      outstandingInvoices: Array.isArray(outstandingInvoices) ? outstandingInvoices : [],
    };
  }
  const onOrAfter = (value) => {
    const iso = dateOnly(value);
    return iso && iso >= from;
  };
  return {
    transactions: (Array.isArray(transactions) ? transactions : [])
      .filter((row) => onOrAfter(row?.transaction_date)),
    receipts: (Array.isArray(receipts) ? receipts : [])
      .filter((row) => onOrAfter(row?.receipt_date)),
    outstandingInvoices: (Array.isArray(outstandingInvoices) ? outstandingInvoices : [])
      .filter((row) => onOrAfter(row?.invoice_date)),
  };
}

export function emptyPaymentBehavior() {
  return {
    avgDaysToPay: null,
    avgDaysPaidOnly: null,
    medianDaysToPay: null,
    avgDaysToPay6m: null,
    avgDaysPaidOnly6m: null,
    medianDaysToPay6m: null,
    openAmountInAvg6m: 0,
    avgDays6mFromDate: "",
    paidAllocationCount: 0,
    paidAmount: 0,
    openAmountInAvg: 0,
    matchedInvoiceCount: 0,
    unpaidFromSalesCount: 0,
    unpaidFromSalesAmount: 0,
    oldestUnpaidFromSalesDays: 0,
    outstandingTotal: 0,
    outstandingOpenInvoices: 0,
    outstandingOldestDays: 0,
    outstandingOverdueCount: 0,
    summaryLabel: "Payment days unavailable",
  };
}

function buildPaymentBehaviorCore({
  transactions = [],
  receipts = [],
  outstandingCustomer = null,
  outstandingInvoices = [],
  todayIso = new Date().toISOString().slice(0, 10),
} = {}) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const ledgerTransactions = augmentTransactionsWithMissingReferencedSales(
    transactions,
    outstandingInvoices,
  );
  const { invoices, allocations } = matchPaymentsFifo(ledgerTransactions, receipts);
  const unpaidFromSales = invoices
    .filter((invoice) => toNumber(invoice.remaining) > 0.009)
    .map((invoice) => ({
      ...invoice,
      pending_amount: toNumber(invoice.remaining),
      open_days: isoDaysBetween(today, invoice.invoice_date) || 0,
    }))
    .sort((left, right) => right.open_days - left.open_days);

  const outstanding = summarizeOutstandingUnpaid(outstandingCustomer, outstandingInvoices, today);
  const cashRefs = new Set(
    invoices
      .filter((invoice) => invoice.exclude_from_avg_days || invoice.is_cash)
      .map((invoice) => normalizeRef(invoice.voucher_number))
      .filter(Boolean),
  );
  const keepForAvgDays = (row) => !isExcludedFromAvgDays(row, cashRefs);
  // Prefer outstanding upload rows (book truth) for open age; else FIFO residual.
  const openForAvg = (
    outstanding.invoices.length > 0 ? outstanding.invoices : unpaidFromSales
  ).filter(keepForAvgDays);

  const paidObservations = buildDaysToPayObservations({
    allocations: allocations.filter(keepForAvgDays),
    openInvoices: [],
  });
  const paidAmount = paidObservations.reduce((total, row) => total + row.amount, 0);
  const paidAvgRaw = weightedAverageDays(paidObservations);
  const avgDaysPaidOnly = roundDays(paidAvgRaw);

  // Only open invoices older than paid-only avg can enter the blend.
  // With no paid history, all open invoices are included (no floor to spoil).
  const openFloor = paidAvgRaw != null ? paidAvgRaw : null;
  const blendedObservations = buildDaysToPayObservations({
    allocations: allocations.filter(keepForAvgDays),
    openInvoices: openForAvg,
    minOpenDaysExclusive: openFloor,
  });

  const openAmountInAvg = blendedObservations
    .filter((row) => row.source === "open")
    .reduce((total, row) => total + row.amount, 0);

  const avgDaysToPay = roundDays(weightedAverageDays(blendedObservations));
  const medianDaysToPay = roundDays(median(blendedObservations.map((row) => row.days)));
  const matchedInvoiceCount = new Set(
    allocations.map((row) => `${row.invoice_date}::${row.voucher_number}`),
  ).size;

  let summaryLabel = "Payment days unavailable";
  if (avgDaysToPay != null) {
    summaryLabel = `Avg ${avgDaysToPay} days to pay`;
    if (openAmountInAvg > 0.009) {
      summaryLabel += " (paid + open older than paid avg)";
    } else {
      summaryLabel += " from receipts";
    }
    if (medianDaysToPay != null && medianDaysToPay !== avgDaysToPay) {
      summaryLabel += ` · median ${medianDaysToPay}`;
    }
    if (
      avgDaysPaidOnly != null
      && openAmountInAvg > 0.009
      && avgDaysPaidOnly !== avgDaysToPay
    ) {
      summaryLabel += ` · paid-only ${avgDaysPaidOnly}d`;
    }
  }

  if (outstanding.totalOutstanding > 0) {
    summaryLabel += avgDaysToPay != null ? " · " : "";
    summaryLabel += `Unpaid ${outstanding.totalOutstanding.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
    if (outstanding.oldestOpenDays > 0) {
      summaryLabel += ` / oldest open ${outstanding.oldestOpenDays}d`;
    }
  } else if (unpaidFromSales.length > 0) {
    const unpaidAmount = unpaidFromSales.reduce((total, row) => total + toNumber(row.remaining), 0);
    summaryLabel += avgDaysToPay != null ? " · " : "";
    summaryLabel += `Open sales ${unpaidAmount.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
    if (unpaidFromSales[0]?.open_days > 0) {
      summaryLabel += ` / oldest open ${unpaidFromSales[0].open_days}d`;
    }
  }

  return {
    avgDaysToPay,
    avgDaysPaidOnly,
    medianDaysToPay,
    avgDaysToPay6m: null,
    avgDaysPaidOnly6m: null,
    medianDaysToPay6m: null,
    openAmountInAvg6m: 0,
    avgDays6mFromDate: "",
    paidAllocationCount: allocations.length,
    paidAmount,
    openAmountInAvg,
    matchedInvoiceCount,
    unpaidFromSalesCount: unpaidFromSales.length,
    unpaidFromSalesAmount: unpaidFromSales.reduce((total, row) => total + toNumber(row.remaining), 0),
    oldestUnpaidFromSalesDays: unpaidFromSales[0]?.open_days || 0,
    outstandingTotal: outstanding.totalOutstanding,
    outstandingOpenInvoices: outstanding.openInvoiceCount,
    outstandingOldestDays: outstanding.oldestOpenDays,
    outstandingOverdueCount: outstanding.overdueCount,
    summaryLabel,
  };
}

/**
 * Combine sales+receipt FIFO days-to-pay with outstanding unpaid bill stats.
 * Avg days starts from paid receipts, then blends only open unpaid invoices
 * older than that paid-only avg (so open age can raise, never reduce, the avg).
 * Paid-only avg is kept as avgDaysPaidOnly for comparison.
 * Also computes a parallel 6-month window (sales + receipts + open from that
 * from-date) exposed as avgDaysToPay6m / avgDaysPaidOnly6m.
 */
export function buildPaymentBehavior({
  transactions = [],
  receipts = [],
  outstandingCustomer = null,
  outstandingInvoices = [],
  todayIso = new Date().toISOString().slice(0, 10),
  includeSixMonthWindow = true,
} = {}) {
  const lifetime = buildPaymentBehaviorCore({
    transactions,
    receipts,
    outstandingCustomer,
    outstandingInvoices,
    todayIso,
  });

  if (!includeSixMonthWindow) {
    return lifetime;
  }

  const fromIso = avgDaysHistoricPerformanceFromIso(todayIso);
  const windowed = filterPaymentLedgerFromDate({
    transactions,
    receipts,
    outstandingInvoices,
    fromIso,
  });
  const six = buildPaymentBehaviorCore({
    transactions: windowed.transactions,
    receipts: windowed.receipts,
    outstandingCustomer,
    outstandingInvoices: windowed.outstandingInvoices,
    todayIso,
  });

  let summaryLabel = lifetime.summaryLabel;
  if (six.avgDaysToPay != null) {
    const hasLifetime = lifetime.avgDaysToPay != null
      || (summaryLabel && summaryLabel !== "Payment days unavailable");
    summaryLabel += hasLifetime
      ? ` · ${HISTORIC_PERFORMANCE_SHORT_LABEL} ${six.avgDaysToPay}`
      : `Avg ${six.avgDaysToPay} days to pay (${HISTORIC_PERFORMANCE_SHORT_LABEL})`;
  }

  return {
    ...lifetime,
    avgDaysToPay6m: six.avgDaysToPay,
    avgDaysPaidOnly6m: six.avgDaysPaidOnly,
    medianDaysToPay6m: six.medianDaysToPay,
    openAmountInAvg6m: six.openAmountInAvg,
    avgDays6mFromDate: fromIso,
    summaryLabel,
  };
}

export function formatPaymentDaysLabel(behavior) {
  if (!behavior || behavior.avgDaysToPay == null) {
    if (behavior?.avgDaysToPay6m != null) return `${HISTORIC_PERFORMANCE_SHORT_LABEL} ${behavior.avgDaysToPay6m} days`;
    return "—";
  }
  if (behavior.avgDaysToPay6m != null) {
    return `${behavior.avgDaysToPay} days · ${HISTORIC_PERFORMANCE_SHORT_LABEL} ${behavior.avgDaysToPay6m}`;
  }
  return `${behavior.avgDaysToPay} days`;
}

/** Compact dual label for PDF / one-line summaries. */
export function formatAvgDaysDualLine(behavior, {
  lifetimePrefix = "Avg days to pay",
  sixMonthLabel = HISTORIC_PERFORMANCE_SHORT_LABEL,
} = {}) {
  if (!behavior) return "";
  const lifetime = behavior.avgDaysToPay;
  const six = behavior.avgDaysToPay6m;
  if (lifetime == null && six == null) return "";
  if (lifetime != null && six != null) {
    return `${lifetimePrefix}: ${lifetime} lifetime · ${six} (${sixMonthLabel})`;
  }
  if (lifetime != null) return `${lifetimePrefix}: ${lifetime}`;
  return `${lifetimePrefix}: ${six} (${sixMonthLabel})`;
}

/**
 * Compare Tally/outstanding book settlement vs FIFO receipt allocation per invoice.
 * paid_delta > 0 means FIFO put more cash on this bill than outstanding implies.
 * The counterpart usually appears as paid_delta < 0 on other invoices (or unmatched receipts).
 */
export function buildTallyFifoDiscrepancies(invoiceRows = [], {
  unmatchedReceiptAmount = 0,
  hasOutstandingRows = false,
} = {}) {
  if (!hasOutstandingRows) {
    return {
      rows: [],
      totals: {
        book_paid: 0,
        fifo_paid: 0,
        paid_delta: 0,
        book_open: 0,
        fifo_open: 0,
        open_delta: 0,
        over_allocated: 0,
        under_allocated: 0,
        unmatched_receipt_amount: toNumber(unmatchedReceiptAmount),
        discrepancy_count: 0,
      },
    };
  }

  const rows = (Array.isArray(invoiceRows) ? invoiceRows : [])
    .map((row) => {
      const salesIncl = toNumber(row.gross_amount_incl_vat ?? row.amount_incl_vat);
      const fifoPaid = toNumber(row.fifo_paid);
      const fifoOpen = row.fifo_remaining == null
        ? Math.max(0, salesIncl - fifoPaid - toNumber(row.credit_note_settled))
        : toNumber(row.fifo_remaining);
      // Book side comes from outstanding upload when present — not from forced Paid/Open.
      const hasBookOpen = row.outstanding_pending != null;
      const bookOpen = hasBookOpen ? toNumber(row.outstanding_pending) : fifoOpen;
      const bookPaid = hasBookOpen ? Math.max(0, salesIncl - bookOpen) : fifoPaid;
      const paidDelta = fifoPaid - bookPaid;
      const openDelta = fifoOpen - bookOpen;
      if (Math.abs(paidDelta) <= 0.02 && Math.abs(openDelta) <= 0.02) return null;

      let note = "";
      if (paidDelta > 0.02) {
        note = "FIFO over-allocated cash to this bill vs Tally outstanding";
      } else if (paidDelta < -0.02) {
        note = "FIFO under-allocated cash to this bill vs Tally outstanding";
      } else if (openDelta > 0.02) {
        note = "FIFO open higher than Tally outstanding";
      } else {
        note = "FIFO open lower than Tally outstanding";
      }

      const receiptChunks = (Array.isArray(row.settlements) ? row.settlements : []).map((chunk) => ({
        receipt_date: chunk.receipt_date,
        vch_no: chunk.vch_no || "",
        amount: toNumber(chunk.amount),
        days: chunk.days,
        is_payment: Boolean(chunk.is_payment),
      }));

      return {
        invoice_date: row.invoice_date,
        voucher_number: row.voucher_number,
        sales_incl_vat: salesIncl,
        book_paid: bookPaid,
        fifo_paid: fifoPaid,
        paid_delta: paidDelta,
        book_open: bookOpen,
        fifo_open: fifoOpen,
        open_delta: openDelta,
        note,
        receipt_chunks: receiptChunks,
      };
    })
    .filter(Boolean)
    .sort((left, right) => Math.abs(right.paid_delta) - Math.abs(left.paid_delta)
      || Math.abs(right.open_delta) - Math.abs(left.open_delta)
      || String(left.invoice_date || "").localeCompare(String(right.invoice_date || "")));

  const overAllocated = rows
    .filter((row) => row.paid_delta > 0.02)
    .reduce((total, row) => total + row.paid_delta, 0);
  const underAllocated = rows
    .filter((row) => row.paid_delta < -0.02)
    .reduce((total, row) => total + row.paid_delta, 0);

  return {
    rows,
    totals: {
      book_paid: rows.reduce((total, row) => total + row.book_paid, 0),
      fifo_paid: rows.reduce((total, row) => total + row.fifo_paid, 0),
      paid_delta: rows.reduce((total, row) => total + row.paid_delta, 0),
      book_open: rows.reduce((total, row) => total + row.book_open, 0),
      fifo_open: rows.reduce((total, row) => total + row.fifo_open, 0),
      open_delta: rows.reduce((total, row) => total + row.open_delta, 0),
      over_allocated: overAllocated,
      under_allocated: underAllocated,
      unmatched_receipt_amount: toNumber(unmatchedReceiptAmount),
      discrepancy_count: rows.length,
    },
  };
}

/**
 * Tally outstanding vs computed outstanding (cash FIFO + allocated credit notes).
 * computed_open = max(0, sales − cash_fifo − credit_notes).
 * Gaps that remain after CN are true book vs calculation differences.
 */
export function buildTallyVsComputedOutstanding(invoiceRows = [], {
  unmatchedReceiptAmount = 0,
  unmatchedCreditNoteAmount = 0,
  hasOutstandingRows = false,
} = {}) {
  const emptyTotals = {
    sales_incl_vat: 0,
    cash_settled: 0,
    credit_note_settled: 0,
    computed_settled: 0,
    computed_open: 0,
    sales_compared: 0,
    tally_open: 0,
    open_delta: 0,
    computed_higher: 0,
    computed_lower: 0,
    discrepancy_count: 0,
    unmatched_receipt_amount: toNumber(unmatchedReceiptAmount),
    unmatched_credit_note_amount: toNumber(unmatchedCreditNoteAmount),
    has_outstanding_rows: Boolean(hasOutstandingRows),
  };

  const allRows = (Array.isArray(invoiceRows) ? invoiceRows : []).map((row) => {
    // A Tally bill with no SFA sale behind it is a Tally-only line. Its amount_incl_vat is the
    // Tally pending amount, so it must not count as SFA sales here: otherwise Machine Open equals
    // Tally Open and the missing sale never shows as a customer difference.
    const unbackedTallyBill = row.open_source === "outstanding";
    const salesIncl = unbackedTallyBill
      ? 0
      : toNumber(row.gross_amount_incl_vat ?? row.amount_incl_vat);
    const cashSettled = toNumber(row.fifo_paid);
    const creditChunks = (Array.isArray(row.fifo_credit_notes)
      ? row.fifo_credit_notes
      : Array.isArray(row.credit_notes) ? row.credit_notes : []).map((chunk) => ({
      credit_date: chunk.credit_date,
      voucher_number: chunk.voucher_number || "",
      amount: toNumber(chunk.amount),
    }));
    const creditNoteSettled = creditChunks.reduce((total, chunk) => total + toNumber(chunk.amount), 0);
    const computedSettled = cashSettled + creditNoteSettled;
    const computedOpen = unbackedTallyBill
      ? 0
      : row.fifo_remaining == null
        ? Math.max(0, salesIncl - computedSettled)
        : Math.max(0, toNumber(row.fifo_remaining));
    const tallyKnown = hasOutstandingRows && row.outstanding_pending != null;
    const tallyOpen = tallyKnown ? toNumber(row.outstanding_pending) : computedOpen;
    // "Sales vs bill" wording only when the open balance still tracks that bill.
    // A paid invoice with a matching Tally face amount is an open-balance gap.
    const hasTallyBill = tallyKnown && Math.abs(tallyOpen) > OUTSTANDING_RECONCILE_TOLERANCE
      && Math.abs(salesIncl - tallyOpen) <= 1
      && Math.abs(computedOpen - tallyOpen) <= 1;
    const openDelta = settlementSalesBillDelta({
      outstanding_pending: tallyKnown ? tallyOpen : null,
      gross_amount_incl_vat: salesIncl,
      remaining: computedOpen,
    }) ?? 0;
    const sfaCompared = roundMoney(tallyOpen + openDelta);
    const receiptChunks = (Array.isArray(row.settlements) ? row.settlements : []).map((chunk) => ({
      receipt_date: chunk.receipt_date,
      vch_no: chunk.vch_no || "",
      amount: toNumber(chunk.amount),
      days: chunk.days,
      is_payment: Boolean(chunk.is_payment),
    }));

    let status = "Match";
    let note = hasTallyBill
      ? "SFA sales amount matches the Tally bill"
      : "Computed open (cash + CN) matches Tally outstanding";
    if (!hasOutstandingRows) {
      status = "Computed only";
      note = "No outstanding upload rows — showing computed open only";
    } else if (openDelta > OUTSTANDING_RECONCILE_TOLERANCE) {
      status = "Computed higher";
      note = hasTallyBill
        ? "SFA sales amount is higher than the Tally bill"
        : "Computed open is higher than Tally — missing cash/CN in history, or Tally settled this bill differently";
    } else if (openDelta < -OUTSTANDING_RECONCILE_TOLERANCE) {
      status = "Computed lower";
      note = hasTallyBill
        ? "SFA sales amount is lower than the Tally bill"
        : "Computed open is lower than Tally — extra cash/CN applied here, or Tally still shows pending";
    } else if (creditNoteSettled > 0.02 && Math.abs(toNumber(row.fifo_remaining ?? (salesIncl - cashSettled)) - tallyOpen) > 0.02) {
      note = "Cash FIFO alone would differ; credit notes close the gap to Tally";
    }
    if (unbackedTallyBill && openDelta < -OUTSTANDING_RECONCILE_TOLERANCE) {
      note = "Tally shows this bill open but SFA has no matching sale";
    }

    return {
      invoice_date: row.invoice_date,
      voucher_number: row.voucher_number,
      sales_incl_vat: salesIncl,
      cash_settled: cashSettled,
      credit_note_settled: creditNoteSettled,
      computed_settled: computedSettled,
      computed_open: computedOpen,
      sfa_compared: sfaCompared,
      tally_open: tallyOpen,
      open_delta: openDelta,
      status,
      note,
      receipt_chunks: receiptChunks,
      credit_chunks: creditChunks,
      has_gap: Math.abs(openDelta) > OUTSTANDING_RECONCILE_TOLERANCE,
    };
  });

  const gapRows = hasOutstandingRows
    ? allRows.filter((row) => row.has_gap)
    : [];

  const rowsForTotals = hasOutstandingRows ? allRows : allRows;
  const discrepancyRows = hasOutstandingRows
    ? [...gapRows].sort((left, right) => Math.abs(right.open_delta) - Math.abs(left.open_delta)
      || String(left.invoice_date || "").localeCompare(String(right.invoice_date || "")))
    : [...allRows].sort((left, right) => String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""))
      || String(left.voucher_number || "").localeCompare(String(right.voucher_number || "")));

  const computedHigher = gapRows
    .filter((row) => row.open_delta > OUTSTANDING_RECONCILE_TOLERANCE)
    .reduce((total, row) => total + row.open_delta, 0);
  const computedLower = gapRows
    .filter((row) => row.open_delta < -OUTSTANDING_RECONCILE_TOLERANCE)
    .reduce((total, row) => total + row.open_delta, 0);

  return {
    rows: discrepancyRows,
    allRows: rowsForTotals,
    totals: {
      sales_incl_vat: rowsForTotals.reduce((total, row) => total + row.sales_incl_vat, 0),
      cash_settled: rowsForTotals.reduce((total, row) => total + row.cash_settled, 0),
      credit_note_settled: rowsForTotals.reduce((total, row) => total + row.credit_note_settled, 0),
      computed_settled: rowsForTotals.reduce((total, row) => total + row.computed_settled, 0),
      computed_open: rowsForTotals.reduce((total, row) => total + row.computed_open, 0),
      sales_compared: rowsForTotals.reduce((total, row) => total + row.sfa_compared, 0),
      tally_open: rowsForTotals.reduce((total, row) => total + row.tally_open, 0),
      open_delta: rowsForTotals.reduce((total, row) => total + row.open_delta, 0),
      computed_higher: computedHigher,
      computed_lower: computedLower,
      discrepancy_count: gapRows.length,
      unmatched_receipt_amount: toNumber(unmatchedReceiptAmount),
      unmatched_credit_note_amount: toNumber(unmatchedCreditNoteAmount),
      has_outstanding_rows: Boolean(hasOutstandingRows),
    },
  };
}

/**
 * Detailed customer settlement view: invoices, FIFO payment chunks, and datewise sales/collections.
 * Referenced credit notes settle the named Ref. No. first, then leftover oldest-open FIFO.
 * Paid = cash FIFO + CN settlements; nested credit notes under an invoice show in the Paid column.
 * Unreferenced orphans follow oldest-open FIFO with cash. Outstanding upload is kept on each row
 * for Tally comparison — it does not rewrite Paid/Open.
 * Cash FIFO alone drives payment-days; avg days also includes open unpaid older than the paid-only
 * avg (open age can raise, never reduce, the metric).
 * Invoices reversed immediately by credit notes are listed separately and excluded from avg days.
 */
export function buildPaymentSettlementLedger({
  transactions = [],
  receipts = [],
  outstandingCustomer = null,
  outstandingInvoices = [],
  todayIso = new Date().toISOString().slice(0, 10),
} = {}) {
  const today = dateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const ledgerTransactions = augmentTransactionsWithMissingReferencedSales(
    transactions,
    outstandingInvoices,
  );
  const {
    invoices,
    allocations,
    creditNoteAllocations,
    purchaseAllocations = [],
    purchaseSalesAllocations = [],
    matchedPurchasePayments = [],
    purchases = [],
    paymentAppliedToPurchases = 0,
    paymentAppliedToSales = 0,
    paymentRefundedUnmatched = 0,
    paymentUnmatchedRefunds = [],
    unmatchedReceiptAmount,
    reversedInvoices = [],
    reversedSaleRefunds = [],
    cancelledReceiptKeys = new Set(),
  } = matchPaymentsFifo(ledgerTransactions, receipts);
  const summary = buildPaymentBehavior({
    transactions: ledgerTransactions,
    receipts,
    outstandingCustomer,
    outstandingInvoices,
    todayIso: today,
  });
  const outstanding = summarizeOutstandingUnpaid(outstandingCustomer, outstandingInvoices, today);
  const outstandingByRef = new Map();
  outstanding.invoices.forEach((row) => {
    const key = normalizeRef(row.ref_no);
    if (!key) return;
    outstandingByRef.set(key, row);
  });
  const hasOutstandingRows = outstanding.invoices.length > 0;

  const settlementsByInvoice = new Map();
  allocations.forEach((row) => {
    const key = invoiceKey(row.invoice_date, row.voucher_number);
    const list = settlementsByInvoice.get(key) || [];
    list.push({ ...row });
    settlementsByInvoice.set(key, list);
  });

  const purchaseSettlementsByInvoice = new Map();
  purchaseSalesAllocations.forEach((row) => {
    const key = invoiceKey(row.invoice_date, row.voucher_number);
    const list = purchaseSettlementsByInvoice.get(key) || [];
    list.push({
      purchase_date: row.purchase_date,
      voucher_number: row.purchase_voucher || "",
      amount: toNumber(row.amount),
    });
    purchaseSettlementsByInvoice.set(key, list);
  });

  const fifoCreditNotesByInvoice = new Map();
  creditNoteAllocations.forEach((row) => {
    const key = invoiceKey(row.invoice_date, row.voucher_number);
    const list = fifoCreditNotesByInvoice.get(key) || [];
    list.push({
      type: "credit_note",
      kind: "Credit Note",
      credit_date: row.credit_date,
      voucher_number: row.credit_voucher,
      amount: toNumber(row.amount),
      amount_excl_vat: toNumber(row.amount_excl_vat ?? row.amount),
      days: null,
    });
    fifoCreditNotesByInvoice.set(key, list);
  });

  const matchedOutstandingRefs = new Set();

  const invoiceRows = invoices.map((invoice) => {
    const key = invoiceKey(invoice.invoice_date, invoice.voucher_number);
    const settlements = (settlementsByInvoice.get(key) || []).sort((left, right) => {
      if (left.receipt_date !== right.receipt_date) {
        return left.receipt_date.localeCompare(right.receipt_date);
      }
      return String(left.vch_no || "").localeCompare(String(right.vch_no || ""));
    });
    const fifoPaid = settlements.reduce((total, row) => total + toNumber(row.amount), 0);
    const fifoCreditNotes = fifoCreditNotesByInvoice.get(key) || [];
    const fifoCreditSettled = fifoCreditNotes.reduce((total, row) => total + toNumber(row.amount), 0);
    const purchaseSettlements = purchaseSettlementsByInvoice.get(key) || [];
    const purchaseSettled = purchaseSettlements.reduce((total, row) => total + toNumber(row.amount), 0);
    const fifoRemaining = toNumber(invoice.remaining);
    const amountExclVat = toNumber(invoice.amount_excl_vat);
    const amountInclVat = toNumber(invoice.amount);
    const grossExclVat = amountExclVat;
    const grossInclVat = amountInclVat;
    const fifoCreditExcl = fifoCreditNotes.reduce(
      (total, row) => total + toNumber(row.amount_excl_vat ?? row.amount),
      0,
    );
    const outstandingMatch = outstandingByRef.get(normalizeRef(invoice.voucher_number)) || null;
    if (outstandingMatch) {
      matchedOutstandingRefs.add(normalizeRef(invoice.voucher_number));
    }

    // Paid = cash FIFO + credit-note settlements + purchase credits. Purchase
    // credits show on the invoice but stay out of avg days.
    const remaining = fifoRemaining;
    const paidAmount = fifoPaid + fifoCreditSettled + purchaseSettled;
    const outstandingPending = hasOutstandingRows
      ? (outstandingMatch ? toNumber(outstandingMatch.pending_amount) : 0)
      : null;
    const openSource = "fifo";

    const positiveFifoPaid = settlements.reduce((total, row) => {
      const amount = toNumber(row.amount);
      return amount > 0 ? total + amount : total;
    }, 0);
    const weightedDays = positiveFifoPaid > 0
      ? settlements.reduce((total, row) => {
        const amount = toNumber(row.amount);
        if (amount <= 0) return total;
        return total + (Number(row.days || 0) * amount);
      }, 0) / positiveFifoPaid
      : null;

    let status = "Open";
    if (remaining <= 0.009) {
      status = amountInclVat > 0.009 || paidAmount > 0.009 || fifoCreditSettled > 0.009
        ? "Paid"
        : "Open";
      if (remaining <= 0.009 && amountInclVat <= 0.009 && paidAmount <= 0.009) status = "Paid";
    } else if ((paidAmount > 0.009 || fifoCreditSettled > 0.009) && remaining > 0.009) {
      status = "Partial";
    }

    const openDays = remaining > 0.009
      ? (
        outstandingMatch?.open_days
        || isoDaysBetween(today, invoice.invoice_date)
        || 0
      )
      : 0;

    return {
      invoice_date: invoice.invoice_date,
      voucher_number: invoice.voucher_number,
      voucher_type: invoice.voucher_type || "",
      is_cash: Boolean(invoice.is_cash),
      amount_excl_vat: amountExclVat,
      amount_incl_vat: amountInclVat,
      gross_amount_excl_vat: grossExclVat,
      gross_amount_incl_vat: grossInclVat,
      paid_amount: paidAmount,
      fifo_paid: fifoPaid,
      credit_note_settled: fifoCreditSettled,
      credit_note_excl_settled: fifoCreditExcl,
      remaining,
      fifo_remaining: fifoRemaining,
      outstanding_pending: outstandingPending,
      open_source: openSource,
      status,
      // Payment days only from receipt FIFO. Cash vouchers and credit notes stay out of the avg.
      payment_days: invoice.exclude_from_avg_days || invoice.is_cash || positiveFifoPaid <= 0.009
        ? null
        : roundDays(weightedDays),
      open_days: openDays,
      items: Array.isArray(invoice.items) ? [...invoice.items] : [],
      item_codes: Array.isArray(invoice.item_codes) ? [...invoice.item_codes] : [],
      settlements,
      purchase_settlements: purchaseSettlements,
      credit_notes: [],
      fifo_credit_notes: fifoCreditNotes,
    };
  });

  // Outstanding refs not found in sales history still belong in Open.
  // A reversed voucher is not a sales invoice. If Tally still has it pending,
  // keep a Tally-only line so Tally Open matches the outstanding file.
  // Wrong Bills Receivable refs (1140 RNFD/0696 vs live RNFD/774) soft-match a
  // unique same-day same-amount open sale before inventing a Sales-0 row.
  const reversedOutstandingRefs = new Set(
    (Array.isArray(reversedInvoices) ? reversedInvoices : [])
      .map((row) => normalizeRef(row.voucher_number))
      .filter(Boolean),
  );
  const softMatchedSaleRefs = new Set();
  outstanding.invoices.forEach((row) => {
    const ref = normalizeRef(row.ref_no);
    if (!ref || matchedOutstandingRefs.has(ref)) return;
    if (reversedOutstandingRefs.has(ref)) {
      invoiceRows.push({
        invoice_date: row.invoice_date || "",
        voucher_number: row.ref_no,
        amount_excl_vat: 0,
        amount_incl_vat: 0,
        gross_amount_excl_vat: 0,
        gross_amount_incl_vat: 0,
        paid_amount: 0,
        fifo_paid: 0,
        credit_note_settled: 0,
        credit_note_excl_settled: 0,
        remaining: 0,
        fifo_remaining: 0,
        outstanding_pending: toNumber(row.pending_amount),
        open_source: "outstanding_reversed",
        tally_only: true,
        status: "Tally",
        payment_days: null,
        open_days: 0,
        settlements: [],
        credit_notes: [],
        fifo_credit_notes: [],
      });
      return;
    }
    const softSale = resolveMisnamedOutstandingSale(row, invoiceRows, {
      matchedRefs: softMatchedSaleRefs,
    });
    if (softSale) {
      softSale.outstanding_pending = toNumber(row.pending_amount);
      softSale.outstanding_ref_alias = String(row.ref_no || "").trim();
      if (row.open_days != null && softSale.open_days == null) {
        softSale.open_days = row.open_days;
      }
      matchedOutstandingRefs.add(ref);
      softMatchedSaleRefs.add(normalizeRef(softSale.voucher_number));
      return;
    }
    invoiceRows.push({
      invoice_date: row.invoice_date || "",
      voucher_number: row.ref_no,
      amount_excl_vat: 0,
      amount_incl_vat: toNumber(row.pending_amount),
      paid_amount: 0,
      fifo_paid: 0,
      credit_note_settled: 0,
      credit_note_excl_settled: 0,
      remaining: toNumber(row.pending_amount),
      fifo_remaining: null,
      outstanding_pending: toNumber(row.pending_amount),
      open_source: "outstanding",
      status: "Open",
      payment_days: null,
      open_days: row.open_days || 0,
      settlements: [],
      credit_notes: [],
      fifo_credit_notes: [],
    });
  });

  invoiceRows.sort((left, right) => {
    if (left.invoice_date !== right.invoice_date) {
      return String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    }
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  const salesByDateMap = new Map();
  const ensureSalesDay = (date) => {
    const current = salesByDateMap.get(date) || {
      date,
      invoice_count: 0,
      sales_excl_vat: 0,
      sales_incl_vat: 0,
      paid_amount: 0,
      open_amount: 0,
      invoices: [],
      credit_notes: [],
    };
    if (!Array.isArray(current.credit_notes)) current.credit_notes = [];
    salesByDateMap.set(date, current);
    return current;
  };
  invoiceRows.forEach((row) => {
    if (!row.invoice_date) return;
    const current = ensureSalesDay(row.invoice_date);
    current.invoice_count += 1;
    current.sales_excl_vat += row.amount_excl_vat;
    current.sales_incl_vat += roundMoney(row.amount_incl_vat);
    current.paid_amount += row.paid_amount;
    current.open_amount += row.remaining;
    current.invoices.push({
      voucher_number: row.voucher_number,
      amount_excl_vat: row.amount_excl_vat,
      amount_incl_vat: row.amount_incl_vat,
      paid_amount: row.paid_amount,
      remaining: row.remaining,
      status: row.status,
    });
  });
  // Immediate reversals leave invoiceRows, so without this a voided day (e.g. 1198
  // on 2025-11-13: 1730 / 43 / 44) would disappear from Datewise entirely.
  (Array.isArray(reversedInvoices) ? reversedInvoices : []).forEach((row) => {
    if (!row.invoice_date) return;
    const current = ensureSalesDay(row.invoice_date);
    current.invoice_count += 1;
    current.sales_excl_vat += toNumber(row.amount_excl_vat);
    current.sales_incl_vat += roundMoney(row.amount_incl_vat);
    current.paid_amount += toNumber(row.amount_incl_vat);
    current.invoices.push({
      voucher_number: row.voucher_number,
      amount_excl_vat: toNumber(row.amount_excl_vat),
      amount_incl_vat: toNumber(row.amount_incl_vat),
      paid_amount: toNumber(row.amount_incl_vat),
      remaining: 0,
      status: "Reversed",
    });
  });
  // Only CNs that actually voided a sale are "Reverses …". A leftover named twin
  // (1224 credit note 121 after 0131 voided 2384) FIFO-settles other bills and must
  // stay on the balance-confirmation ledger — tagging it Reverses drops the credit
  // and inflates closing vs Machine Open / outstanding.
  const voidedInvoiceByCreditNoteKey = new Map();
  (Array.isArray(reversedInvoices) ? reversedInvoices : []).forEach((row) => {
    const key = invoiceKey(row.credit_note_date, row.credit_note_voucher);
    if (!key || voidedInvoiceByCreditNoteKey.has(key)) return;
    voidedInvoiceByCreditNoteKey.set(key, String(row.voucher_number || "").trim());
  });
  const fifoTargetsByCreditNoteKey = new Map();
  creditNoteAllocations.forEach((row) => {
    const key = invoiceKey(row.credit_date, row.credit_voucher);
    if (!key) return;
    const voucher = String(row.voucher_number || "").trim();
    if (!voucher) return;
    const list = fifoTargetsByCreditNoteKey.get(key) || [];
    if (!list.includes(voucher)) list.push(voucher);
    fifoTargetsByCreditNoteKey.set(key, list);
  });
  buildCreditNotes(transactions).forEach((note) => {
    if (!note.credit_date) return;
    const current = ensureSalesDay(note.credit_date);
    const excl = toNumber(note.amount_excl_vat);
    const incl = toNumber(note.amount);
    const noteKey = invoiceKey(note.credit_date, note.voucher_number);
    const voidedVoucher = voidedInvoiceByCreditNoteKey.get(noteKey) || "";
    const appliedTargets = fifoTargetsByCreditNoteKey.get(noteKey) || [];
    let status = note.kind || "Credit Note";
    if (voidedVoucher) {
      status = `Reverses ${voidedVoucher}`;
    } else if (appliedTargets.length) {
      status = `Applied to ${appliedTargets.join(", ")}`;
    } else if (note.reference) {
      status = `Ref ${note.reference}`;
    }
    current.sales_excl_vat -= excl;
    current.sales_incl_vat = roundMoney(current.sales_incl_vat - incl);
    current.credit_notes.push({
      voucher_number: note.voucher_number,
      reference: note.reference || "",
      amount_excl_vat: -excl,
      amount_incl_vat: -incl,
      remaining: 0,
      status,
      kind: note.kind || "Credit Note",
    });
  });

  const applicationsByReceipt = new Map();
  const pushReceiptApplication = (date, vchNo, application) => {
    const key = `${dateOnly(date)}::${String(vchNo || "").trim()}`;
    const list = applicationsByReceipt.get(key) || [];
    list.push(application);
    applicationsByReceipt.set(key, list);
  };
  matchedPurchasePayments.forEach((row) => {
    pushReceiptApplication(row.payment_date, row.payment_voucher, {
      target_kind: "purchase",
      voucher_number: row.purchase_voucher || "",
      target_date: row.purchase_date || "",
      amount: toNumber(row.amount),
      status: row.status || "Matched",
    });
  });
  purchaseAllocations.forEach((row) => {
    pushReceiptApplication(row.payment_date, row.vch_no, {
      target_kind: "purchase",
      voucher_number: row.purchase_voucher || "",
      target_date: row.purchase_date || "",
      amount: toNumber(row.amount),
      status: "Applied",
    });
  });
  allocations.forEach((row) => {
    pushReceiptApplication(row.receipt_date, row.vch_no, {
      target_kind: "sales",
      voucher_number: row.voucher_number || "",
      target_date: row.invoice_date || "",
      amount: toNumber(row.amount),
      status: "Applied",
    });
  });
  reversedSaleRefunds.forEach((row) => {
    if (row.receipt_date && row.receipt_voucher) {
      pushReceiptApplication(row.receipt_date, row.receipt_voucher, {
        target_kind: "sales",
        voucher_number: row.invoice_voucher || "",
        target_date: row.invoice_date || "",
        amount: toNumber(row.receipt_amount || row.amount),
        status: "Reversed",
      });
    }
    if (row.payment_date && row.payment_voucher) {
      pushReceiptApplication(row.payment_date, row.payment_voucher, {
        target_kind: "sales",
        voucher_number: row.invoice_voucher || "",
        target_date: row.invoice_date || "",
        amount: toNumber(row.amount),
        status: row.status || "Refund",
      });
    }
  });
  paymentUnmatchedRefunds.forEach((row) => {
    pushReceiptApplication(row.payment_date, row.payment_voucher, {
      target_kind: row.target_kind || (row.invoice_voucher ? "sales" : "unmatched"),
      voucher_number: row.invoice_voucher || "",
      target_date: row.invoice_date || "",
      amount: toNumber(row.amount),
      status: row.status || "Refund",
      unmatched_collection: true,
    });
  });

  const collectionsByDateMap = new Map();
  buildSortedReceipts(receipts).forEach((row) => {
    const signed = toNumber(row.amount);
    const rowKey = receiptEventKey(row.receipt_date, row.vch_no);
    const applications = applicationsByReceipt.get(rowKey) || [];
    const salesApplied = applications
      .filter((application) => (
        application.target_kind === "sales"
        // Refund / Reversed labels are display-only for CN-voided cycles.
        && application.status !== "Refund"
        && application.status !== "Reversed"
        && !application.unmatched_collection
      ))
      .reduce((total, application) => total + toNumber(application.amount), 0);
    const unmatchedRefund = applications
      .filter((application) => application.unmatched_collection)
      .reduce((total, application) => total + toNumber(application.amount), 0);
    // Datewise Collected is AR only. A Payment spent on Purchases is not a
    // negative sales collection; its bills are listed on the expanded row.
    // A collection that only funded a CN-reversed sale (then refunded) is not
    // lasting AR cash either. A Payment that refunds unmatched overcollection
    // reduces Collected (negative ar_amount) without reopening paid invoices.
    const cancelledReversalCollection = cancelledReceiptKeys.has(rowKey);
    const arAmount = cancelledReversalCollection
      ? 0
      : (signed < 0 ? salesApplied - unmatchedRefund : signed);
    const current = collectionsByDateMap.get(row.receipt_date) || {
      date: row.receipt_date,
      receipt_count: 0,
      collected_amount: 0,
      receipts: [],
    };
    current.receipt_count += 1;
    current.collected_amount += arAmount;
    current.receipts.push({
      vch_no: row.vch_no,
      amount: signed,
      ar_amount: arAmount,
      vch_type: row.vch_type || (signed < 0 ? "Payment" : "Receipt"),
      kind: signed < 0 ? "payment" : "receipt",
      applications,
    });
    collectionsByDateMap.set(row.receipt_date, current);
  });

  const purchaseSalesByKey = new Map();
  purchaseSalesAllocations.forEach((row) => {
    const key = `${row.purchase_date}::${row.purchase_voucher}`;
    const list = purchaseSalesByKey.get(key) || [];
    list.push({
      target_kind: "sales",
      voucher_number: row.voucher_number || "",
      target_date: row.invoice_date || "",
      amount: toNumber(row.amount),
      status: "Applied",
    });
    purchaseSalesByKey.set(key, list);
  });

  const purchasePaymentsByKey = new Map();
  const pushPurchasePayment = (purchaseDate, purchaseVoucher, application) => {
    const key = `${purchaseDate}::${String(purchaseVoucher || "").trim()}`;
    const list = purchasePaymentsByKey.get(key) || [];
    list.push(application);
    purchasePaymentsByKey.set(key, list);
  };
  matchedPurchasePayments.forEach((row) => {
    pushPurchasePayment(row.purchase_date, row.purchase_voucher, {
      target_kind: "payment",
      voucher_number: row.payment_voucher || "",
      target_date: row.payment_date || "",
      amount: toNumber(row.amount),
      status: row.status || "Matched",
    });
  });
  purchaseAllocations.forEach((row) => {
    pushPurchasePayment(row.purchase_date, row.purchase_voucher, {
      target_kind: "payment",
      voucher_number: row.vch_no || "",
      target_date: row.payment_date || "",
      amount: toNumber(row.amount),
      status: "Applied",
    });
  });

  const purchasesByDateMap = new Map();
  buildPurchaseRegisterRows(receipts).forEach((row) => {
    const current = purchasesByDateMap.get(row.purchase_date) || {
      date: row.purchase_date,
      purchase_count: 0,
      purchase_amount: 0,
      purchases: [],
    };
    current.purchase_count += 1;
    current.purchase_amount += toNumber(row.amount);
    const key = `${row.purchase_date}::${row.vch_no}`;
    current.purchases.push({
      vch_no: row.vch_no,
      amount: toNumber(row.amount),
      vch_type: row.vch_type || "Purchase",
      kind: "purchase",
      // Payments that closed this Purchase first, then any leftover applied to sales.
      applications: [
        ...(purchasePaymentsByKey.get(key) || []),
        ...(purchaseSalesByKey.get(key) || []),
      ],
    });
    purchasesByDateMap.set(row.purchase_date, current);
  });

  const allDates = [...new Set([
    ...salesByDateMap.keys(),
    ...collectionsByDateMap.keys(),
    ...purchasesByDateMap.keys(),
  ])].sort();

  const datewise = allDates.map((date) => {
    const sales = salesByDateMap.get(date) || {
      date,
      invoice_count: 0,
      sales_excl_vat: 0,
      sales_incl_vat: 0,
      paid_amount: 0,
      open_amount: 0,
      invoices: [],
      credit_notes: [],
    };
    const collections = collectionsByDateMap.get(date) || {
      date,
      receipt_count: 0,
      collected_amount: 0,
      receipts: [],
    };
    const dayPurchases = purchasesByDateMap.get(date) || {
      date,
      purchase_count: 0,
      purchase_amount: 0,
      purchases: [],
    };
    return {
      date,
      invoice_count: sales.invoice_count,
      sales_excl_vat: sales.sales_excl_vat,
      sales_incl_vat: sales.sales_incl_vat,
      receipt_count: collections.receipt_count,
      collected_amount: collections.collected_amount,
      purchase_count: dayPurchases.purchase_count,
      purchase_amount: dayPurchases.purchase_amount,
      paid_against_sales: sales.paid_amount,
      open_sales_amount: sales.open_amount,
      invoices: sales.invoices || [],
      credit_notes: sales.credit_notes || [],
      receipts: collections.receipts || [],
      purchases: dayPurchases.purchases || [],
    };
  });

  const purchaseSettlementEvents = purchaseAllocations.map((row) => ({
    kind: "payment_purchase",
    target_kind: "purchase",
    receipt_date: row.payment_date,
    vch_no: row.vch_no,
    invoice_date: row.purchase_date,
    voucher_number: row.purchase_voucher,
    amount: toNumber(row.amount),
    days: null,
  }));

  const settlementEvents = [
    ...allocations.map((row) => ({ ...row, kind: "receipt", target_kind: "sales" })),
    ...purchaseSettlementEvents,
  ].sort((left, right) => {
    if (left.receipt_date !== right.receipt_date) {
      return left.receipt_date.localeCompare(right.receipt_date);
    }
    if (left.invoice_date !== right.invoice_date) {
      return String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    }
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  const matchedPurchasePaymentRows = [
    ...matchedPurchasePayments.map((row) => ({ ...row, status: row.status || "Matched" })),
    // Non-exact FIFO slices so payments like Sep//Bpmt0125 appear as adjusted to Purchases.
    ...purchaseAllocations.map((row) => ({
      purchase_date: row.purchase_date,
      purchase_voucher: row.purchase_voucher,
      purchase_amount: null,
      payment_date: row.payment_date,
      payment_voucher: row.vch_no,
      amount: toNumber(row.amount),
      match_days: isoDaysBetween(row.payment_date, row.purchase_date),
      status: "Applied",
    })),
  ].sort((left, right) => {
    if (left.payment_date !== right.payment_date) {
      return String(left.payment_date || "").localeCompare(String(right.payment_date || ""));
    }
    return String(left.payment_voucher || "").localeCompare(String(right.payment_voucher || ""));
  });

  // Exact Payment↔Purchase pairs live in their own table (like CN reversals).
  const purchaseRows = purchases
    .filter((row) => !row.exact_matched)
    .map((row) => {
      const paid = toNumber(row.amount) - toNumber(row.remaining);
      let status = "Open";
      if (toNumber(row.remaining) <= 0.009) status = "Paid";
      else if (paid > 0.009) status = "Partial";
      return {
        purchase_date: row.purchase_date,
        voucher_number: row.vch_no,
        amount: toNumber(row.amount),
        paid_amount: paid,
        remaining: toNumber(row.remaining),
        status,
      };
    });

  const openSalesAmount = sumMoney(invoiceRows.map((row) => row.remaining));
  const reversedRows = [...reversedInvoices].sort((left, right) => {
    if (left.invoice_date !== right.invoice_date) {
      return String(left.invoice_date || "").localeCompare(String(right.invoice_date || ""));
    }
    return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
  });

  const invoiceSalesExclVat = invoiceRows.reduce(
    (total, row) => total + toNumber(row.gross_amount_excl_vat ?? row.amount_excl_vat),
    0,
  );
  const invoiceSalesInclVat = sumMoney(
    invoiceRows.map((row) => row.gross_amount_incl_vat ?? row.amount_incl_vat),
  );
  const reversedSalesExclVat = reversedRows.reduce((total, row) => total + toNumber(row.amount_excl_vat), 0);
  const reversedSalesInclVat = sumMoney(reversedRows.map((row) => row.amount_incl_vat));
  // KPI Sales includes reversed invoices (still excluded from FIFO / avg days).
  const salesExclVat = invoiceSalesExclVat + reversedSalesExclVat;
  const salesInclVat = sumMoney([invoiceSalesInclVat, reversedSalesInclVat]);
  const paidAmount = invoiceRows.reduce((total, row) => total + row.paid_amount, 0) + reversedSalesInclVat;
  // AR collected = positive collection receipts + negative sales allocations
  // (debit reversals and Payment leftovers that unpay prior Paid)
  // − Payment leftovers that refunded unmatched overcollection.
  // Purchase-side Payments stay on AP. Payment leftovers no longer add to
  // Collected — they reduce Paid/Collected like money returned to the party.
  // Receipts that only funded an immediately reversed sale (then refunded) drop out.
  const cashRows = buildSortedReceipts(receipts);
  const positiveReceiptSum = cashRows
    .filter((row) => toNumber(row.amount) > 0)
    .filter((row) => !cancelledReceiptKeys.has(receiptEventKey(row.receipt_date, row.vch_no)))
    .reduce((total, row) => total + toNumber(row.amount), 0);
  const debitReceiptSum = allocations
    .filter((row) => toNumber(row.amount) < 0)
    .reduce((total, row) => total + toNumber(row.amount), 0);
  const collectedAmount = positiveReceiptSum
    + debitReceiptSum
    - toNumber(paymentRefundedUnmatched);

  // Credit notes already paired as immediate reversals are not deducted again.
  // Remaining credit notes reduce billable sales so: Sales − CN − Collected = Open.
  const pairedCreditNoteKeys = new Set(
    reversedRows.map((row) => invoiceKey(row.credit_note_date, row.credit_note_voucher)),
  );
  const unmatchedCreditNotes = buildCreditNotes(transactions)
    .filter((note) => !pairedCreditNoteKeys.has(invoiceKey(note.credit_date, note.voucher_number)))
    .map((note) => ({
      credit_date: note.credit_date,
      voucher_number: note.voucher_number,
      reference: note.reference || "",
      voucher_type: note.voucher_type || "",
      kind: note.kind || classifyCreditNoteKind(note.voucher_type, note.voucher_number),
      amount_excl_vat: toNumber(note.amount_excl_vat),
      amount_incl_vat: toNumber(note.amount),
      items: Array.isArray(note.items) ? [...note.items] : [],
      item_codes: Array.isArray(note.item_codes) ? [...note.item_codes] : [],
      status: "Credit",
    }))
    .sort((left, right) => {
      if (left.credit_date !== right.credit_date) {
        return String(left.credit_date || "").localeCompare(String(right.credit_date || ""));
      }
      return String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""));
    });

  // Credit-note table "Applied to" follows the same FIFO as the invoice Paid column.
  const creditNotes = attachCreditNotesToInvoices(invoiceRows, unmatchedCreditNotes);
  invoiceRows.forEach((row) => {
    row.credit_notes = (Array.isArray(row.fifo_credit_notes) ? row.fifo_credit_notes : []).map((note) => ({
      ...note,
      kind: note.kind || "Credit Note",
    }));
  });
  const appliedByNote = new Map();
  invoiceRows.forEach((row) => {
    (row.fifo_credit_notes || []).forEach((chunk) => {
      const key = `${chunk.credit_date}::${chunk.voucher_number}`;
      const list = appliedByNote.get(key) || [];
      if (row.voucher_number && !list.includes(row.voucher_number)) list.push(row.voucher_number);
      appliedByNote.set(key, list);
    });
  });
  creditNotes.forEach((note) => {
    const targets = appliedByNote.get(`${note.credit_date}::${note.voucher_number}`);
    if (targets?.length) {
      note.applied_to_voucher = targets.join(", ");
      note.applied_to_date = note.applied_to_date || "";
    }
  });

  const creditNoteAmount = sumMoney(creditNotes.map((note) => note.amount_incl_vat));
  const unmatchedCreditNoteAmount = creditNotes
    .filter((note) => !String(note.applied_to_voucher || "").trim())
    .reduce((total, note) => total + toNumber(note.amount_incl_vat), 0);
  const netSalesInclVat = sumMoney([salesInclVat, -creditNoteAmount]);
  const purchaseAppliedToSales = purchaseSalesAllocations.reduce(
    (total, row) => total + toNumber(row.amount),
    0,
  );
  // Purchase credits reduce Open and are not cash, so they sit beside Collected.
  const balanceDelta = netSalesInclVat - collectedAmount - purchaseAppliedToSales - openSalesAmount;

  const tallyFifo = buildTallyFifoDiscrepancies(invoiceRows, {
    unmatchedReceiptAmount,
    hasOutstandingRows,
  });
  const outstandingCompare = buildTallyVsComputedOutstanding(invoiceRows, {
    unmatchedReceiptAmount,
    unmatchedCreditNoteAmount,
    hasOutstandingRows,
  });

  const totals = {
    sales_excl_vat: salesExclVat,
    sales_incl_vat: salesInclVat,
    invoice_sales_excl_vat: invoiceSalesExclVat,
    invoice_sales_incl_vat: invoiceSalesInclVat,
    credit_note_amount: creditNoteAmount,
    credit_note_excl_vat: creditNotes.reduce((total, note) => total + toNumber(note.amount_excl_vat), 0),
    net_sales_incl_vat: netSalesInclVat,
    collected_amount: collectedAmount,
    paid_amount: paidAmount,
    open_sales_amount: openSalesAmount,
    outstanding_unpaid: hasOutstandingRows ? outstanding.totalOutstanding : openSalesAmount,
    open_matches_outstanding: hasOutstandingRows
      ? Math.abs(openSalesAmount - outstanding.totalOutstanding) <= 0.02
      : true,
    sales_minus_collected: netSalesInclVat - collectedAmount,
    balance_delta: balanceDelta,
    sales_collected_matches_open: Math.abs(balanceDelta) <= 0.02,
    unmatched_receipt_amount: toNumber(unmatchedReceiptAmount),
    payment_applied_to_purchases: toNumber(paymentAppliedToPurchases),
    payment_applied_to_sales: toNumber(paymentAppliedToSales),
    payment_refunded_unmatched: toNumber(paymentRefundedUnmatched),
    purchase_applied_to_sales: purchaseAppliedToSales,
    open_purchase_amount: purchaseRows.reduce((total, row) => total + toNumber(row.remaining), 0),
    purchase_count: purchaseRows.length,
    matched_purchase_payment_count: matchedPurchasePaymentRows.length,
    matched_purchase_payment_amount: matchedPurchasePaymentRows.reduce(
      (total, row) => total + toNumber(row.amount),
      0,
    ),
    invoice_count: invoiceRows.length,
    paid_invoice_count: invoiceRows.filter((row) => row.status === "Paid").length,
    partial_invoice_count: invoiceRows.filter((row) => row.status === "Partial").length,
    open_invoice_count: invoiceRows.filter((row) => row.status === "Open").length,
    reversed_invoice_count: reversedRows.length,
    reversed_sales_excl_vat: reversedSalesExclVat,
    reversed_sales_incl_vat: reversedSalesInclVat,
    credit_note_count: creditNotes.length,
    tally_fifo_discrepancy_count: tallyFifo.totals.discrepancy_count,
    tally_fifo_over_allocated: tallyFifo.totals.over_allocated,
    tally_fifo_under_allocated: tallyFifo.totals.under_allocated,
    computed_open: outstandingCompare.totals.computed_open,
    tally_open: outstandingCompare.totals.tally_open,
    outstanding_open_delta: outstandingCompare.totals.open_delta,
    outstanding_discrepancy_count: outstandingCompare.totals.discrepancy_count,
  };

  return {
    summary,
    totals,
    invoices: invoiceRows,
    reversedInvoices: reversedRows,
    creditNotes,
    tallyFifoDiscrepancies: tallyFifo.rows,
    tallyFifoTotals: tallyFifo.totals,
    outstandingCompareRows: outstandingCompare.rows,
    outstandingCompareAllRows: outstandingCompare.allRows,
    outstandingCompareTotals: outstandingCompare.totals,
    datewise,
    settlementEvents,
    purchases: purchaseRows,
    purchaseAllocations,
    matchedPurchasePayments: matchedPurchasePaymentRows,
    outstandingInvoices: outstanding.invoices,
  };
}
