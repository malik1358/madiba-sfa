import { isExcludedNewOrderCustomer, buildSalesMixByCustomer } from "./buildingMaterialCustomerFilter.js";
import { isBuildingMaterialCustomer } from "../management/my-day/customerEligibility.js";
import { resolveCustomerAccountCode } from "./outstanding.js";

export const SKU_PAID_CLEAN_SKU_MIN = 16;
export const SKU_PAID_CLEAN_PAID2_MIN = 3;
export const SKU_PAID_CLEAN_PAID3_MIN = 4;
export const SKU_PAID_CLEAN_AGING_DAYS = 120;

const BM_BOOK_IDENTITIES = new Set([
  "ZIA",
  "ASRAR",
  "ASRAR AHMED",
  "ASHRAR",
  "ASHRAR AHMED",
]);
const BM_BOOK_FIRST_TOKENS = new Set(["ZIA", "ASRAR", "ASHRAR"]);

function normalizeCode(value) {
  return resolveCustomerAccountCode(value);
}

function isoDate(value) {
  const text = String(value || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function daysBetween(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86400000);
}

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function monthLabel(date, { mtd = false } = {}) {
  const [year, month] = String(date || "").split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const label = names[Number(month) - 1] || month;
  return mtd ? `${label} MTD` : label;
}

export function isExcludedSaleVoucher(voucherType) {
  const text = String(voucherType || "").trim().toLowerCase();
  if (!text) return false;
  return /credit\s*note/.test(text)
    || /\breturn\b/.test(text)
    || /debit\s*note/.test(text);
}

export function isCountedSaleLine(row = {}, asOfDate = "") {
  const date = isoDate(row.transaction_date);
  const asOf = isoDate(asOfDate);
  if (!date || (asOf && date > asOf)) return false;
  if (isExcludedSaleVoucher(row.voucher_type)) return false;
  const itemCode = String(row.item_code || "").trim();
  if (!itemCode) return false;
  const quantity = Number(row.quantity);
  const amount = Number(row.sales_amount);
  return quantity > 0 && amount > 0;
}

export function isCountedPaymentVoucher(row = {}, asOfDate = "") {
  const date = isoDate(row.receipt_date);
  const asOf = isoDate(asOfDate);
  if (!date || (asOf && date > asOf)) return false;
  if (!normalizeCode(row.customer_code)) return false;
  if (!(Number(row.amount) > 0)) return false;
  const type = String(row.vch_type || "").trim().toUpperCase().replace(/\s+/g, " ");
  return type === "RECEIPT" || type === "JV-COLLECTION" || type === "JV COLLECTION";
}

export function paymentVoucherKey(row = {}) {
  return [
    isoDate(row.receipt_date),
    String(row.vch_type || "").trim().toUpperCase(),
    String(row.vch_no || "").trim(),
  ].join("|");
}

export function isBuildingMaterialBookSalesman(code = "", name = "") {
  const values = [code, name]
    .map((value) => String(value || "").trim().toUpperCase().replace(/\s+/g, " "))
    .filter(Boolean);
  for (const identity of values) {
    if (BM_BOOK_IDENTITIES.has(identity)) return true;
    const tokens = identity.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && BM_BOOK_FIRST_TOKENS.has(tokens[0])) return true;
    if (tokens.length === 1 && BM_BOOK_FIRST_TOKENS.has(tokens[0])) return true;
  }
  return false;
}

export function parseOutstandingReportDate(fileName = "") {
  const base = String(fileName || "").split(/[/\\]/).pop() || "";
  const original = base.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+Z_/i, "");
  const iso = original.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const dmy4 = original.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
  if (dmy4) {
    return `${dmy4[3]}-${String(dmy4[2]).padStart(2, "0")}-${String(dmy4[1]).padStart(2, "0")}`;
  }

  const dmy2 = original.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2})(?!\d)/);
  if (dmy2) {
    return `20${dmy2[3]}-${String(dmy2[2]).padStart(2, "0")}-${String(dmy2[1]).padStart(2, "0")}`;
  }

  const stamp = base.match(/^(\d{4}-\d{2}-\d{2})T/);
  return stamp ? stamp[1] : "";
}

