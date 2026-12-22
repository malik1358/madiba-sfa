import {
  isCashSalesVoucher,
  isCreditNoteTransaction,
  matchPaymentsFifo,
} from "./paymentBehavior.js";
import {
  canViewManagementReports,
  isCollectionOnlyAccess,
  normalizeAccessRole,
} from "./moduleAccess.js";
import { isBuildingMaterialSale } from "./buildingMaterialCustomerFilter.js";
import { isLocalItemSale, isOfficeSuppliesSale } from "./performanceKpis.js";
import { ECOM_SALESMAN_TOKENS } from "./salesmanTeamMom.js";
import { amountInclVatFromExcl, vatRateForProduct } from "./regionalPricing.js";
import { parseOutstandingSheetDate, toNumber } from "./outstanding.js";
import { reconcileAppReceiptsToTally } from "./receiptsNotInTally.js";
import { currentMonthDateRange } from "./salesInvoices.js";
import {
  normalizeReportSalesmanCode,
  normalizeReportSalesmanName,
} from "./salesmanReportIdentity.js";

/** Day buckets measured from invoice date to the invoice's last payment date. */
export const INCENTIVE_FAST_DAYS = 35;
export const INCENTIVE_SLOW_DAYS = 60;
/** Cash deals (RC / DC / JC vouchers) must be collected inside this window. */
export const INCENTIVE_CASH_DAYS = 3;

/**
 * Receipts dated on/after this KSA calendar day use the raised Other rates.
 * Earlier collections keep 1% / 0.5%. Electronics/Local rates are unchanged.
 */
export const INCENTIVE_OTHER_RATE_CUTOVER = "2026-12-01";

/** Scheme rates from the Dec 2026 Other cutover. Collection rates apply to net (ex-VAT). */
export const INCENTIVE_RATES = {
  cashFast: 0.002,
  officeSuppliesFast: 0.0025,
  electronicsFast: 0.004,
  electronicsSlow: 0.002,
  otherFast: 0.02,
  otherSlow: 0.01,
  salesGrowth: 0.005,
};

/** Pre-cutover Other rates (receipts before 2026-12-01). */
export const INCENTIVE_RATES_BEFORE_OTHER_CUTOVER = {
  ...INCENTIVE_RATES,
  otherFast: 0.01,
  otherSlow: 0.005,
};

export const INCENTIVE_TIER_KEYS = [
  "cashFast",
  "officeSuppliesFast",
  "electronicsFast",
  "electronicsSlow",
  "otherFast",
  "otherSlow",
  "late",
];

/**
 * Collector slabs are by the age of the invoice on the day it was collected.
 * 0-60 days pays nothing because the salesman scheme already covers that window.
 */
export const COLLECTOR_INCENTIVE_TIER_KEYS = [
  "within60",
  "days61to90",
  "days91to120",
  "over120",
];

export const COLLECTOR_INCENTIVE_RATES = {
  within60: 0,
  days61to90: 0.005,
  days91to120: 0.003,
  over120: 0.0015,
};

export const COLLECTOR_INCENTIVE_TIER_LABELS = {
  within60: { en: "0-60 days", ar: "0-60 يوم" },
  days61to90: { en: "61-90 days", ar: "61-90 يوم" },
  days91to120: { en: "91-120 days", ar: "91-120 يوم" },
  over120: { en: ">120 days", ar: "أكثر من 120 يوم" },
};

export const INCENTIVE_TIER_LABELS = {
  cashFast: { en: "Cash ≤3d", ar: "نقدي ≤3 أيام" },
  officeSuppliesFast: { en: "Office ≤35d", ar: "قرطاسية ≤35 يوم" },
  electronicsFast: { en: "Electronics/Local ≤35d", ar: "إلكترونيات/محلي ≤35 يوم" },
  electronicsSlow: { en: "Electronics/Local 36-60d", ar: "إلكترونيات/محلي 36-60 يوم" },
  otherFast: { en: "Other ≤35d", ar: "أخرى ≤35 يوم" },
  otherSlow: { en: "Other 36-60d", ar: "أخرى 36-60 يوم" },
  late: { en: "Late (no incentive)", ar: "متأخر (بدون حافز)" },
};

/**
 * Building-material books are outside the incentive scheme entirely
 * (same identity aliases as stale-overdue exclusions, without Ahmed Hadia).
 */
export const INCENTIVE_EXCLUDED_SALESMAN_IDENTITIES = new Set([
  "ZIA",
  "ASRAR",
  "ASRAR AHMED",
  "ASHRAR",
  "ASHRAR AHMED",
]);

/** First-token aliases safe as whole-book exclusions (never AHMED alone). */
const INCENTIVE_EXCLUDED_FIRST_TOKENS = new Set(["ZIA", "ASRAR", "ASHRAR"]);

/** Rates that apply to a receipt dated on `asOfDate` (YYYY-MM-DD). */
export function resolveIncentiveRates(asOfDate = "") {
  const date = dateOnly(asOfDate);
  if (ISO_DATE.test(date) && date < INCENTIVE_OTHER_RATE_CUTOVER) {
    return INCENTIVE_RATES_BEFORE_OTHER_CUTOVER;
  }
  return INCENTIVE_RATES;
}

/**
 * Salesman codes a non-admin viewer may see on Salesman Incentive.
 * Self plus reporting-chain subordinates only. Mutual peers, shared-book
 * owners, and people above the viewer are excluded. Collectors are excluded.
 */
