/**
 * Branch (Riyadh / Dammam / Jeddah) and salesman splits for the KPI upload
 * summary email. Category splits stay in kpiUploadSummaryCategories.js.
 *
 * Branch comes from the voucher type city (RIYADH W/S CREDIT) and, when that
 * text has no city, from the voucher-number prefix (RNFD, RNFR, DNFD, JNFD).
 * The series from before those city letters (NFD/ and a plain number such as
 * 2214) is Riyadh W/S credit. A numeric credit note follows its reference, and
 * falls back to the uploaded warehouse (`source_data.godown`) when the
 * reference carries no city or series prefix.
 */
import { normalizeEodCity } from "./eodStock.js";
import { normalizeSalesmanCode } from "./performanceKpis.js";
import { normalizeReportSalesmanCode, reportSalesmanLabel } from "./salesmanReportIdentity.js";
import {
  expandKpiUploadSummaryCustomerKeys,
  isKpiUploadSummaryCustomerExcluded,
  isOpenInvoiceExpectedThisMonth,
  splitAmountByCategoryMix,
  trailingMonthsEndingAt,
} from "./kpiUploadSummaryCategories.js";
import { normalizeCode } from "./outstanding.js";
import { isEcomSalesmanIdentity, isStoreSalesVoucher, salesmanRowIdentity } from "./salesmanTeamMom.js";
import { isExcludedSalesmanMomRow } from "./salesmanMom.js";

export const KPI_UPLOAD_SUMMARY_BRANCH_KEYS = ["riyadh", "dammam", "jeddah", "other"];

export const KPI_UPLOAD_SUMMARY_BRANCH_LABELS = {
  riyadh: "Riyadh",
  dammam: "Dammam",
  jeddah: "Jeddah",
  other: "Other",
};

/** Cities always listed, even at zero. Other appears only when it has a balance. */
export const KPI_UPLOAD_SUMMARY_BRANCH_ALWAYS = ["riyadh", "dammam", "jeddah"];

function roundMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * 100) / 100;
}

export function emptyBranchBuckets() {
  return {
    riyadh: 0,
    dammam: 0,
    jeddah: 0,
    other: 0,
  };
}

function seriesTokens(value = "") {
  return String(value || "")
    .toUpperCase()
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function normalizeSeriesToken(token = "") {
  const raw = String(token || "").trim().toUpperCase();
  if (!raw) return "";
  return raw
    .replace(/^([A-Z]+)-(\d)/, "$1/$2")
    .replace(/^NFD(\d)/, "NFD/$1");
}

/** City prefix only. A bare number is not a prefix. */
function branchKeyFromPrefixedToken(token = "") {
  const raw = normalizeSeriesToken(token);
  if (!raw) return "";
  if (raw.startsWith("JNFD/") || raw.startsWith("JNFR/") || raw.startsWith("JC/") || raw.startsWith("JED")) return "jeddah";
  if (raw.startsWith("DNFD/") || raw.startsWith("DNFR/") || raw.startsWith("DC/")) return "dammam";
  if (raw.startsWith("RNFD/") || raw.startsWith("RNFR/") || raw.startsWith("RC/") || raw.startsWith("RS/")) return "riyadh";
  if (raw.startsWith("NFD/")) return "riyadh";
  return "";
}

/**
 * City from a voucher number or a credit-note reference.
 * Plain numbers count as Riyadh only when `plainNumeric` is set, so a numeric
 * credit note can still follow a Jeddah or Dammam reference.
 */
function branchKeyFromSeriesText(value = "", { plainNumeric = false } = {}) {
  const tokens = seriesTokens(value);
  let sawPlainNumber = false;
  for (const token of tokens) {
    const key = branchKeyFromPrefixedToken(token);
    if (key) return key;
    if (/^\d+$/.test(token)) sawPlainNumber = true;
  }
  if (plainNumeric && sawPlainNumber) return "riyadh";
  return "";
}

export function kpiUploadSummaryBranchKey(voucherType = "", voucherNumber = "", reference = "", godown = "") {
  const fromType = normalizeEodCity(voucherType);
  if (fromType) return fromType;
  const fromNumber = branchKeyFromSeriesText(voucherNumber);
  if (fromNumber) return fromNumber;
  const refText = String(reference || "").trim();
  if (refText) {
    const fromRef = branchKeyFromSeriesText(reference, { plainNumeric: true });
    if (fromRef) return fromRef;
    return normalizeEodCity(godown) || "other";
  }
  const fromGodown = normalizeEodCity(godown);
  if (fromGodown) return fromGodown;
  if (branchKeyFromSeriesText(voucherNumber, { plainNumeric: true })) return "riyadh";
  return "other";
}

export function addBranchAmount(buckets = {}, branchKey = "other", amount = 0) {
  const next = { ...emptyBranchBuckets(), ...buckets };
  const key = KPI_UPLOAD_SUMMARY_BRANCH_KEYS.includes(branchKey) ? branchKey : "other";
  next[key] = Number(next[key] || 0) + Number(amount || 0);
  return next;
}

export function roundBranchBuckets(buckets = {}) {
  const next = emptyBranchBuckets();
  KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
    next[key] = roundMoney(buckets?.[key]);
  });
  return next;
}

