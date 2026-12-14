import { canonicalizeCategoryLabel } from "./categoryIdentity.js";

/** Same rules as paymentBehavior / performanceKpis — kept local so this module stays dependency-light. */
function isCashSalesVoucher(voucherNumber = "") {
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
  return /^[A-Z]{0,2}C\d*$/.test(prefix);
}

function isCashSalesVoucherType(voucherType = "") {
  return String(voucherType || "").toUpperCase().includes("CASH");
}

function isCreditNoteTransaction(row = {}) {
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
  return /^(CN|SR)([\s\/-]|$)/.test(voucher) || voucher.includes("CREDIT NOTE");
}

function isLocalItemSale(row = {}) {
  const origin = String(row?.local_import || "").trim().toLowerCase();
  return /\blocal\b/.test(origin) && !/\bimport(?:ed)?\b/.test(origin);
}

/** 2027 Annual Rebate Scheme tiers (SAR, exclusive per category). */
export const ANNUAL_REBATE_SCHEME_2027 = Object.freeze({
  yearLabel: 2027,
  note: "Amount target is separate for each category",
  tiers: Object.freeze([100000, 200000, 300000, 400000]),
  ratesByBucket: Object.freeze({
    cosmetic: Object.freeze([0.01, 0.02, 0.03, 0.04]),
    paper: Object.freeze([0.0025, 0.005, 0.0075, 0.01]),
    glovesAndLighter: Object.freeze([0.0025, 0.005, 0.0075, 0.01]),
    localItems: Object.freeze([0.0025, 0.005, 0.0075, 0.01]),
  }),
});

export const ANNUAL_REBATE_BUCKETS = Object.freeze([
  "cosmetic",
  "paper",
  "glovesAndLighter",
  "localItems",
]);

export const ANNUAL_REBATE_BUCKET_LABELS = Object.freeze({
  cosmetic: "Cosmetic",
  paper: "Paper",
  glovesAndLighter: "Gloves and lighter",
  localItems: "Local items",
});

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function roundRate(value) {
  return Math.round((Number(value) || 0) * 1000000) / 1000000;
}

/**
 * Highest tier rate for a bucket sales total (0 when below the first target).
 */
export function resolveAnnualRebateRate(bucketKey, amount, scheme = ANNUAL_REBATE_SCHEME_2027) {
  const rates = scheme?.ratesByBucket?.[bucketKey];
  const tiers = scheme?.tiers;
  if (!Array.isArray(rates) || !Array.isArray(tiers)) return 0;
  const total = Number(amount) || 0;
  let rate = 0;
  for (let index = 0; index < tiers.length; index += 1) {
    if (total >= Number(tiers[index]) && rates[index] != null) {
      rate = Number(rates[index]) || 0;
    }
  }
  return rate;
}

/**
 * Map a sales line into a 2027 rebate bucket.
 * Business aliases (KSA books):
 * - Cosmetic ← Cosmetics / Personal Care / Stationery / Fragrance
 * - Paper ← Paper / Office Supplies / POS Supplies
 * - Gloves and lighter ← Gloves / Lighter / Sundry
 * - Local items ← remaining local_import = Local
 */
export function classifyAnnualRebateBucket(row = {}) {
  const category = canonicalizeCategoryLabel(row?.category || row?.item_category || "");
  const categoryKey = category.toLowerCase();
  const itemText = [row?.item_name, row?.item_code, category]
    .map((value) => String(value || "").toLowerCase())
    .join(" ");

  if (
    categoryKey === "cosmetics"
    || categoryKey === "cosmetic"
    || categoryKey === "personal care"
    || categoryKey === "body care"
    || categoryKey === "stationery"
    || categoryKey === "fragrance"
    || /\bcosmetics?\b/.test(itemText)
    || /\bstationer/.test(categoryKey)
    || /\bfragrance\b/.test(categoryKey)
  ) {
    return "cosmetic";
  }

  if (
    categoryKey === "paper"
    || categoryKey === "office supplies"
    || categoryKey === "pos supplies"
    || /\bpaper\b/.test(categoryKey)
    || /\boffice\s*supplies\b/.test(categoryKey)
    || /\bpos\s*supplies\b/.test(categoryKey)
  ) {
    return "paper";
  }

  if (
    categoryKey === "sundry"
    || categoryKey.includes("glove")
    || categoryKey.includes("lighter")
    || /\bsundry\b/.test(categoryKey)
    || /\bgloves?\b/.test(itemText)
    || /\blighters?\b/.test(itemText)
  ) {
    return "glovesAndLighter";
  }

  if (isLocalItemSale(row)) {
    return "localItems";
  }

  return null;
}