export function collectIncentiveTeamCodes(salesScope, profile) {
  const seen = new Set();
  const codes = [];

  const push = (code, role) => {
    const normalized = normalizeReportSalesmanCode(code);
    if (!normalized || seen.has(normalized)) return;
    if (isCollectionOnlyAccess({ role, salesmanCode: normalized })) return;
    if (isExcludedIncentiveSalesman({ salesman_code: normalized })) return;
    seen.add(normalized);
    codes.push(normalized);
  };

  // Fail closed: without the reporting-team list, a salesman sees only himself.
  const teamMembers = Array.isArray(salesScope?.reportingTeamMembers)
    ? salesScope.reportingTeamMembers
    : [];
  teamMembers.forEach((member) => {
    push(member?.salesman_code, member?.role);
  });
  push(profile?.salesman_code, profile?.role);

  codes.sort((left, right) => left.localeCompare(right));
  return codes;
}

/**
 * Who the caller may load on `/api/salesman-incentive`.
 * Admin / manager / invoice-maker: company-wide (empty salesmanCodes = all).
 * Team heads (e.g. Soyeb): self and reporting-chain subordinates only.
 * Other salesmen: own code only.
 */
export function resolveIncentiveViewerScope({ profile, salesScope, requestedCode, requestedCodes } = {}) {
  const role = normalizeAccessRole(profile?.role);
  const requested = [...new Set(
    [requestedCode, ...(Array.isArray(requestedCodes) ? requestedCodes : [])]
      .map((code) => normalizeReportSalesmanCode(code))
      .filter(Boolean),
  )];

  if (canViewManagementReports(role)) {
    return {
      hasAllAccess: true,
      canSelectSalesman: true,
      salesmanCodes: requested,
      allowedCodes: [],
    };
  }

  const teamCodes = collectIncentiveTeamCodes(salesScope, profile);
  if (!teamCodes.length) {
    throw new Error("You do not have access to this report.");
  }

  if (requested.length) {
    if (requested.some((code) => !teamCodes.includes(code))) {
      throw new Error("That salesman is outside your team.");
    }
    return {
      hasAllAccess: false,
      canSelectSalesman: teamCodes.length > 1,
      salesmanCodes: requested,
      allowedCodes: teamCodes,
    };
  }

  return {
    hasAllAccess: false,
    canSelectSalesman: teamCodes.length > 1,
    // Always pass the team list. An empty salesmanCodes list means "all company"
    // in the report builder, which must stay reserved for management roles.
    salesmanCodes: teamCodes,
    allowedCodes: teamCodes,
  };
}

/** Salesmen first, then collectors with the same code replaced by the collector row. */
export function mergeIncentivePeopleOptions(salesmen = [], collectors = []) {
  const byCode = new Map();
  (Array.isArray(salesmen) ? salesmen : []).forEach((row) => {
    const code = normalizeReportSalesmanCode(row?.salesman_code);
    if (!code) return;
    byCode.set(code, {
      salesman_code: code,
      salesman_name: row?.salesman_name || "",
      kind: "salesman",
    });
  });
  (Array.isArray(collectors) ? collectors : []).forEach((row) => {
    const code = normalizeReportSalesmanCode(row?.salesman_code);
    if (!code) return;
    const existing = byCode.get(code);
    byCode.set(code, {
      salesman_code: code,
      salesman_name: row?.salesman_name || existing?.salesman_name || "",
      kind: "collector",
    });
  });
  return [...byCode.values()].sort((left, right) => left.salesman_code.localeCompare(right.salesman_code));
}

/** Filter the company salesman dropdown down to the viewer's allowed codes. */
export function filterIncentiveSalesmanOptions(options, allowedCodes) {
  const allowed = new Set((allowedCodes || []).map(normalizeReportSalesmanCode).filter(Boolean));
  if (!allowed.size) return [];
  return (options || []).filter((option) => allowed.has(normalizeReportSalesmanCode(option?.salesman_code)));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY = /^\d{4}-\d{2}$/;
const LATE_TIER = { key: "late", rate: 0 };

function dateOnly(value) {
  return parseOutstandingSheetDate(value) || String(value || "").slice(0, 10);
}

function round2(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * 100) / 100;
}

function invoiceKey(invoiceDate, voucherNumber) {
  return `${dateOnly(invoiceDate)}::${String(voucherNumber || "").trim()}`;
}

/** Calendar days from invoice date to a later payment date (never negative). */
function incentiveDaysBetween(laterIso, earlierIso) {
  const earlier = dateOnly(earlierIso);
  const later = dateOnly(laterIso);
  if (!ISO_DATE.test(earlier) || !ISO_DATE.test(later)) return null;
  const earlierMs = Date.parse(`${earlier}T00:00:00Z`);
  const laterMs = Date.parse(`${later}T00:00:00Z`);
  if (!Number.isFinite(earlierMs) || !Number.isFinite(laterMs)) return null;
  return Math.max(0, Math.round((laterMs - earlierMs) / 86400000));
}

/**
 * Latest receipt date that FIFO-settled each invoice.
 * Partial payments all use this date for the collection-speed bucket — not the
 * installment's own date, and not an average.
 */
export function lastPaymentDateByInvoice(allocations = []) {
  const map = new Map();
  (Array.isArray(allocations) ? allocations : []).forEach((allocation) => {
    const invoiceDate = dateOnly(allocation?.invoice_date);
    const receiptDate = dateOnly(allocation?.receipt_date);
    if (!ISO_DATE.test(invoiceDate) || !ISO_DATE.test(receiptDate)) return;
    const key = invoiceKey(invoiceDate, allocation?.voucher_number);
    const previous = map.get(key);
    if (!previous || receiptDate > previous) map.set(key, receiptDate);
  });
  return map;
}

function emptyTierBase() {
  return INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = 0;
    return carry;
  }, {});
}

export function parseIncentiveMonth(value, fallbackIso = "") {
  const text = String(value || "").trim().slice(0, 7);
  if (MONTH_KEY.test(text)) return text;
  const fallback = String(fallbackIso || "").trim().slice(0, 7);
  if (MONTH_KEY.test(fallback)) return fallback;
  throw new Error("Invalid month. Use YYYY-MM.");
}