/**
 * Scale branch buckets so they sum to `total`. Drift lands on the largest bucket.
 * A zero source with a non-zero total is left on Other (unallocated).
 */
export function scaleBranchBuckets(buckets = {}, total = 0) {
  const raw = roundBranchBuckets(buckets);
  const keys = KPI_UPLOAD_SUMMARY_BRANCH_KEYS;
  const sum = roundMoney(keys.reduce((acc, key) => acc + raw[key], 0));
  const target = roundMoney(total);
  if (!(Math.abs(sum) > 0.009)) {
    const next = emptyBranchBuckets();
    if (Math.abs(target) > 0.009) next.other = target;
    return next;
  }
  const factor = target / sum;
  const scaled = emptyBranchBuckets();
  keys.forEach((key) => {
    scaled[key] = roundMoney(raw[key] * factor);
  });
  const drift = roundMoney(target - keys.reduce((acc, key) => acc + scaled[key], 0));
  if (drift) {
    const host = keys.reduce((best, key) => (
      Math.abs(scaled[key]) > Math.abs(scaled[best]) ? key : best
    ), "other");
    scaled[host] = roundMoney(scaled[host] + drift);
  }
  return scaled;
}

export function visibleBranchKeys(buckets = {}, { always = KPI_UPLOAD_SUMMARY_BRANCH_ALWAYS } = {}) {
  const keys = [...always];
  if (Math.abs(Number(buckets?.other || 0)) > 0.5) keys.push("other");
  return keys;
}

function factMonth(fact) {
  return String(fact?.month || fact?.m || "").slice(0, 7);
}

function factVoucherType(fact) {
  return fact?.voucher_type || fact?.vt || "";
}

function factBranchKey(fact) {
  return kpiUploadSummaryBranchKey(
    factVoucherType(fact),
    fact?.voucher_number || fact?.vn || "",
    fact?.reference || fact?.ref || "",
    fact?.godown || fact?.source_data?.godown || "",
  );
}

function factSalesAmount(fact) {
  return Number(fact?.sales_amount ?? fact?.a ?? fact?.s ?? 0);
}

function factCreditAmount(fact) {
  return Number(fact?.credit_sales_amount ?? fact?.cra ?? 0);
}

function factCustomer(fact) {
  return normalizeCode(fact?.customer_code || fact?.cc || "");
}

function factSalesmanCode(fact) {
  return normalizeReportSalesmanCode(fact?.salesman_code || fact?.sc || "");
}

function factSalesmanName(fact) {
  return String(fact?.salesman_name || fact?.sn || "").trim();
}

export function rosterCodeSet(salesmanCodes = null) {
  if (salesmanCodes instanceof Set && salesmanCodes.size) return salesmanCodes;
  if (!Array.isArray(salesmanCodes) || !salesmanCodes.length) return null;
  const set = new Set();
  salesmanCodes.forEach((code) => {
    const raw = normalizeSalesmanCode(code);
    const canonical = normalizeReportSalesmanCode(code);
    if (raw) set.add(raw);
    if (canonical) {
      set.add(canonical);
      set.add(normalizeSalesmanCode(canonical));
    }
  });
  return set.size ? set : null;
}

export function salesmanInRoster(code, roster = null) {
  if (!roster || !roster.size) return true;
  const raw = normalizeSalesmanCode(code);
  const canonical = normalizeReportSalesmanCode(code);
  return roster.has(raw) || roster.has(canonical) || roster.has(normalizeSalesmanCode(canonical));
}