export function lastSixMonthAsOfDates(asOfDate) {
  const asOf = isoDate(asOfDate);
  if (!asOf) return [];
  const [yearText, monthText] = asOf.split("-");
  let year = Number(yearText);
  let month = Number(monthText);
  const dates = [];
  for (let index = 0; index < 6; index += 1) {
    const isCurrent = index === 0;
    const date = isCurrent ? asOf : lastDayOfMonth(year, month);
    dates.push({
      asOfDate: date,
      label: monthLabel(date, { mtd: isCurrent }),
      current: isCurrent,
    });
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return dates.reverse();
}

export function pickOutstandingFileForDate(files = [], asOfDate = "") {
  const asOf = isoDate(asOfDate);
  const dated = (files || [])
    .map((file) => ({
      ...file,
      reportDate: isoDate(file.reportDate) || parseOutstandingReportDate(file.fileName || file.filePath || ""),
    }))
    .filter((file) => file.reportDate);
  if (!asOf || !dated.length) return null;

  const exact = dated
    .filter((file) => file.reportDate === asOf)
    .sort((left, right) => String(right.uploadedAt || "").localeCompare(String(left.uploadedAt || "")));
  if (exact[0]) return exact[0];

  const onOrBefore = dated
    .filter((file) => file.reportDate <= asOf)
    .sort((left, right) => {
      const dateCmp = right.reportDate.localeCompare(left.reportDate);
      if (dateCmp) return dateCmp;
      return String(right.uploadedAt || "").localeCompare(String(left.uploadedAt || ""));
    });
  if (onOrBefore[0]) return onOrBefore[0];

  return dated
    .filter((file) => file.reportDate > asOf)
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate))[0] || null;
}

export function invoiceAgeDays(invoice = {}, asOfDate = "", fileDate = "") {
  const asOf = isoDate(asOfDate);
  const invoiceDate = isoDate(invoice.invoice_date);
  if (invoiceDate && asOf) {
    if (invoiceDate > asOf) return null;
    return daysBetween(invoiceDate, asOf);
  }
  const invoiceDay = Number(invoice.invoice_day);
  const file = isoDate(fileDate);
  if (Number.isFinite(invoiceDay) && file && asOf) {
    const shift = daysBetween(file, asOf);
    if (shift == null) return null;
    return invoiceDay + shift;
  }
  return Number.isFinite(invoiceDay) ? invoiceDay : null;
}

export function customersWithBillAboveDays(invoices = [], {
  asOfDate = "",
  fileDate = "",
  maxDays = SKU_PAID_CLEAN_AGING_DAYS,
} = {}) {
  const blocked = new Set();
  (invoices || []).forEach((invoice) => {
    const code = normalizeCode(invoice?.customer_code);
    if (!code) return;
    if (!(Number(invoice?.pending_amount) > 0)) return;
    const age = invoiceAgeDays(invoice, asOfDate, fileDate);
    if (age != null && age > maxDays) blocked.add(code);
  });
  return blocked;
}

function customerLookup(customers = []) {
  const map = new Map();
  (customers || []).forEach((customer) => {
    const code = normalizeCode(customer?.customer_code);
    if (code) map.set(code, customer);
  });
  return map;
}

export function isBuildingMaterialFunnelCustomer(customer, {
  salesMixByCode = new Map(),
  billedByBmBook = false,
} = {}) {
  if (billedByBmBook) return true;
  if (isBuildingMaterialCustomer(customer)) return true;
  if (isBuildingMaterialBookSalesman(customer?.current_salesman_code, customer?.salesman_name)) return true;
  if (isBuildingMaterialBookSalesman(customer?.previous_salesman_code, "")) return true;
  return isExcludedNewOrderCustomer(customer, salesMixByCode);
}