export function shiftIncentiveMonth(month, offset = -1) {
  const key = String(month || "").slice(0, 7);
  if (!MONTH_KEY.test(key)) return "";
  const year = Number(key.slice(0, 4));
  const index = Number(key.slice(5, 7)) - 1 + Number(offset || 0);
  const shifted = new Date(Date.UTC(year, index, 1));
  return shifted.toISOString().slice(0, 7);
}

export function incentiveMonthRange(month) {
  const key = parseIncentiveMonth(month);
  return currentMonthDateRange(`${key}-01`);
}

export function isElectronicsSale(row = {}) {
  const text = [row.category, row.item_category, row.group]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean)
    .join(" ");
  if (!text) return false;
  return /electronic/.test(text)
    || /electrical/.test(text)
    || text.includes("إلكترون")
    || text.includes("الكترون")
    || text.includes("كهربائ");
}

/**
 * Incentive category class for one sales line.
 * Office supplies wins; building material is ineligible (dropped before rates);
 * Electronics and Local share one bucket; else Other.
 */
export function classifyIncentiveCategory(row = {}) {
  if (isOfficeSuppliesSale(row)) return "officeSupplies";
  if (isBuildingMaterialSale(row)) return "buildingMaterial";
  if (isElectronicsSale(row) || isLocalItemSale(row)) return "electronics";
  return "other";
}

/**
 * Scheme tier for one collected chunk.
 * Cash deals (RC / DC / JC vouchers) only earn 0.20%, and only within 3 days.
 * No category rate applies to a cash deal.
 * Office supplies: 0.25% within 35 days.
 * Building material is never eligible — callers must drop it before this helper.
 * Electronics and Local together: 0.40% within 35 days, 0.20% within 60 days.
 * Other: 1% / 0.5% before 2026-12-01 receipts; 2% / 1% from that day.
 * `days` must already be measured to the invoice's last payment date.
 * Pass `asOfDate` (the credited receipt date) so the Dec 2026 Other cutover applies.
 */
export function collectionIncentiveTier(days, { category = "other", cashDeal = false, asOfDate = "" } = {}) {
  if (days == null || days === "") return { ...LATE_TIER };
  const value = Number(days);
  if (!Number.isFinite(value) || value < 0) return { ...LATE_TIER };
  const rates = resolveIncentiveRates(asOfDate);

  if (cashDeal) {
    return value <= INCENTIVE_CASH_DAYS
      ? { key: "cashFast", rate: rates.cashFast }
      : { ...LATE_TIER };
  }
  // Building material is excluded upstream; treat any leftover as non-earning.
  if (category === "buildingMaterial") return { ...LATE_TIER };
  if (category === "officeSupplies") {
    return value <= INCENTIVE_FAST_DAYS
      ? { key: "officeSuppliesFast", rate: rates.officeSuppliesFast }
      : { ...LATE_TIER };
  }
  if (category === "electronics") {
    if (value <= INCENTIVE_FAST_DAYS) return { key: "electronicsFast", rate: rates.electronicsFast };
    if (value <= INCENTIVE_SLOW_DAYS) return { key: "electronicsSlow", rate: rates.electronicsSlow };
    return { ...LATE_TIER };
  }
  if (value <= INCENTIVE_FAST_DAYS) return { key: "otherFast", rate: rates.otherFast };
  if (value <= INCENTIVE_SLOW_DAYS) return { key: "otherSlow", rate: rates.otherSlow };
  return { ...LATE_TIER };
}

/**
 * Collector slab for one collected chunk.
 * `days` is the invoice age on this receipt date, not the invoice's last payment.
 */
export function collectorIncentiveTier(days) {
  const value = Number(days);
  if (!Number.isFinite(value) || value < 0 || value <= 60) {
    return { key: "within60", rate: COLLECTOR_INCENTIVE_RATES.within60 };
  }
  if (value <= 90) return { key: "days61to90", rate: COLLECTOR_INCENTIVE_RATES.days61to90 };
  if (value <= 120) return { key: "days91to120", rate: COLLECTOR_INCENTIVE_RATES.days91to120 };
  return { key: "over120", rate: COLLECTOR_INCENTIVE_RATES.over120 };
}

/**
 * Per-invoice category split with both VAT bases and the cash-deal flag.
 * Keys match the invoice keys produced by `matchPaymentsFifo` allocations.
 */
export function buildInvoiceCategoryProfiles(transactions = []) {
  const map = new Map();

  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (isCreditNoteTransaction(row)) return;
    const invoiceDate = dateOnly(row?.transaction_date);
    if (!ISO_DATE.test(invoiceDate)) return;
    const amountExclVat = toNumber(row?.sales_amount);
    if (amountExclVat <= 0) return;

    const voucher = String(row?.voucher_number || row?.reference || "").trim();
    const key = invoiceKey(invoiceDate, voucher);
    const current = map.get(key) || {
      invoice_date: invoiceDate,
      voucher_number: voucher,
      is_cash: isCashSalesVoucher(voucher),
      salesman_code: "",
      salesman_name: "",
      office_excl: 0,
      electronics_excl: 0,
      building_excl: 0,
      other_excl: 0,
      total_excl: 0,
      total_incl: 0,
    };

    const vatRate = vatRateForProduct({
      category: row?.category,
      item_name: row?.item_name,
      item_code: row?.item_code,
    });
    const category = classifyIncentiveCategory(row);
    if (category === "officeSupplies") current.office_excl += amountExclVat;
    else if (category === "electronics") current.electronics_excl += amountExclVat;
    else if (category === "buildingMaterial") current.building_excl += amountExclVat;
    else current.other_excl += amountExclVat;
    current.total_excl += amountExclVat;
    current.total_incl += amountInclVatFromExcl(amountExclVat, vatRate);

    if (!current.salesman_code) {
      current.salesman_code = normalizeReportSalesmanCode(row?.salesman_code);
      current.salesman_name = normalizeReportSalesmanName(row?.salesman_name)
        || normalizeReportSalesmanName(row?.salesman_code);
    }
    map.set(key, current);
  });

  return map;
}