function monthSetOf(months) {
  if (months instanceof Set) return months;
  if (!Array.isArray(months)) return null;
  return new Set(months.map((month) => String(month || "").slice(0, 7)).filter(Boolean));
}

export function sumSalesBranchBucketsFromFacts(facts = [], {
  month = "",
  salesmanCodes = null,
} = {}) {
  const monthKey = String(month || "").slice(0, 7);
  const roster = rosterCodeSet(salesmanCodes);
  let buckets = emptyBranchBuckets();
  (facts || []).forEach((fact) => {
    if (monthKey && factMonth(fact) !== monthKey) return;
    if (!salesmanInRoster(factSalesmanCode(fact), roster)) return;
    const amount = factSalesAmount(fact);
    if (!Number.isFinite(amount) || amount === 0) return;
    buckets = addBranchAmount(buckets, factBranchKey(fact), amount);
  });
  return roundBranchBuckets(buckets);
}

export function sumCreditBranchBucketsFromFacts(facts = [], {
  months = null,
  salesmanCodes = null,
  excludedCustomerCodes = null,
} = {}) {
  const allowed = monthSetOf(months);
  const roster = rosterCodeSet(salesmanCodes);
  let buckets = emptyBranchBuckets();
  (facts || []).forEach((fact) => {
    const month = factMonth(fact);
    if (allowed && allowed.size && !allowed.has(month)) return;
    if (!salesmanInRoster(factSalesmanCode(fact), roster)) return;
    if (isKpiUploadSummaryCustomerExcluded(factCustomer(fact), excludedCustomerCodes)) return;
    const amount = factCreditAmount(fact);
    if (!Number.isFinite(amount) || amount === 0) return;
    buckets = addBranchAmount(buckets, factBranchKey(fact), amount);
  });
  return roundBranchBuckets(buckets);
}

/**
 * Per-customer branch weights. Prefers `month` and falls back to all months,
 * matching the category mix used for collection allocation.
 */
export function buildCustomerBranchMixFromFacts(facts = [], {
  month = "",
  salesmanCodes = null,
} = {}) {
  const monthKey = String(month || "").slice(0, 7);
  const roster = rosterCodeSet(salesmanCodes);
  const byMonth = new Map();
  const byAll = new Map();

  const touch = (map, customer, branch, amount) => {
    if (!customer) return;
    const current = map.get(customer) || emptyBranchBuckets();
    map.set(customer, addBranchAmount(current, branch, Math.abs(amount)));
  };

  (facts || []).forEach((fact) => {
    if (!salesmanInRoster(factSalesmanCode(fact), roster)) return;
    const amount = factSalesAmount(fact);
    if (!Number.isFinite(amount) || amount === 0) return;
    const customer = factCustomer(fact);
    const branch = factBranchKey(fact);
    touch(byAll, customer, branch, amount);
    if (monthKey && factMonth(fact) === monthKey) touch(byMonth, customer, branch, amount);
  });

  const mix = new Map();
  const customers = new Set([...byAll.keys(), ...byMonth.keys()]);
  customers.forEach((customer) => {
    const preferred = byMonth.get(customer);
    const preferredTotal = preferred
      ? KPI_UPLOAD_SUMMARY_BRANCH_KEYS.reduce((sum, key) => sum + Number(preferred[key] || 0), 0)
      : 0;
    mix.set(customer, roundBranchBuckets(preferredTotal > 0 ? preferred : (byAll.get(customer) || emptyBranchBuckets())));
  });
  return mix;
}

export function branchMixForCustomer(mix, customerCode = "") {
  if (!(mix instanceof Map)) return null;
  const keys = expandKpiUploadSummaryCustomerKeys(customerCode);
  for (const key of keys) {
    const found = mix.get(key);
    if (found) return found;
  }
  return null;
}

function branchWeightTotal(mix) {
  if (!mix) return 0;
  return KPI_UPLOAD_SUMMARY_BRANCH_KEYS.reduce((sum, key) => sum + Number(mix[key] || 0), 0);
}

export function allocateAmountToBranchBuckets(amount, mix) {
  const value = Number(amount || 0);
  if (!(value > 0)) return emptyBranchBuckets();
  const total = branchWeightTotal(mix);
  if (!(total > 0)) return addBranchAmount(emptyBranchBuckets(), "other", value);
  let buckets = emptyBranchBuckets();
  KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
    buckets = addBranchAmount(buckets, key, value * (Number(mix[key] || 0) / total));
  });
  return buckets;
}