/** Credit (non-cash) invoice / CN lines only. */
export function isAnnualRebateEligibleSale(row = {}) {
  if (!row) return false;
  const voucher = String(row?.voucher_number || row?.reference || "").trim();
  const voucherType = String(row?.voucher_type || "").trim();
  if (isCashSalesVoucherType(voucherType)) return false;
  if (isCashSalesVoucher(voucher)) return false;
  return true;
}

function signedSalesAmount(row = {}) {
  const amount = Number(row?.sales_amount);
  if (!Number.isFinite(amount) || amount === 0) return 0;
  if (isCreditNoteTransaction(row)) return -Math.abs(amount);
  return amount;
}

/**
 * Simulate the 2027 scheme on a set of sales lines (typically one customer, one year).
 * Targets and rates are per category; cash sales are omitted; credit notes net the bucket.
 */
export function simulateAnnualRebateScheme({
  rows = [],
  scheme = ANNUAL_REBATE_SCHEME_2027,
  customerCode = "",
  customerName = "",
  year = null,
} = {}) {
  const buckets = Object.fromEntries(
    ANNUAL_REBATE_BUCKETS.map((key) => [key, {
      key,
      label: ANNUAL_REBATE_BUCKET_LABELS[key],
      creditSales: 0,
      cashSalesExcluded: 0,
      lineCount: 0,
      rate: 0,
      tierTarget: 0,
      rebate: 0,
    }]),
  );

  const excludedByCategory = new Map();
  let cashSalesExcluded = 0;
  let cashLineCount = 0;
  let creditSalesTotal = 0;
  let unmappedCreditSales = 0;
  let unmappedLineCount = 0;

  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const amount = signedSalesAmount(row);
    if (amount === 0) return;

    if (!isAnnualRebateEligibleSale(row)) {
      cashSalesExcluded = roundMoney(cashSalesExcluded + amount);
      cashLineCount += 1;
      const bucketKey = classifyAnnualRebateBucket(row);
      if (bucketKey && buckets[bucketKey]) {
        buckets[bucketKey].cashSalesExcluded = roundMoney(
          buckets[bucketKey].cashSalesExcluded + amount,
        );
      }
      return;
    }

    creditSalesTotal = roundMoney(creditSalesTotal + amount);
    const bucketKey = classifyAnnualRebateBucket(row);
    if (!bucketKey || !buckets[bucketKey]) {
      unmappedCreditSales = roundMoney(unmappedCreditSales + amount);
      unmappedLineCount += 1;
      const category = canonicalizeCategoryLabel(row?.category || "") || "(blank)";
      const current = excludedByCategory.get(category) || { category, amount: 0, lines: 0 };
      current.amount = roundMoney(current.amount + amount);
      current.lines += 1;
      excludedByCategory.set(category, current);
      return;
    }

    const bucket = buckets[bucketKey];
    bucket.creditSales = roundMoney(bucket.creditSales + amount);
    bucket.lineCount += 1;
  });

  let rebateTotal = 0;
  ANNUAL_REBATE_BUCKETS.forEach((key) => {
    const bucket = buckets[key];
    const rate = resolveAnnualRebateRate(key, bucket.creditSales, scheme);
    bucket.rate = roundRate(rate);
    bucket.ratePercent = roundMoney(rate * 100);
    const tiers = scheme.tiers || [];
    let tierTarget = 0;
    for (let index = 0; index < tiers.length; index += 1) {
      if (bucket.creditSales >= Number(tiers[index])) tierTarget = Number(tiers[index]);
    }
    bucket.tierTarget = tierTarget;
    bucket.rebate = roundMoney(bucket.creditSales * rate);
    rebateTotal = roundMoney(rebateTotal + bucket.rebate);
  });

  return {
    schemeYear: scheme.yearLabel,
    simulationYear: year,
    customerCode: String(customerCode || "").trim(),
    customerName: String(customerName || "").trim(),
    creditOnly: true,
    note: scheme.note,
    creditSalesTotal,
    cashSalesExcluded,
    cashLineCount,
    unmappedCreditSales,
    unmappedLineCount,
    rebateTotal,
    buckets: ANNUAL_REBATE_BUCKETS.map((key) => buckets[key]),
    unmappedCategories: [...excludedByCategory.values()]
      .sort((left, right) => Math.abs(right.amount) - Math.abs(left.amount)),
  };
}