/**
 * Collection incentive rows for one customer.
 * Receipts are FIFO-settled against that customer's invoices, then each settled
 * chunk is split by category using the invoice's own item mix. Cash-deal
 * invoices are not split — the whole chunk takes the cash rate.
 * Incentive is credited on the receipt date, never the invoice date. A receipt
 * cannot settle an invoice dated after the collection, so posting a later sale
 * cannot move an earlier month's incentive.
 * Collection-speed days always use that invoice's last payment date across the
 * full ledger (not each installment's own date, and not an average).
 * Incentive base is the net (ex-VAT) share of the VAT-inclusive cash collected.
 */
export function buildCustomerIncentiveRows({
  customerCode = "",
  customerName = "",
  transactions = [],
  receipts = [],
  fromDate = "",
  toDate = "",
} = {}) {
  const from = dateOnly(fromDate);
  const to = dateOnly(toDate);
  const profiles = buildInvoiceCategoryProfiles(transactions);
  const { allocations } = matchPaymentsFifo(transactions, receipts, {
    receiptOnOrAfterInvoice: true,
  });
  const lastPaymentDates = lastPaymentDateByInvoice(allocations);

  return (allocations || [])
    .filter((allocation) => {
      const receiptDate = dateOnly(allocation?.receipt_date);
      if (!ISO_DATE.test(receiptDate)) return false;
      if (from && receiptDate < from) return false;
      if (to && receiptDate > to) return false;
      return true;
    })
    .map((allocation) => {
      const key = invoiceKey(allocation.invoice_date, allocation.voucher_number);
      const profile = profiles.get(key);
      const collected = toNumber(allocation.amount);
      const totalIncl = toNumber(profile?.total_incl);
      const isCash = profile
        ? Boolean(profile.is_cash)
        : isCashSalesVoucher(allocation.voucher_number);
      const receiptDate = dateOnly(allocation.receipt_date);
      const lastPaymentDate = lastPaymentDates.get(key) || receiptDate;
      const days = incentiveDaysBetween(lastPaymentDate, allocation.invoice_date);
      const buildingExcl = toNumber(profile?.building_excl);
      const totalExcl = toNumber(profile?.total_excl);
      const eligibleExcl = Math.max(0, totalExcl - buildingExcl);
      // Building material is dropped from the scheme — never enter bases or tiers.
      const bases = { cash: 0, officeSupplies: 0, electronics: 0, other: 0 };
      if (totalIncl <= 0) {
        // No invoice profile mix: treat the whole chunk as eligible (non-BM unknown).
        bases[isCash ? "cash" : "other"] = collected;
      } else if (eligibleExcl <= 0) {
        // Pure building-material invoice — nothing to earn.
      } else if (isCash) {
        bases.cash = (collected * eligibleExcl) / totalIncl;
      } else {
        bases.officeSupplies = (collected * toNumber(profile.office_excl)) / totalIncl;
        bases.electronics = (collected * toNumber(profile.electronics_excl)) / totalIncl;
        bases.other = (collected * toNumber(profile.other_excl)) / totalIncl;
      }

      const tiers = {
        cash: collectionIncentiveTier(days, { cashDeal: true, asOfDate: receiptDate }),
        officeSupplies: collectionIncentiveTier(days, { category: "officeSupplies", asOfDate: receiptDate }),
        electronics: collectionIncentiveTier(days, { category: "electronics", asOfDate: receiptDate }),
        other: collectionIncentiveTier(days, { category: "other", asOfDate: receiptDate }),
      };

      const parts = ["cash", "officeSupplies", "electronics", "other"]
        .map((name) => ({
          base: bases[name],
          tier: tiers[name].key,
          incentive: bases[name] * tiers[name].rate,
        }))
        .filter((part) => part.base > 0);
      const primary = parts.reduce((best, part) => (best && best.base >= part.base ? best : part), null);
      const eligibleBase = bases.cash + bases.officeSupplies + bases.electronics + bases.other;
      const collectedEligible = totalExcl > 0
        ? collected * (eligibleExcl / totalExcl)
        : eligibleBase > 0
          ? collected
          : 0;

      return {
        customer_code: customerCode,
        customer_name: customerName,
        salesman_code: normalizeReportSalesmanCode(profile?.salesman_code),
        salesman_name: normalizeReportSalesmanName(profile?.salesman_name)
          || normalizeReportSalesmanName(profile?.salesman_code),
        invoice_date: dateOnly(allocation.invoice_date),
        voucher_number: String(allocation.voucher_number || ""),
        receipt_date: receiptDate,
        last_payment_date: lastPaymentDate,
        vch_no: String(allocation.vch_no || ""),
        days,
        is_cash: isCash,
        collected_amount: round2(collectedEligible),
        cash_base: round2(bases.cash),
        office_base: round2(bases.officeSupplies),
        electronics_base: round2(bases.electronics),
        other_base: round2(bases.other),
        base: round2(eligibleBase),
        cash_tier: tiers.cash.key,
        office_tier: tiers.officeSupplies.key,
        electronics_tier: tiers.electronics.key,
        other_tier: tiers.other.key,
        cash_incentive: round2(bases.cash * tiers.cash.rate),
        office_incentive: round2(bases.officeSupplies * tiers.officeSupplies.rate),
        electronics_incentive: round2(bases.electronics * tiers.electronics.rate),
        other_incentive: round2(bases.other * tiers.other.rate),
        incentive: round2(parts.reduce((total, part) => total + part.incentive, 0)),
        primary_tier: primary ? primary.tier : "late",
      };
    })
    .filter((row) => row.base > 0);
}