export function allocateReceiptsToBranchBuckets(receipts = [], customerMix = new Map(), excludedCustomerCodes = null) {
  let buckets = emptyBranchBuckets();
  (receipts || []).forEach((receipt) => {
    const amount = Number(receipt?.amount || 0);
    if (!(amount > 0)) return;
    if (isKpiUploadSummaryCustomerExcluded(receipt?.customer_code, excludedCustomerCodes)) return;
    const mix = branchMixForCustomer(customerMix, receipt?.customer_code);
    const split = allocateAmountToBranchBuckets(amount, mix);
    KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
      buckets = addBranchAmount(buckets, key, split[key]);
    });
  });
  return roundBranchBuckets(buckets);
}

export function sumOutstandingBranchBuckets(invoices = [], customerMix = new Map(), excludedCustomerCodes = null) {
  let buckets = emptyBranchBuckets();
  (invoices || []).forEach((invoice) => {
    const amount = Number(invoice?.pending_amount ?? invoice?.amount ?? 0);
    if (!(amount > 0)) return;
    if (isKpiUploadSummaryCustomerExcluded(invoice?.customer_code, excludedCustomerCodes)) return;
    const mix = branchMixForCustomer(customerMix, invoice?.customer_code);
    const split = allocateAmountToBranchBuckets(amount, mix);
    KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
      buckets = addBranchAmount(buckets, key, split[key]);
    });
  });
  return roundBranchBuckets(buckets);
}

/**
 * Still-open invoices expected this month, electronics omitted, then split by
 * the customer's sales city. Sum of branches matches the BM+Rest add-on.
 */
export function sumExpectedCollectionBranchBuckets(invoices = [], {
  avgDaysByCustomer = new Map(),
  categoryMix = new Map(),
  branchMix = new Map(),
  monthEnd = "",
  excludedCustomerCodes = null,
} = {}) {
  let buckets = emptyBranchBuckets();
  (invoices || []).forEach((invoice) => {
    const amount = Number(invoice?.pending_amount ?? invoice?.amount ?? 0);
    if (!(amount > 0)) return;
    const customer = normalizeCode(invoice?.customer_code);
    if (isKpiUploadSummaryCustomerExcluded(customer, excludedCustomerCodes)) return;
    const avgDays = avgDaysByCustomer instanceof Map
      ? avgDaysByCustomer.get(customer)
      : avgDaysByCustomer?.[customer];
    if (!isOpenInvoiceExpectedThisMonth({
      invoiceDate: invoice?.invoice_date,
      avgDays,
      monthEnd,
    })) return;
    const categories = categoryMix instanceof Map
      ? categoryMix.get(customer)
      : categoryMix?.[customer];
    const split = splitAmountByCategoryMix(amount, categories);
    const eligible = Number(split.buildingMaterial || 0) + Number(split.rest || 0);
    if (!(eligible > 0)) return;
    const cities = branchMixForCustomer(branchMix, customer);
    const byBranch = allocateAmountToBranchBuckets(eligible, cities);
    KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
      buckets = addBranchAmount(buckets, key, byBranch[key]);
    });
  });
  return roundBranchBuckets(buckets);
}

export function reconstructPriorOutstandingBranchBuckets({
  currentOutstanding = {},
  creditSalesThisMonth = {},
  collectionMtd = {},
} = {}) {
  const next = emptyBranchBuckets();
  KPI_UPLOAD_SUMMARY_BRANCH_KEYS.forEach((key) => {
    next[key] = Math.max(
      0,
      roundMoney(
        Number(currentOutstanding?.[key] || 0)
        - Number(creditSalesThisMonth?.[key] || 0)
        + Number(collectionMtd?.[key] || 0),
      ),
    );
  });
  return next;
}

function preferMonthBranchMix(allMix, byMonth, monthKey) {
  const monthMix = byMonth instanceof Map ? byMonth.get(monthKey) : null;
  if (!(monthMix instanceof Map) || !monthMix.size) return allMix;
  const merged = new Map(allMix);
  monthMix.forEach((buckets, customer) => {
    if (branchWeightTotal(buckets) > 0) merged.set(customer, roundBranchBuckets(buckets));
  });
  return merged;
}

function asMixMap(mix) {
  if (mix instanceof Map) return mix;
  if (mix && typeof mix === "object") return new Map(Object.entries(mix));
  return null;
}