export function buildSkuPaidCleanMonth({
  asOfDate = "",
  salesRows = [],
  receiptRows = [],
  customers = [],
  invoices = [],
  outstandingFileDate = "",
} = {}) {
  const asOf = isoDate(asOfDate);
  const master = customerLookup(customers);
  const salesAsOf = (salesRows || []).filter((row) => isCountedSaleLine(row, asOf));
  const mixByCode = buildSalesMixByCustomer(salesAsOf);
  const live = new Map();
  const billedByBm = new Set();

  salesAsOf.forEach((row) => {
    const code = normalizeCode(row.customer_code);
    if (!code) return;
    const current = live.get(code) || {
      customer_code: code,
      customer_name: String(row.customer_name || "").trim(),
      skuCodes: new Set(),
    };
    current.skuCodes.add(String(row.item_code || "").trim().toUpperCase());
    if (!current.customer_name && row.customer_name) current.customer_name = String(row.customer_name).trim();
    live.set(code, current);
    if (isBuildingMaterialBookSalesman(row.salesman_code, row.salesman_name)) billedByBm.add(code);
  });

  const payments = new Map();
  (receiptRows || []).forEach((row) => {
    if (!isCountedPaymentVoucher(row, asOf)) return;
    const code = normalizeCode(row.customer_code);
    if (!code) return;
    const set = payments.get(code) || new Set();
    set.add(paymentVoucherKey(row));
    payments.set(code, set);
  });

  const blocked = customersWithBillAboveDays(invoices, {
    asOfDate: asOf,
    fileDate: outstandingFileDate,
  });

  const counts = {
    live: 0,
    sku: 0,
    paid2: 0,
    clean2: 0,
    clean3: 0,
  };

  live.forEach((entry, code) => {
    const customer = {
      ...(master.get(code) || {}),
      customer_code: code,
      customer_name: master.get(code)?.customer_name || entry.customer_name,
    };
    if (isBuildingMaterialFunnelCustomer(customer, {
      salesMixByCode: mixByCode,
      billedByBmBook: billedByBm.has(code),
    })) return;

    counts.live += 1;
    if (entry.skuCodes.size < SKU_PAID_CLEAN_SKU_MIN) return;
    counts.sku += 1;
    const paid = payments.get(code)?.size || 0;
    if (paid >= SKU_PAID_CLEAN_PAID2_MIN) counts.paid2 += 1;
    if (blocked.has(code)) return;
    if (paid >= SKU_PAID_CLEAN_PAID2_MIN) counts.clean2 += 1;
    if (paid >= SKU_PAID_CLEAN_PAID3_MIN) counts.clean3 += 1;
  });

  return {
    asOfDate: asOf,
    ...counts,
  };
}

export function buildSkuPaidCleanReport({
  asOfDate = "",
  salesRows = [],
  receiptRows = [],
  customers = [],
  outstandingByDate = {},
} = {}) {
  const months = lastSixMonthAsOfDates(asOfDate).map((month) => {
    const outstanding = outstandingByDate[month.asOfDate] || {};
    const counts = buildSkuPaidCleanMonth({
      asOfDate: month.asOfDate,
      salesRows,
      receiptRows,
      customers,
      invoices: outstanding.invoices || [],
      outstandingFileDate: outstanding.fileDate || "",
    });
    return {
      ...month,
      ...counts,
      outstandingFileDate: outstanding.fileDate || "",
      outstandingFileName: outstanding.fileName || "",
      outstandingAged: Boolean(outstanding.fileDate && outstanding.fileDate !== month.asOfDate),
    };
  });

  return {
    asOfDate: isoDate(asOfDate),
    excludeBuildingMaterial: true,
    months,
    latest: months[months.length - 1] || null,
  };
}