/** Net sales (sales minus credit notes / returns, ex-VAT) per salesman per month. */
export function buildMonthlyNetSalesBySalesman(transactions = [], target = new Map()) {
  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    const date = dateOnly(row?.transaction_date);
    if (!ISO_DATE.test(date)) return;
    // Building material sales never count toward growth incentive.
    if (isBuildingMaterialSale(row)) return;
    const month = date.slice(0, 7);
    const code = normalizeReportSalesmanCode(row?.salesman_code);
    if (!code) return;
    if (isExcludedIncentiveSalesman({
      salesman_code: code,
      salesman_name: row?.salesman_name,
    })) return;
    const amount = toNumber(row?.sales_amount);
    if (!amount) return;
    const signed = isCreditNoteTransaction(row) ? -Math.abs(amount) : amount;

    const byMonth = target.get(code) || new Map();
    byMonth.set(month, toNumber(byMonth.get(month)) + signed);
    target.set(code, byMonth);
  });
  return target;
}

export function computeGrowthIncentive(currentMonthSales, benchmarkSales, { hasHistory = true } = {}) {
  const current = toNumber(currentMonthSales);
  const benchmark = toNumber(benchmarkSales);
  const delta = current - benchmark;
  return {
    currentMonthSales: round2(current),
    benchmarkSales: round2(benchmark),
    salesDelta: hasHistory ? round2(delta) : 0,
    growthIncentive: hasHistory && delta > 0 ? round2(delta * INCENTIVE_RATES.salesGrowth) : 0,
  };
}

/**
 * Best net-sales month before the report month, across all loaded history.
 * The current month is never its own benchmark. `hasHistory` is false in a
 * salesman's very first month, when there is nothing to compare against.
 */
export function resolvePeakMonthlySales(byMonth, currentMonthKey) {
  const entries = byMonth instanceof Map ? [...byMonth.entries()] : Object.entries(byMonth || {});
  let peakMonth = "";
  let peakSales = 0;
  let hasHistory = false;
  entries.forEach(([month, amount]) => {
    const key = String(month || "").slice(0, 7);
    if (!MONTH_KEY.test(key) || key >= currentMonthKey) return;
    hasHistory = true;
    const value = toNumber(amount);
    if (!peakMonth || value > peakSales) {
      peakMonth = key;
      peakSales = value;
    }
  });
  // A salesman whose every past month was negative still gets a zero floor.
  return {
    peakMonth: peakSales > 0 ? peakMonth : "",
    peakSales: Math.max(0, peakSales),
    hasHistory,
  };
}

function comparableIncentiveSalesmanIdentity(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collectIncentiveSalesmanIdentities({ salesman_code: code, salesman_name: name } = {}) {
  const identities = new Set();
  [code, name].forEach((value) => {
    const comparable = comparableIncentiveSalesmanIdentity(value);
    if (!comparable) return;
    identities.add(comparable);
    const tokens = comparable.split(/\s+/).filter(Boolean);
    if (tokens.length === 1 && tokens[0].length >= 3) {
      identities.add(tokens[0]);
    }
  });
  return identities;
}

/**
 * TRENDYOL / NOON are ecom channels, not salesmen.
 * Zia / Asrar (building-material books) are outside the incentive scheme entirely.
 */
export function isExcludedIncentiveSalesman({ salesman_code: code, salesman_name: name } = {}) {
  const ecomHit = [code, name].some((value) => {
    const token = String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
    return Boolean(token) && ECOM_SALESMAN_TOKENS.has(token);
  });
  if (ecomHit) return true;

  for (const identity of collectIncentiveSalesmanIdentities({ salesman_code: code, salesman_name: name })) {
    if (INCENTIVE_EXCLUDED_SALESMAN_IDENTITIES.has(identity)) return true;
    const tokens = identity.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && INCENTIVE_EXCLUDED_FIRST_TOKENS.has(tokens[0])) return true;
  }
  return false;
}

function emptySalesmanSummary(code = "", name = "") {
  return {
    salesman_code: code,
    salesman_name: name || "",
    collected_amount: 0,
    cash_base: 0,
    office_base: 0,
    electronics_base: 0,
    other_base: 0,
    base: 0,
    tier_base: emptyTierBase(),
    tier_incentive: emptyTierBase(),
    eligible_base: 0,
    late_base: 0,
    collection_incentive: 0,
    current_month_sales: 0,
    has_sales_history: false,
    peak_month: "",
    peak_month_sales: 0,
    sales_delta: 0,
    growth_incentive: 0,
    total_incentive: 0,
    receipt_count: 0,
  };
}

function addRowToSummary(summary, row) {
  summary.collected_amount += row.collected_amount;
  summary.cash_base += row.cash_base;
  summary.office_base += row.office_base;
  summary.electronics_base += row.electronics_base;
  summary.other_base += row.other_base;
  summary.base += row.base;
  summary.collection_incentive += row.incentive;
  summary.receipt_count += 1;
  summary.tier_base[row.cash_tier] += row.cash_base;
  summary.tier_base[row.office_tier] += row.office_base;
  summary.tier_base[row.electronics_tier] += row.electronics_base;
  summary.tier_base[row.other_tier] += row.other_base;
  summary.tier_incentive[row.cash_tier] += row.cash_incentive;
  summary.tier_incentive[row.office_tier] += row.office_incentive;
  summary.tier_incentive[row.electronics_tier] += row.electronics_incentive;
  summary.tier_incentive[row.other_tier] += row.other_incentive;
}