/**
 * Sales / collection / DSO inputs by branch.
 * `salesByMonth` and `customerBranchMix` from the active-sales scan win over
 * the BI cube, because that scan can read voucher-number prefixes.
 */
export function buildKpiUploadSummaryBranchBreakdown({
  facts = [],
  month = "",
  priorMonth = "",
  salesmanCodes = null,
  currentReceipts = [],
  priorReceipts = [],
  outstandingInvoices = [],
  avgDaysByCustomer = new Map(),
  categoryMix = new Map(),
  monthEnd = "",
  excludedCustomerCodes = null,
  customerBranchMix = null,
  customerBranchMixByMonth = null,
  salesByMonth = null,
} = {}) {
  const monthKey = String(month || "").slice(0, 7);
  const priorKey = String(priorMonth || "").slice(0, 7);
  const providedMix = asMixMap(customerBranchMix);
  const branchMix = providedMix && providedMix.size
    ? preferMonthBranchMix(providedMix, customerBranchMixByMonth, monthKey)
    : buildCustomerBranchMixFromFacts(facts, { salesmanCodes });
  const priorBranchMix = priorKey && providedMix && providedMix.size
    ? preferMonthBranchMix(providedMix, customerBranchMixByMonth, priorKey)
    : null;
  const monthSales = salesByMonth?.[monthKey];
  const priorSales = priorKey ? salesByMonth?.[priorKey] : null;

  return {
    salesBuckets: monthSales
      ? roundBranchBuckets(monthSales)
      : sumSalesBranchBucketsFromFacts(facts, { month: monthKey, salesmanCodes }),
    priorSalesBuckets: priorSales
      ? roundBranchBuckets(priorSales)
      : (priorKey
        ? sumSalesBranchBucketsFromFacts(facts, { month: priorKey, salesmanCodes })
        : emptyBranchBuckets()),
    collectionBuckets: allocateReceiptsToBranchBuckets(currentReceipts, branchMix),
    priorCollectionBuckets: priorKey
      ? allocateReceiptsToBranchBuckets(
        priorReceipts,
        priorBranchMix || buildCustomerBranchMixFromFacts(facts, { month: priorKey, salesmanCodes }),
      )
      : emptyBranchBuckets(),
    expectedCollectionBuckets: sumExpectedCollectionBranchBuckets(outstandingInvoices, {
      avgDaysByCustomer,
      categoryMix,
      branchMix,
      monthEnd,
      excludedCustomerCodes,
    }),
    outstandingBuckets: sumOutstandingBranchBuckets(outstandingInvoices, branchMix, excludedCustomerCodes),
    credit3m: sumCreditBranchBucketsFromFacts(facts, {
      months: trailingMonthsEndingAt(monthKey, 3),
      salesmanCodes,
      excludedCustomerCodes,
    }),
    priorCredit3m: priorKey
      ? sumCreditBranchBucketsFromFacts(facts, {
        months: trailingMonthsEndingAt(priorKey, 3),
        salesmanCodes,
        excludedCustomerCodes,
      })
      : emptyBranchBuckets(),
    creditThisMonth: sumCreditBranchBucketsFromFacts(facts, {
      months: [monthKey],
      salesmanCodes,
      excludedCustomerCodes,
    }),
    collectionMtd: allocateReceiptsToBranchBuckets(currentReceipts, branchMix, excludedCustomerCodes),
  };
}

export function isKpiUploadSummarySalesmanListed(row = {}) {
  const label = reportSalesmanLabel(row);
  const identity = salesmanRowIdentity({
    ...row,
    label,
    category: label,
    salesman_code: row.salesman_code || row.code || "",
    salesman_name: row.salesman_name || row.name || "",
  });
  if (isStoreSalesVoucher(identity) || isEcomSalesmanIdentity(identity)) return false;
  return !isExcludedSalesmanMomRow(identity);
}

function ensureSalesman(people, code, name) {
  const key = normalizeReportSalesmanCode(code);
  if (!key) return null;
  const current = people.get(key) || {
    code: key,
    name: String(name || "").trim(),
    outstanding: 0,
    collectionMtd: 0,
    credit3m: 0,
    priorCredit3m: 0,
    creditThisMonth: 0,
  };
  if (!current.name && name) current.name = String(name).trim();
  people.set(key, current);
  return current;
}