function roundSummary(summary) {
  const tierBase = INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = round2(summary.tier_base[key]);
    return carry;
  }, {});
  const tierIncentive = INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = round2(summary.tier_incentive[key]);
    return carry;
  }, {});

  return {
    ...summary,
    collected_amount: round2(summary.collected_amount),
    cash_base: round2(summary.cash_base),
    office_base: round2(summary.office_base),
    electronics_base: round2(summary.electronics_base),
    other_base: round2(summary.other_base),
    base: round2(summary.base),
    tier_base: tierBase,
    tier_incentive: tierIncentive,
    eligible_base: round2(
      INCENTIVE_TIER_KEYS
        .filter((key) => key !== "late")
        .reduce((total, key) => total + tierBase[key], 0),
    ),
    late_base: tierBase.late,
    current_month_sales: round2(summary.current_month_sales),
    peak_month_sales: round2(summary.peak_month_sales),
    sales_delta: round2(summary.sales_delta),
    growth_incentive: round2(summary.growth_incentive),
    collection_incentive: round2(summary.collection_incentive),
    total_incentive: round2(summary.collection_incentive + summary.growth_incentive),
  };
}

function emptyCollectorTierBase() {
  return COLLECTOR_INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = 0;
    return carry;
  }, {});
}

function emptyCollectorSummary(code = "", name = "") {
  return {
    ...emptySalesmanSummary(code, name),
    payee_role: "collector",
    tier_base: emptyCollectorTierBase(),
    tier_incentive: emptyCollectorTierBase(),
  };
}

/**
 * Re-price a settled salesman row with the collector age slabs.
 * The base stays the ex-VAT eligible amount (building material already removed).
 * Category rates are not used. Age is this receipt's own date, so a later
 * installment cannot move an earlier collection into another slab.
 */
export function applyCollectorIncentiveSlab(row = {}) {
  const days = incentiveDaysBetween(row.receipt_date, row.invoice_date);
  const tier = collectorIncentiveTier(days);
  const base = toNumber(row.base);
  return {
    ...row,
    days: days == null ? null : days,
    collector_tier: tier.key,
    primary_tier: tier.key,
    collector_rate: tier.rate,
    incentive: round2(base * tier.rate),
    payee_role: "collector",
  };
}

function addCollectorRowToSummary(summary, row) {
  const base = toNumber(row.base);
  summary.collected_amount += toNumber(row.collected_amount);
  summary.base += base;
  summary.collection_incentive += base * toNumber(row.collector_rate);
  summary.receipt_count += 1;
  const key = row.collector_tier;
  if (summary.tier_base[key] == null) return;
  summary.tier_base[key] += base;
  summary.tier_incentive[key] += base * toNumber(row.collector_rate);
}

function roundCollectorSummary(summary) {
  const tierBase = COLLECTOR_INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = round2(summary.tier_base[key]);
    return carry;
  }, {});
  const tierIncentive = COLLECTOR_INCENTIVE_TIER_KEYS.reduce((carry, key) => {
    carry[key] = round2(summary.tier_incentive[key]);
    return carry;
  }, {});
  const eligibleBase = round2(
    COLLECTOR_INCENTIVE_TIER_KEYS
      .filter((key) => key !== "within60")
      .reduce((total, key) => total + tierBase[key], 0),
  );
  const collectionIncentive = round2(
    COLLECTOR_INCENTIVE_TIER_KEYS.reduce((total, key) => total + tierIncentive[key], 0),
  );
  return {
    ...summary,
    collected_amount: round2(summary.collected_amount),
    base: round2(summary.base),
    tier_base: tierBase,
    tier_incentive: tierIncentive,
    eligible_base: eligibleBase,
    late_base: tierBase.within60,
    collection_incentive: collectionIncentive,
    growth_incentive: 0,
    total_incentive: collectionIncentive,
    payee_role: "collector",
  };
}

function receiptAssignmentKey(customerCode, receiptDate, vchNo) {
  return [
    String(customerCode || "").trim().toUpperCase(),
    dateOnly(receiptDate),
    String(vchNo || "").trim().toUpperCase(),
  ].join("|");
}

/**
 * Pair collector collection visits with the Tally receipts already used for
 * salesman incentive. Same customer, amount within SAR 1, date within 5 days.
 * One visit consumes one receipt. Returns receipt key -> { code, name }.
 */
export function matchCollectorReceiptAssignments({
  customers = [],
  visits = [],
  collectors = [],
} = {}) {
  const collectorById = new Map();
  (Array.isArray(collectors) ? collectors : []).forEach((collector) => {
    const id = String(collector?.id || collector?.user_id || "").trim();
    const code = normalizeReportSalesmanCode(collector?.salesman_code);
    if (!id || !code) return;
    if (isExcludedIncentiveSalesman(collector)) return;
    collectorById.set(id, {
      code,
      name: normalizeReportSalesmanName(collector?.salesman_name) || code,
    });
  });
  if (!collectorById.size) return new Map();

  const tallyReceipts = [];
  (Array.isArray(customers) ? customers : []).forEach((customer) => {
    const customerCode = String(customer?.customerCode || "").trim();
    if (!customerCode) return;
    (Array.isArray(customer?.receipts) ? customer.receipts : []).forEach((receipt) => {
      const amount = toNumber(receipt?.amount);
      const receiptDate = dateOnly(receipt?.receipt_date);
      if (amount <= 0 || !ISO_DATE.test(receiptDate)) return;
      tallyReceipts.push({
        receipt_date: receiptDate,
        customer_code: customerCode,
        customer_name: customer?.customerName || "",
        vch_no: String(receipt?.vch_no || "").trim(),
        amount,
      });
    });
  });

  const appVisits = (Array.isArray(visits) ? visits : []).map((visit) => {
    const createdBy = String(visit?.created_by || "").trim();
    if (!collectorById.has(createdBy)) return null;
    const visitDate = dateOnly(visit?.visit_date || visit?.saved_at);
    if (!ISO_DATE.test(visitDate)) return null;
    return {
      id: String(visit?.id || ""),
      customer_code: String(visit?.customer_code || "").trim(),
      customer_name: String(visit?.customer_name || "").trim(),
      amount_received: toNumber(visit?.amount_received),
      visit_outcome: visit?.visit_outcome || "FUNDS_RECEIVED",
      visit_date: visitDate,
      saved_at: visit?.saved_at || "",
      created_by: createdBy,
    };
  }).filter((visit) => visit && visit.id && visit.amount_received > 0);

  const { matched } = reconcileAppReceiptsToTally({ appVisits, tallyReceipts });
  const assignments = new Map();
  (matched || []).forEach((row) => {
    const collector = collectorById.get(String(row?.visit?.created_by || "").trim());
    if (!collector) return;
    const key = receiptAssignmentKey(
      row?.tally?.customer_code,
      row?.tally?.receipt_date,
      row?.tally?.vch_no,
    );
    if (!assignments.has(key)) assignments.set(key, collector);
  });
  return assignments;
}

/**
 * Full incentive report for a month.
 *
 * @param {object} options
 * @param {string} options.month YYYY-MM
 * @param {Array} options.customers `{ customerCode, customerName, transactions, receipts }`
 * @param {Array<string>|null} options.salesmanCodes Restrict output to these codes.
 * @param {Map|null} options.monthlySalesBySalesman All-history `code -> month -> net sales`.
 *   Falls back to the (shorter) span derivable from `customers`.
 * @param {Array} options.collectorVisits Collection visits by collector profiles.
 * @param {Array} options.collectors `{ id, salesman_code, salesman_name }`
 * @param {boolean} options.includeZeroCollectors Keep a selected collector at zero
 *   when none of their visits matched a Tally receipt.
 */
export function buildSalesmanIncentiveReport({
  month,
  customers = [],
  salesmanCodes = null,
  monthlySalesBySalesman = null,
  collectorVisits = [],
  collectors = [],
  includeZeroCollectors = false,
} = {}) {
  const monthKey = parseIncentiveMonth(month);
  const range = incentiveMonthRange(monthKey);
  const allowed = Array.isArray(salesmanCodes) && salesmanCodes.length
    ? new Set(salesmanCodes.map((code) => normalizeReportSalesmanCode(code)).filter(Boolean))
    : null;

  const derivedMonthlySales = new Map();
  const names = new Map();
  let rows = [];

  (Array.isArray(customers) ? customers : []).forEach((customer) => {
    const transactions = Array.isArray(customer?.transactions) ? customer.transactions : [];
    buildMonthlyNetSalesBySalesman(transactions, derivedMonthlySales);
    transactions.forEach((row) => {
      const code = normalizeReportSalesmanCode(row?.salesman_code);
      const name = normalizeReportSalesmanName(row?.salesman_name)
        || normalizeReportSalesmanName(row?.salesman_code);
      if (code && name && !names.has(code)) names.set(code, name);
    });

    rows = rows.concat(buildCustomerIncentiveRows({
      customerCode: customer?.customerCode || "",
      customerName: customer?.customerName || "",
      transactions,
      receipts: Array.isArray(customer?.receipts) ? customer.receipts : [],
      fromDate: range.from,
      toDate: range.to,
    }));
  });

  const sourceMonthlySales = monthlySalesBySalesman instanceof Map && monthlySalesBySalesman.size
    ? monthlySalesBySalesman
    : derivedMonthlySales;
  const monthlySales = new Map();
  sourceMonthlySales.forEach((byMonth, rawCode) => {
    const code = normalizeReportSalesmanCode(rawCode);
    if (!code) return;
    const combined = monthlySales.get(code) || new Map();
    byMonth.forEach((amount, month) => {
      combined.set(month, toNumber(combined.get(month)) + toNumber(amount));
    });
    monthlySales.set(code, combined);
  });

  const visibleRows = rows
    .filter((row) => !allowed || allowed.has(row.salesman_code))
    .filter((row) => !isExcludedIncentiveSalesman(row))
    .sort((left, right) => (
      left.receipt_date.localeCompare(right.receipt_date)
      || left.customer_code.localeCompare(right.customer_code)
      || left.invoice_date.localeCompare(right.invoice_date)
    ));

  const summaries = new Map();
  function summaryFor(code) {
    if (!summaries.has(code)) {
      summaries.set(code, emptySalesmanSummary(code, names.get(code) || normalizeReportSalesmanName(code)));
    }
    return summaries.get(code);
  }

  visibleRows.forEach((row) => addRowToSummary(summaryFor(row.salesman_code), row));

  monthlySales.forEach((byMonth, code) => {
    if (allowed && !allowed.has(code)) return;
    if (isExcludedIncentiveSalesman({ salesman_code: code, salesman_name: names.get(code) })) return;
    const current = toNumber(byMonth.get(monthKey));
    const { peakMonth, peakSales, hasHistory } = resolvePeakMonthlySales(byMonth, monthKey);
    if (!current && !peakSales && !summaries.has(code)) return;
    const summary = summaryFor(code);
    const growth = computeGrowthIncentive(current, peakSales, { hasHistory });
    summary.has_sales_history = hasHistory;
    summary.current_month_sales = growth.currentMonthSales;
    summary.peak_month = peakMonth;
    summary.peak_month_sales = growth.benchmarkSales;
    summary.sales_delta = growth.salesDelta;
    summary.growth_incentive = growth.growthIncentive;
  });

  const salesmen = [...summaries.values()]
    .map(roundSummary)
    .sort((left, right) => (
      right.total_incentive - left.total_incentive
      || left.salesman_code.localeCompare(right.salesman_code)
    ));

  const assignments = matchCollectorReceiptAssignments({
    customers,
    visits: collectorVisits,
    collectors,
  });
  const collectorSummaries = new Map();
  const collectorDetail = [];

  function collectorSummaryFor(code, name) {
    if (!collectorSummaries.has(code)) {
      collectorSummaries.set(code, emptyCollectorSummary(code, name || normalizeReportSalesmanName(code)));
    }
    return collectorSummaries.get(code);
  }

  rows
    .filter((row) => !isExcludedIncentiveSalesman(row))
    .forEach((row) => {
      const collector = assignments.get(receiptAssignmentKey(
        row.customer_code,
        row.receipt_date,
        row.vch_no,
      ));
      if (!collector) return;
      if (allowed && !allowed.has(collector.code)) return;
      const copy = applyCollectorIncentiveSlab({
        ...row,
        salesman_code: collector.code,
        salesman_name: collector.name,
        invoice_salesman_code: row.salesman_code,
        invoice_salesman_name: row.salesman_name,
      });
      collectorDetail.push(copy);
      addCollectorRowToSummary(collectorSummaryFor(collector.code, collector.name), copy);
    });

  if (includeZeroCollectors) {
    (Array.isArray(collectors) ? collectors : []).forEach((collector) => {
      const code = normalizeReportSalesmanCode(collector?.salesman_code);
      const name = normalizeReportSalesmanName(collector?.salesman_name) || code;
      if (!code || collectorSummaries.has(code)) return;
      if (allowed && !allowed.has(code)) return;
      if (isExcludedIncentiveSalesman({ salesman_code: code, salesman_name: name })) return;
      collectorSummaryFor(code, name);
    });
  }

  const collectorPeople = [...collectorSummaries.values()]
    .map(roundCollectorSummary)
    .sort((left, right) => (
      right.total_incentive - left.total_incentive
      || left.salesman_code.localeCompare(right.salesman_code)
    ));

  collectorDetail.sort((left, right) => (
    left.receipt_date.localeCompare(right.receipt_date)
    || left.customer_code.localeCompare(right.customer_code)
    || left.invoice_date.localeCompare(right.invoice_date)
  ));

  const collectorTotals = collectorPeople.reduce((carry, summary) => {
    carry.collected_amount += summary.collected_amount;
    carry.base += summary.base;
    carry.collection_incentive += summary.collection_incentive;
    carry.receipt_count += summary.receipt_count;
    COLLECTOR_INCENTIVE_TIER_KEYS.forEach((key) => {
      carry.tier_base[key] += summary.tier_base[key];
      carry.tier_incentive[key] += summary.tier_incentive[key];
    });
    return carry;
  }, emptyCollectorSummary());

  const totals = salesmen.reduce((carry, summary) => {
    carry.collected_amount += summary.collected_amount;
    carry.cash_base += summary.cash_base;
    carry.office_base += summary.office_base;
    carry.electronics_base += summary.electronics_base;
    carry.other_base += summary.other_base;
    carry.base += summary.base;
    carry.collection_incentive += summary.collection_incentive;
    carry.current_month_sales += summary.current_month_sales;
    carry.peak_month_sales += summary.peak_month_sales;
    carry.sales_delta += summary.sales_delta;
    carry.growth_incentive += summary.growth_incentive;
    carry.receipt_count += summary.receipt_count;
    INCENTIVE_TIER_KEYS.forEach((key) => {
      carry.tier_base[key] += summary.tier_base[key];
      carry.tier_incentive[key] += summary.tier_incentive[key];
    });
    return carry;
  }, emptySalesmanSummary());

  return {
    month: monthKey,
    monthStart: range.from,
    monthEnd: range.to,
    // Header rates follow the selected month (Dec 2026+ uses the raised Other rates).
    rates: resolveIncentiveRates(range.from),
    rateCutover: INCENTIVE_OTHER_RATE_CUTOVER,
    tierKeys: INCENTIVE_TIER_KEYS,
    fastDays: INCENTIVE_FAST_DAYS,
    slowDays: INCENTIVE_SLOW_DAYS,
    cashDays: INCENTIVE_CASH_DAYS,
    salesmen,
    rows: visibleRows,
    totals: roundSummary(totals),
    collectorTierKeys: COLLECTOR_INCENTIVE_TIER_KEYS,
    collectorRates: COLLECTOR_INCENTIVE_RATES,
    collectors: collectorPeople,
    collectorRows: collectorDetail,
    collectorTotals: roundCollectorSummary(collectorTotals),
  };
}