/**
 * Per-salesman rolling-3m DSO inputs.
 * Credit sales follow the invoice salesman. Open AR and this month's receipts
 * follow each customer's sales mix across salesmen (same idea as category DSO).
 */
export function buildKpiUploadSummarySalesmanBreakdown({
  facts = [],
  month = "",
  priorMonth = "",
  currentReceipts = [],
  outstandingInvoices = [],
  excludedCustomerCodes = null,
} = {}) {
  const monthKey = String(month || "").slice(0, 7);
  const priorKey = String(priorMonth || "").slice(0, 7);
  const creditMonths = new Set(trailingMonthsEndingAt(monthKey, 3));
  const priorCreditMonths = new Set(priorKey ? trailingMonthsEndingAt(priorKey, 3) : []);
  const people = new Map();
  const weights = new Map();

  (facts || []).forEach((fact) => {
    const code = factSalesmanCode(fact);
    if (!code) return;
    const name = factSalesmanName(fact);
    const sales = factSalesAmount(fact);
    if (Number.isFinite(sales) && sales !== 0) {
      const customer = factCustomer(fact);
      if (customer) {
        const bySalesman = weights.get(customer) || new Map();
        const current = bySalesman.get(code) || { code, name, weight: 0 };
        if (!current.name && name) current.name = name;
        current.weight += Math.abs(sales);
        bySalesman.set(code, current);
        weights.set(customer, bySalesman);
      }
    }
    const credit = factCreditAmount(fact);
    if (!Number.isFinite(credit) || credit === 0) return;
    if (isKpiUploadSummaryCustomerExcluded(factCustomer(fact), excludedCustomerCodes)) return;
    const factMonthKey = factMonth(fact);
    const person = ensureSalesman(people, code, name);
    if (!person) return;
    if (creditMonths.has(factMonthKey)) person.credit3m += credit;
    if (priorCreditMonths.has(factMonthKey)) person.priorCredit3m += credit;
    if (factMonthKey === monthKey) person.creditThisMonth += credit;
  });

  const splitByWeight = (customerCode, amount, field) => {
    const bySalesman = weights.get(normalizeCode(customerCode))
      || expandKpiUploadSummaryCustomerKeys(customerCode)
        .map((key) => weights.get(key))
        .find(Boolean);
    const value = Number(amount || 0);
    if (!(value > 0) || !bySalesman || !bySalesman.size) return;
    let total = 0;
    bySalesman.forEach((entry) => {
      total += Number(entry.weight || 0);
    });
    if (!(total > 0)) return;
    bySalesman.forEach((entry) => {
      const person = ensureSalesman(people, entry.code, entry.name);
      if (!person) return;
      person[field] += value * (Number(entry.weight || 0) / total);
    });
  };

  (outstandingInvoices || []).forEach((invoice) => {
    const amount = Number(invoice?.pending_amount ?? invoice?.amount ?? 0);
    if (!(amount > 0)) return;
    if (isKpiUploadSummaryCustomerExcluded(invoice?.customer_code, excludedCustomerCodes)) return;
    splitByWeight(invoice?.customer_code, amount, "outstanding");
  });
  (currentReceipts || []).forEach((receipt) => {
    const amount = Number(receipt?.amount || 0);
    if (!(amount > 0)) return;
    if (isKpiUploadSummaryCustomerExcluded(receipt?.customer_code, excludedCustomerCodes)) return;
    splitByWeight(receipt?.customer_code, amount, "collectionMtd");
  });

  return {
    people: [...people.values()]
      .map((person) => ({
        code: person.code,
        name: person.name,
        label: reportSalesmanLabel({
          salesman_code: person.code,
          salesman_name: person.name,
        }),
        outstanding: roundMoney(person.outstanding),
        collectionMtd: roundMoney(person.collectionMtd),
        credit3m: roundMoney(person.credit3m),
        priorCredit3m: roundMoney(person.priorCredit3m),
        creditThisMonth: roundMoney(person.creditThisMonth),
      }))
      .filter((person) => isKpiUploadSummarySalesmanListed({
        salesman_code: person.code,
        salesman_name: person.name || person.label,
        label: person.label,
      }))
      .filter((person) => (
        person.outstanding > 0.5
        || person.credit3m > 0.5
        || person.priorCredit3m > 0.5
        || person.collectionMtd > 0.5
      )),
  };
}