/**
 * Drop any salesman outside the viewer's team and rebuild totals.
 * Management callers pass no allowed codes and keep the company report.
 */
export function restrictIncentiveReportToCodes(report, allowedCodes) {
  if (!report || !Array.isArray(allowedCodes) || !allowedCodes.length) return report;
  const allowed = new Set(allowedCodes.map((code) => normalizeReportSalesmanCode(code)).filter(Boolean));
  const salesmen = (report.salesmen || []).filter((row) => allowed.has(normalizeReportSalesmanCode(row?.salesman_code)));
  const rows = (report.rows || []).filter((row) => allowed.has(normalizeReportSalesmanCode(row?.salesman_code)));
  const totals = salesmen.reduce((carry, summary) => {
    carry.collected_amount += Number(summary.collected_amount || 0);
    carry.cash_base += Number(summary.cash_base || 0);
    carry.office_base += Number(summary.office_base || 0);
    carry.electronics_base += Number(summary.electronics_base || 0);
    carry.other_base += Number(summary.other_base || 0);
    carry.base += Number(summary.base || 0);
    carry.collection_incentive += Number(summary.collection_incentive || 0);
    carry.current_month_sales += Number(summary.current_month_sales || 0);
    carry.peak_month_sales += Number(summary.peak_month_sales || 0);
    carry.sales_delta += Number(summary.sales_delta || 0);
    carry.growth_incentive += Number(summary.growth_incentive || 0);
    carry.receipt_count += Number(summary.receipt_count || 0);
    INCENTIVE_TIER_KEYS.forEach((key) => {
      carry.tier_base[key] += Number(summary.tier_base?.[key] || 0);
      carry.tier_incentive[key] += Number(summary.tier_incentive?.[key] || 0);
    });
    return carry;
  }, emptySalesmanSummary());

  return {
    ...report,
    salesmen,
    rows,
    totals: roundSummary(totals),
    collectors: [],
    collectorRows: [],
    collectorTotals: roundCollectorSummary(emptyCollectorSummary()),
  };
}
