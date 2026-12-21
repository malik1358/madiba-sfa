import {
  PERFORMANCE_KPI_LABELS,
  formatAchievementPercent,
  formatPerformanceKpiValue,
} from "./performanceKpis.js";
import {
  buildFilteredPerformanceKpi,
  compareKpiActualToPriorMonth,
  compareKpiEstimateToPriorMonth,
  sumFilteredKpiColumns,
  sumFilteredKpiEstimateVsPriorMonth,
  sumFilteredKpiPaceEstimates,
} from "./kpiTargetsTable.js";
import {
  buildCategoryCollectionDaysRows,
  buildCategoryReceivableDays,
  buildKpiUploadSummaryCategoryRows,
  insertKpiUploadSummaryCategoryRows,
  reconstructPriorOutstandingCategoryBuckets,
  resolveExpectedCollectionMonthEndEstimate,
  sumCreditSalesCategoryBucketsFromFacts,
  trailingMonthsEndingAt,
  withKpiUploadSummaryNonBuilding,
} from "./kpiUploadSummaryCategories.js";
import { achievementPercent } from "./performanceKpis.js";
import {
  receivableDays,
  receivableDaysChangeTone,
  receivableTrailingDays,
} from "./receivableDays.js";
import {
  KPI_UPLOAD_SUMMARY_BRANCH_LABELS,
  reconstructPriorOutstandingBranchBuckets,
  scaleBranchBuckets,
  visibleBranchKeys,
} from "./kpiUploadSummaryDimensions.js";
import { previousMonthKey } from "./categoryGrowth.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { resolveAppOrigin } from "./inactivityEmail.js";

/** Footer rows from KPI Targets, emailed as columns after sales/receipt uploads. */
export const KPI_UPLOAD_SUMMARY_ROW_KEYS = [
  "totalFiltered",
  "paceEstimate",
  "vsLastMonth",
];

export const KPI_UPLOAD_SUMMARY_ROW_LABELS = {
  totalFiltered: "Total (filtered)",
  paceEstimate: "Estimated month-end sales",
  vsLastMonth: "vs last month",
};

/**
 * Match the KPI Targets footer columns the live page uses for upload summary:
 * Total sales, Collection (has a target), and Total cash collected (Collection + cash info).
 */
export const KPI_UPLOAD_SUMMARY_KPI_KEYS = [
  "totalSales",
  "collection",
  "totalCashCollected",
];

/** Company-wide rolling 3m DSO row appended after the salesman KPI footer rows. */
export const KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_KEY = "averageCollectionDays3m";
export const KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_LABEL = "Avg collection days (Rolling 3m)";
export const KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS = [
  {
    key: "averageCollectionDays3m",
    label: "Avg collection days (Rolling 3m)",
    field: "receivable_days_3m",
    previousField: "receivable_days_3m",
    usePriorMonthRow: true,
    statusLabel: "Lower is better · Rolling 3m DSO",
  },
];

const COLLECTION_DAYS_KEYS = new Set(
  KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS.map((variant) => variant.key),
);

/** Company rolling 4-month active customers with MoM vs the prior complete month. */
export const KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY = "activeCustomers";
export const KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_LABEL = "Active customers";

/** Trailing 120-day net sales in the Active Customers window vs end of last month. */
export const KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY = "activeCustomersSales";
export const KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_LABEL = "Active customers sales (120d)";

export const KPI_UPLOAD_SUMMARY_PENDING_KEY = "kpi_upload_summary_email_pending_v1";
export const KPI_UPLOAD_SUMMARY_LAST_SENT_KEY = "kpi_upload_summary_email_last_sent";

/** Wait after the last sales/receipt upload before sending (debounce window). */
export const KPI_UPLOAD_SUMMARY_DEBOUNCE_MS = 18 * 60 * 1000;

export const DEFAULT_KPI_UPLOAD_SUMMARY_EMAIL_TO = "malik@pinasz.com";
export const DEFAULT_KPI_UPLOAD_SUMMARY_EMAIL_CC = "fazlur.rahiman@noorshukran.com";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function mergeEmailList(defaults, extraValue) {
  const extras = parseEmailList(extraValue);
  const base = parseEmailList(defaults).filter((email) => isLikelyEmail(email));
  return [...new Set([...base, ...extras].filter((email) => isLikelyEmail(email)))];
}

export function resolveKpiUploadSummaryEmailRecipients(env = process.env) {
  const testTo = String(env.KPI_UPLOAD_SUMMARY_EMAIL_TEST_TO || "").trim();
  if (testTo) return parseEmailList(testTo).filter((email) => isLikelyEmail(email));
  return mergeEmailList(
    DEFAULT_KPI_UPLOAD_SUMMARY_EMAIL_TO,
    env.KPI_UPLOAD_SUMMARY_EMAIL_TO,
  );
}

export function resolveKpiUploadSummaryEmailCc(env = process.env, to = []) {
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  return mergeEmailList(
    DEFAULT_KPI_UPLOAD_SUMMARY_EMAIL_CC,
    env.KPI_UPLOAD_SUMMARY_EMAIL_CC,
  ).filter((email) => !recipients.has(email.toLowerCase()));
}

export function buildKpiUploadSummaryReportUrl(env = process.env) {
  return `${resolveAppOrigin(env).replace(/\/+$/, "")}/management/kpi-targets`;
}

export function buildKpiUploadSummaryActiveCustomersReportUrl(env = process.env) {
  return `${resolveAppOrigin(env).replace(/\/+$/, "")}/management/active-customers`;
}

export function nextKpiUploadSummarySendAfter(now = new Date(), debounceMs = KPI_UPLOAD_SUMMARY_DEBOUNCE_MS) {
  const base = now instanceof Date ? now : new Date(now);
  const ms = Math.max(60_000, Number(debounceMs) || KPI_UPLOAD_SUMMARY_DEBOUNCE_MS);
  return new Date(base.getTime() + ms).toISOString();
}

export function mergeKpiUploadSummaryPending(previous = {}, {
  trigger = "",
  now = new Date(),
  debounceMs = KPI_UPLOAD_SUMMARY_DEBOUNCE_MS,
} = {}) {
  const triggers = [...new Set([
    ...(Array.isArray(previous?.triggers) ? previous.triggers : []),
    String(trigger || "").trim(),
  ].filter(Boolean))];
  const uploadedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  return {
    pending: true,
    lastUploadAt: uploadedAt,
    sendAfter: nextKpiUploadSummarySendAfter(now, debounceMs),
    triggers,
  };
}

export function isKpiUploadSummaryDue(pending, now = new Date()) {
  if (!pending || pending.pending !== true) return false;
  const sendAfter = Date.parse(String(pending.sendAfter || ""));
  if (!Number.isFinite(sendAfter)) return false;
  const when = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return when >= sendAfter;
}

/**
 * KPI Targets page stores targets as flat row fields; API snapshots keep them
 * under `targets`. Normalize so footer totals match the on-screen table.
 */
export function withFlatKpiTargets(row = {}) {
  const targets = row?.targets && typeof row.targets === "object" ? row.targets : {};
  const pick = (key) => (
    row?.[key] != null && row[key] !== ""
      ? row[key]
      : (targets[key] ?? 0)
  );
  return {
    ...row,
    officeSupplies: pick("officeSupplies"),
    localItemSales: pick("localItemSales"),
    otherSales: pick("otherSales"),
    totalSales: pick("totalSales"),
    collection: pick("collection"),
    newCustomers: pick("newCustomers"),
    repeatCustomers: pick("repeatCustomers"),
  };
}

/**
 * MoM comparison for average collection days (rolling 3m DSO).
 * Lower days is improvement: direction "up" = improving (green), "down" = getting worse.
 */
export function compareAverageCollectionDaysToPriorMonth(currentDays, previousDays) {
  if (currentDays == null || currentDays === "") return null;
  const value = Number(currentDays);
  if (!Number.isFinite(value)) return null;
  if (previousDays == null || previousDays === "") {
    return {
      estimate: value,
      priorActual: null,
      delta: null,
      percent: null,
      direction: "flat",
      polarity: "lower-is-better",
    };
  }
  const prior = Number(previousDays);
  if (!Number.isFinite(prior)) {
    return {
      estimate: value,
      priorActual: null,
      delta: null,
      percent: null,
      direction: "flat",
      polarity: "lower-is-better",
    };
  }
  const delta = Math.round((value - prior) * 10) / 10;
  const percent = prior > 0
    ? (delta / prior) * 100
    : (value === 0 ? 0 : null);
  const tone = receivableDaysChangeTone(value, prior);
  return {
    estimate: value,
    priorActual: prior,
    delta,
    percent,
    direction: tone === "up" || tone === "down" ? tone : "flat",
    polarity: "lower-is-better",
  };
}

function latestReceivableMonthRow(report = null) {
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  return [...rows].reverse().find((row) => (
    row?.receivable_days != null
    || row?.receivable_days_3m != null
    || row?.receivable_days_12m != null
  )) || null;
}

function priorReceivableMonthRow(report = null, monthKey = "") {
  const priorMonth = previousMonthKey(monthKey);
  if (!priorMonth) return null;
  const monthly = report?.monthly && typeof report.monthly === "object" ? report.monthly : null;
  if (monthly?.[priorMonth]) return monthly[priorMonth];
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  return rows.find((row) => String(row?.month || "").slice(0, 7) === priorMonth) || null;
}

/**
 * Build one company Avg collection days email row (rolling 3m) from the BI report.
 */
export function buildAverageCollectionDaysSummaryRow(report = null, variant = KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS[0]) {
  const config = variant && typeof variant === "object"
    ? variant
    : KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS[0];
  const latest = latestReceivableMonthRow(report);
  if (!latest) return null;
  const currentRaw = latest[config.field];
  if (currentRaw == null || currentRaw === "") return null;
  const currentDays = Number(currentRaw);
  if (!Number.isFinite(currentDays)) return null;

  let previousDays = null;
  if (config.usePriorMonthRow) {
    const priorRow = priorReceivableMonthRow(report, latest.month);
    const priorRaw = priorRow?.[config.previousField];
    previousDays = priorRaw == null || priorRaw === "" ? null : priorRaw;
  } else if (Object.prototype.hasOwnProperty.call(latest, config.previousField)) {
    previousDays = latest[config.previousField];
  }

  return {
    key: config.key,
    label: config.label,
    kind: "collectionDays",
    month: String(latest.month || "").slice(0, 7),
    totalFiltered: {
      actual: currentDays,
      target: 0,
      achievement: null,
      statusLabel: config.statusLabel,
      statusTone: "neutral",
    },
    paceEstimate: {
      estimate: null,
      target: 0,
      achievement: null,
    },
    vsLastMonth: compareAverageCollectionDaysToPriorMonth(currentDays, previousDays),
  };
}

/**
 * Build company Avg collection days rows included in the upload summary (rolling 3m only).
 */
export function buildAverageCollectionDaysSummaryRows(report = null) {
  return KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS
    .map((variant) => buildAverageCollectionDaysSummaryRow(report, variant))
    .filter(Boolean);
}

function roundCollectionMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * Company rolling 3m DSO from live outstanding and credit sales.
 * Used when legal-queue customers have been removed from those inputs.
 * Prior-month DSO reconstructs month-end AR as AR_now − credit sales this month + collections MTD.
 */
export function buildAverageCollectionDaysSummaryRowFromInputs(inputs = null, {
  monthKey = "",
  priorMonthKey = "",
  asOf = "",
} = {}) {
  if (!inputs || typeof inputs !== "object") return null;
  const month = String(monthKey || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const days = receivableTrailingDays(month, 3, asOf);
  const currentDays = receivableDays(inputs.outstanding, inputs.credit3m, days);
  if (currentDays == null) return null;
  const priorKey = String(priorMonthKey || previousMonthKey(month) || "").slice(0, 7);
  const priorOutstanding = Math.max(
    0,
    roundCollectionMoney(
      Number(inputs.outstanding || 0) - Number(inputs.creditThisMonth || 0) + Number(inputs.collectionMtd || 0),
    ),
  );
  const previousDays = priorKey
    ? receivableDays(priorOutstanding, inputs.priorCredit3m, receivableTrailingDays(priorKey, 3))
    : null;
  const config = KPI_UPLOAD_SUMMARY_COLLECTION_DAYS_VARIANTS[0];
  return {
    key: config.key,
    label: config.label,
    kind: "collectionDays",
    month,
    totalFiltered: {
      actual: currentDays,
      target: 0,
      achievement: null,
      statusLabel: config.statusLabel,
      statusTone: "neutral",
    },
    paceEstimate: {
      estimate: null,
      target: 0,
      achievement: null,
    },
    vsLastMonth: compareAverageCollectionDaysToPriorMonth(currentDays, previousDays),
  };
}

/**
 * MoM for active customers (rolling 4-month distinct buyers).
 * Higher count is better: direction "up" = growing (green).
 */
export function compareActiveCustomersToPriorMonth(currentCount, previousCount) {
  const comparison = compareKpiActualToPriorMonth(currentCount, previousCount);
  if (!comparison) return null;
  return {
    ...comparison,
    polarity: "higher-is-better",
  };
}

/**
 * Build the company Active customers email row from the Active Customers report.
 * Uses the latest complete KSA month vs the month before (same MoM as the report cards).
 */
export function buildActiveCustomersSummaryRow(report = null) {
  const company = report?.company;
  const latestCompleteMonth = String(report?.latestCompleteMonth || "").slice(0, 7);
  if (!company || !/^\d{4}-\d{2}$/.test(latestCompleteMonth)) return null;

  const currentCount = Number(
    company.monthValues?.[latestCompleteMonth] ?? company.latestCompleteCount ?? 0,
  );
  if (!Number.isFinite(currentCount)) return null;

  const priorCompleteMonth = String(report?.priorCompleteMonth || previousMonthKey(latestCompleteMonth) || "").slice(0, 7);
  const priorRaw = priorCompleteMonth
    ? company.monthValues?.[priorCompleteMonth]
    : null;
  const priorCount = priorRaw == null || priorRaw === ""
    ? null
    : Number(priorRaw);

  return {
    key: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY,
    label: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_LABEL,
    kind: "activeCustomers",
    month: latestCompleteMonth,
    totalFiltered: {
      actual: currentCount,
      target: 0,
      achievement: null,
      statusLabel: "Higher is better · 4-month active",
      statusTone: "neutral",
    },
    paceEstimate: {
      estimate: null,
      target: 0,
      achievement: null,
    },
    vsLastMonth: compareActiveCustomersToPriorMonth(
      currentCount,
      Number.isFinite(priorCount) ? priorCount : null,
    ),
  };
}

/**
 * MoM for trailing 120-day Active Customers net sales.
 * Higher sales is better: direction "up" = growing (green).
 */
export function compareActiveCustomersSalesToPriorMonth(currentSales, previousSales) {
  const comparison = compareKpiActualToPriorMonth(currentSales, previousSales);
  if (!comparison) return null;
  return {
    ...comparison,
    polarity: "higher-is-better",
  };
}

/**
 * Build the company Active customers sales email row.
 * Total = trailing 120-day net sales as of today (open month).
 * vs last month = the same 120-day window ending on the last day of the previous complete month.
 */
export function buildActiveCustomersSalesSummaryRow(report = null) {
  const company = report?.company;
  const currentMonth = String(report?.currentMonth || "").slice(0, 7);
  const latestCompleteMonth = String(report?.latestCompleteMonth || "").slice(0, 7);
  if (!company || !/^\d{4}-\d{2}$/.test(latestCompleteMonth)) return null;

  const openMonth = /^\d{4}-\d{2}$/.test(currentMonth) ? currentMonth : latestCompleteMonth;
  const useOpenMonth = openMonth !== latestCompleteMonth;

  const currentSales = Number(
    useOpenMonth
      ? (company.currentSales ?? company.monthSales?.[openMonth] ?? 0)
      : (company.monthSales?.[latestCompleteMonth] ?? company.latestCompleteSales ?? 0),
  );
  if (!Number.isFinite(currentSales)) return null;

  const priorMonth = useOpenMonth
    ? latestCompleteMonth
    : String(report?.priorCompleteMonth || previousMonthKey(latestCompleteMonth) || "").slice(0, 7);
  const priorRaw = priorMonth
    ? (
      useOpenMonth
        ? (company.latestCompleteSales ?? company.monthSales?.[priorMonth])
        : company.monthSales?.[priorMonth]
    )
    : null;
  const priorSales = priorRaw == null || priorRaw === ""
    ? null
    : Number(priorRaw);

  return {
    key: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY,
    label: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_LABEL,
    kind: "activeCustomersSales",
    month: openMonth,
    totalFiltered: {
      actual: currentSales,
      target: 0,
      achievement: null,
      statusLabel: "Higher is better · 120-day sales",
      statusTone: "neutral",
    },
    paceEstimate: {
      estimate: null,
      target: 0,
      achievement: null,
    },
    vsLastMonth: compareActiveCustomersSalesToPriorMonth(
      currentSales,
      Number.isFinite(priorSales) ? priorSales : null,
    ),
  };
}

/**
 * Active customers count + trailing 120-day sales rows for the KPI upload email.
 */
export function buildActiveCustomersSummaryRows(report = null) {
  return [
    buildActiveCustomersSummaryRow(report),
    buildActiveCustomersSalesSummaryRow(report),
  ].filter(Boolean);
}

function dimensionSlug(value) {
  const slug = String(value || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "unknown";
}

function insertAfterModuleFamily(rows, parentKey, children) {
  if (!Array.isArray(children) || !children.length) return rows;
  const index = (rows || []).findIndex((row) => row.key === parentKey);
  if (index < 0) return rows;
  let end = index;
  while (end + 1 < rows.length && !isKpiUploadSummaryModuleParentRow(rows[end + 1])) end += 1;
  const next = rows.slice();
  next.splice(end + 1, 0, ...children);
  return next;
}

function shareOfParentEstimate(actual, parentActual, parentEstimate) {
  if (parentEstimate == null || parentEstimate === "") return null;
  const estimate = Number(parentEstimate);
  if (!Number.isFinite(estimate)) return null;
  const parent = Number(parentActual || 0);
  if (!(Math.abs(parent) > 0)) return Math.round(estimate * 100) / 100;
  return Math.round(estimate * (Number(actual || 0) / parent) * 100) / 100;
}

function branchKeysForDisplay(...bucketLists) {
  const keys = ["riyadh", "dammam", "jeddah"];
  const showOther = bucketLists.some((buckets) => Math.abs(Number(buckets?.other || 0)) > 0.5);
  if (showOther) keys.push("other");
  return keys;
}

function buildBranchMoneyRows({
  parentKey,
  labelPrefix,
  formatKey,
  buckets,
  priorBuckets,
  parentActual,
  priorActual,
  parentEstimate,
  parentTarget,
  expectedBuckets = null,
  expectedTotal = null,
  statusLabel,
}) {
  const scaled = scaleBranchBuckets(buckets, parentActual);
  const priorScaled = priorActual == null || priorActual === ""
    ? null
    : scaleBranchBuckets(priorBuckets, priorActual);
  const useExpected = expectedBuckets && expectedTotal != null;
  const expectedScaled = useExpected ? scaleBranchBuckets(expectedBuckets, expectedTotal) : null;
  const keys = branchKeysForDisplay(scaled, priorScaled, expectedScaled);
  return keys.map((branchKey) => {
    const actual = scaled[branchKey];
    const estimate = useExpected
      ? Math.round((Number(actual || 0) + Number(expectedScaled[branchKey] || 0)) * 100) / 100
      : shareOfParentEstimate(actual, parentActual, parentEstimate);
    const target = Number(parentTarget) > 0 ? Number(parentTarget) : 0;
    return {
      key: `${parentKey}_branch_${branchKey}`,
      label: `${labelPrefix} — ${KPI_UPLOAD_SUMMARY_BRANCH_LABELS[branchKey] || branchKey}`,
      kind: "dimensionSplit",
      dimension: "branch",
      formatKey,
      metric: parentKey === "collection" ? "collection" : "sales",
      totalFiltered: {
        actual,
        target: 0,
        achievement: null,
        statusLabel,
        statusTone: "neutral",
      },
      paceEstimate: {
        estimate,
        target,
        achievement: target > 0 && estimate != null ? achievementPercent(estimate, target) : null,
      },
      vsLastMonth: compareKpiEstimateToPriorMonth(
        estimate,
        priorScaled ? priorScaled[branchKey] : null,
      ),
    };
  });
}

function buildBranchCollectionDayRows(branchBreakdown, { monthKey, priorMonthKey, asOf } = {}) {
  if (!branchBreakdown) return [];
  const days = receivableTrailingDays(monthKey, 3, asOf);
  const priorWindowDays = priorMonthKey ? receivableTrailingDays(priorMonthKey, 3) : 0;
  const priorOutstanding = priorMonthKey
    ? reconstructPriorOutstandingBranchBuckets({
      currentOutstanding: branchBreakdown.outstandingBuckets,
      creditSalesThisMonth: branchBreakdown.creditThisMonth,
      collectionMtd: branchBreakdown.collectionMtd,
    })
    : null;
  const keys = branchKeysForDisplay(
    branchBreakdown.outstandingBuckets,
    branchBreakdown.credit3m,
    priorOutstanding,
  );
  return keys.map((branchKey) => {
    const currentDays = receivableDays(
      branchBreakdown.outstandingBuckets?.[branchKey],
      branchBreakdown.credit3m?.[branchKey],
      days,
    );
    const previousDays = priorOutstanding
      ? receivableDays(priorOutstanding[branchKey], branchBreakdown.priorCredit3m?.[branchKey], priorWindowDays)
      : null;
    return {
      key: `averageCollectionDays3m_branch_${branchKey}`,
      label: `Avg collection days (Rolling 3m) — ${KPI_UPLOAD_SUMMARY_BRANCH_LABELS[branchKey] || branchKey}`,
      kind: "dimensionSplit",
      dimension: "branch",
      formatKey: "averageCollectionDays3m",
      month: monthKey,
      totalFiltered: {
        actual: currentDays,
        target: 0,
        achievement: null,
        statusLabel: "Lower is better · branch DSO",
        statusTone: "neutral",
      },
      paceEstimate: { estimate: null, target: 0, achievement: null },
      vsLastMonth: compareAverageCollectionDaysToPriorMonth(currentDays, previousDays),
    };
  });
}

function buildSalesmanCollectionDayRows(people = [], { monthKey, priorMonthKey, asOf } = {}) {
  const days = receivableTrailingDays(monthKey, 3, asOf);
  const priorWindowDays = priorMonthKey ? receivableTrailingDays(priorMonthKey, 3) : 0;
  return (people || []).map((person) => {
    const currentDays = receivableDays(person.outstanding, person.credit3m, days);
    if (currentDays == null) return null;
    const priorOutstanding = Math.max(
      0,
      Math.round((Number(person.outstanding || 0) - Number(person.creditThisMonth || 0) + Number(person.collectionMtd || 0)) * 100) / 100,
    );
    const previousDays = priorWindowDays
      ? receivableDays(priorOutstanding, person.priorCredit3m, priorWindowDays)
      : null;
    return {
      key: `averageCollectionDays3m_salesman_${dimensionSlug(person.code || person.label)}`,
      label: `Avg collection days (Rolling 3m) — ${person.label}`,
      kind: "dimensionSplit",
      dimension: "salesman",
      formatKey: "averageCollectionDays3m",
      month: monthKey,
      totalFiltered: {
        actual: currentDays,
        target: 0,
        achievement: null,
        statusLabel: "Lower is better · salesman DSO",
        statusTone: "neutral",
      },
      paceEstimate: { estimate: null, target: 0, achievement: null },
      vsLastMonth: compareAverageCollectionDaysToPriorMonth(currentDays, previousDays),
    };
  }).filter(Boolean).sort((left, right) => (
    Number(right.totalFiltered.actual || 0) - Number(left.totalFiltered.actual || 0)
  ));
}

function buildActiveDimensionRows(report, slices, {
  parentKey,
  parentLabel,
  dimension,
  statusLabel,
} = {}) {
  return (slices || []).map((slice) => {
    const built = parentKey === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY
      ? buildActiveCustomersSalesSummaryRow({ ...report, company: slice })
      : buildActiveCustomersSummaryRow({ ...report, company: slice });
    if (!built) return null;
    return {
      ...built,
      key: `${parentKey}_${dimension}_${dimensionSlug(slice.key)}`,
      label: `${parentLabel} — ${slice.label}`,
      kind: "dimensionSplit",
      dimension,
      formatKey: parentKey,
      parentKey,
      totalFiltered: {
        ...built.totalFiltered,
        statusLabel,
      },
    };
  }).filter(Boolean);
}

function appendKpiUploadSummaryDimensionRows(rows, {
  categoryBreakdown = null,
  activeCustomersReport = null,
  reportDate = "",
  todayIso = "",
  priorMonth = "",
} = {}) {
  const monthKey = String(reportDate || "").slice(0, 7);
  const priorMonthKey = String(priorMonth || previousMonthKey(monthKey) || "").slice(0, 7);
  const asOf = String(todayIso || reportDate || "").slice(0, 10);
  const salesRow = (rows || []).find((row) => row.key === "totalSales");
  const collectionRow = (rows || []).find((row) => row.key === "collection");
  const branch = categoryBreakdown?.branchBreakdown || null;
  let next = rows || [];

  if (branch && salesRow) {
    next = insertAfterModuleFamily(next, "totalSales", buildBranchMoneyRows({
      parentKey: "totalSales",
      labelPrefix: "Sales",
      formatKey: "totalSales",
      buckets: branch.salesBuckets,
      priorBuckets: branch.priorSalesBuckets,
      parentActual: salesRow.totalFiltered?.actual || 0,
      priorActual: salesRow.vsLastMonth?.priorActual,
      parentEstimate: salesRow.paceEstimate?.estimate,
      parentTarget: salesRow.totalFiltered?.target || 0,
      statusLabel: "Branch · voucher city",
    }));
  }

  if (branch && collectionRow) {
    const actual = Number(collectionRow.totalFiltered?.actual || 0);
    const estimate = collectionRow.paceEstimate?.estimate;
    const addOn = estimate == null ? null : Math.round((Number(estimate) - actual) * 100) / 100;
    next = insertAfterModuleFamily(next, "collection", buildBranchMoneyRows({
      parentKey: "collection",
      labelPrefix: "Collection",
      formatKey: "collection",
      buckets: branch.collectionBuckets,
      priorBuckets: branch.priorCollectionBuckets,
      parentActual: actual,
      priorActual: collectionRow.vsLastMonth?.priorActual,
      parentEstimate: estimate,
      parentTarget: collectionRow.totalFiltered?.target || 0,
      expectedBuckets: branch.expectedCollectionBuckets,
      expectedTotal: addOn != null && addOn > 0 ? addOn : 0,
      statusLabel: "Branch · customer sales city",
    }));
  }

  const collectionDayChildren = [
    ...buildBranchCollectionDayRows(branch, { monthKey, priorMonthKey, asOf }),
    ...buildSalesmanCollectionDayRows(categoryBreakdown?.salesmanBreakdown?.people, { monthKey, priorMonthKey, asOf }),
  ];
  if (next.some((row) => row.key === "averageCollectionDays3m")) {
    next = insertAfterModuleFamily(next, "averageCollectionDays3m", collectionDayChildren);
  } else if (collectionDayChildren.length) {
    const activeIndex = next.findIndex((row) => row.key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY);
    if (activeIndex >= 0) {
      const placed = next.slice();
      placed.splice(activeIndex, 0, ...collectionDayChildren);
      next = placed;
    } else {
      next = next.concat(collectionDayChildren);
    }
  }

  const dimensions = activeCustomersReport?.dimensions;
  if (dimensions) {
    next = insertAfterModuleFamily(next, KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY, [
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.branches, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_LABEL,
        dimension: "branch",
        statusLabel: "Higher is better · branch",
      }),
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.salesmen, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_LABEL,
        dimension: "salesman",
        statusLabel: "Higher is better · salesman",
      }),
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.categories, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_LABEL,
        dimension: "category",
        statusLabel: "Higher is better · category",
      }),
    ]);
    next = insertAfterModuleFamily(next, KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY, [
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.branches, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_LABEL,
        dimension: "branch",
        statusLabel: "Higher is better · branch",
      }),
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.salesmen, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_LABEL,
        dimension: "salesman",
        statusLabel: "Higher is better · salesman",
      }),
      ...buildActiveDimensionRows(activeCustomersReport, dimensions.categories, {
        parentKey: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY,
        parentLabel: KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_LABEL,
        dimension: "category",
        statusLabel: "Higher is better · category",
      }),
    ]);
  }

  return next;
}

/**
 * Build the three KPI Targets footer summaries, then transpose so those row
 * labels become email columns (one email row per KPI). Optionally append
 * company Avg collection days for rolling 3m DSO with MoM improve/worsen,
 * and company Active customers count + 120-day sales with MoM.
 * Branch rows (Riyadh / Dammam / Jeddah) sit under Total sales, Collection,
 * Avg collection days, and Active customers. Active customers and Avg
 * collection days also list salesman and category.
 */
export function buildKpiUploadSummaryTable({
  rows = [],
  columns = KPI_UPLOAD_SUMMARY_KPI_KEYS,
  reportDate,
  todayIso,
  salesAsOfDate,
  receiptAsOfDate,
  priorMonth = "",
  priorMonthActualsByCode = {},
  receivableDaysReport = null,
  activeCustomersReport = null,
  categoryBreakdown = null,
} = {}) {
  const people = (rows || []).filter((row) => !row?.isTeam).map(withFlatKpiTargets);
  const totals = sumFilteredKpiColumns(people, columns);
  const estimates = sumFilteredKpiPaceEstimates(people, columns, {
    reportDate,
    todayIso,
    salesAsOfDate,
    receiptAsOfDate,
  });
  const vsPrior = sumFilteredKpiEstimateVsPriorMonth(
    people,
    columns,
    estimates,
    priorMonthActualsByCode,
  );

  const tableRows = (columns || []).map((key) => {
    const total = totals[key] || { actual: 0, target: 0, achievement: null };
    const estimate = estimates[key] || { estimate: null, target: 0, achievement: null };
    const liveKpi = buildFilteredPerformanceKpi(key, {
      actual: total.actual,
      target: total.target,
      estimate: estimate.estimate,
      reportDate,
      todayIso,
      salesAsOfDate,
      receiptAsOfDate,
    });
    const comparison = vsPrior[key] || compareKpiEstimateToPriorMonth(null, 0);
    return {
      key,
      label: PERFORMANCE_KPI_LABELS[key] || key,
      totalFiltered: {
        actual: total.actual,
        target: total.target,
        achievement: total.achievement,
        statusLabel: liveKpi.status?.label || "No target",
        statusTone: liveKpi.status?.tone || "neutral",
      },
      paceEstimate: {
        estimate: estimate.estimate,
        target: estimate.target,
        achievement: estimate.achievement,
      },
      vsLastMonth: comparison,
    };
  });

  // Collection / Total cash month-end estimates use Expected Collection (BM+Rest),
  // not workday pace — same Total Expected SAR as /management/expected-collection.
  if (categoryBreakdown?.expectedCollectionBuckets) {
    const collectionRow = tableRows.find((row) => row.key === "collection");
    const cashRow = tableRows.find((row) => row.key === "totalCashCollected");
    if (collectionRow) {
      const collectionActual = Number(collectionRow.totalFiltered?.actual || 0);
      const collectionTarget = Number(collectionRow.totalFiltered?.target || 0);
      const { estimate: collectionEstimate } = resolveExpectedCollectionMonthEndEstimate({
        collectionActual,
        expectedCollectionBuckets: categoryBreakdown.expectedCollectionBuckets,
      });
      const liveCollection = buildFilteredPerformanceKpi("collection", {
        actual: collectionActual,
        target: collectionTarget,
        estimate: collectionEstimate,
        reportDate,
        todayIso,
        salesAsOfDate,
        receiptAsOfDate,
      });
      collectionRow.paceEstimate = {
        estimate: collectionEstimate,
        target: collectionTarget,
        achievement: collectionTarget > 0
          ? achievementPercent(collectionEstimate, collectionTarget)
          : null,
      };
      collectionRow.totalFiltered = {
        ...collectionRow.totalFiltered,
        statusLabel: "MTD + Expected Collection (BM + Rest)",
        statusTone: liveCollection.status?.tone || collectionRow.totalFiltered.statusTone,
      };
      collectionRow.vsLastMonth = compareKpiEstimateToPriorMonth(
        collectionEstimate,
        collectionRow.vsLastMonth?.priorActual,
      );

      if (cashRow) {
        const cashActual = Number(cashRow.totalFiltered?.actual || 0);
        const cashTarget = Number(cashRow.totalFiltered?.target || 0);
        const cashPace = estimates.cashCollection?.estimate;
        const totalCashEstimate = cashPace != null || collectionEstimate != null
          ? Math.round(((Number(collectionEstimate) || 0) + (Number(cashPace) || 0)) * 100) / 100
          : null;
        if (totalCashEstimate != null) {
          const liveCash = buildFilteredPerformanceKpi("totalCashCollected", {
            actual: cashActual,
            target: cashTarget,
            estimate: totalCashEstimate,
            reportDate,
            todayIso,
            salesAsOfDate,
            receiptAsOfDate,
          });
          cashRow.paceEstimate = {
            estimate: totalCashEstimate,
            target: cashTarget,
            achievement: cashTarget > 0
              ? achievementPercent(totalCashEstimate, cashTarget)
              : null,
          };
          cashRow.totalFiltered = {
            ...cashRow.totalFiltered,
            statusTone: liveCash.status?.tone || cashRow.totalFiltered.statusTone,
          };
          cashRow.vsLastMonth = compareKpiEstimateToPriorMonth(
            totalCashEstimate,
            cashRow.vsLastMonth?.priorActual,
          );
        }
      }
    }
  }

  const categoryPack = categoryBreakdown
    ? (() => {
      const totalSalesRow = tableRows.find((row) => row.key === "totalSales");
      const collectionRow = tableRows.find((row) => row.key === "collection");
      return buildKpiUploadSummaryCategoryRows({
        salesBuckets: categoryBreakdown.salesBuckets,
        priorSalesBuckets: categoryBreakdown.priorSalesBuckets,
        collectionBuckets: categoryBreakdown.collectionBuckets,
        priorCollectionBuckets: categoryBreakdown.priorCollectionBuckets,
        expectedCollectionBuckets: categoryBreakdown.expectedCollectionBuckets,
        totalSalesActual: totalSalesRow?.totalFiltered?.actual || 0,
        priorTotalSalesActual: totalSalesRow?.vsLastMonth?.priorActual,
        totalSalesEstimate: totalSalesRow?.paceEstimate?.estimate,
        totalSalesTarget: totalSalesRow?.totalFiltered?.target || 0,
        collectionActual: collectionRow?.totalFiltered?.actual || 0,
        priorCollectionActual: collectionRow?.vsLastMonth?.priorActual,
        collectionEstimate: collectionRow?.paceEstimate?.estimate,
        collectionTarget: collectionRow?.totalFiltered?.target || 0,
      });
    })()
    : null;

  if (categoryPack) {
    const withCategories = insertKpiUploadSummaryCategoryRows(tableRows, categoryPack);
    tableRows.length = 0;
    tableRows.push(...withCategories);
  }

  const collectionDaysMonthKey = String(reportDate || "").slice(0, 7);
  const collectionDaysPriorMonth = String(priorMonth || previousMonthKey(collectionDaysMonthKey) || "").slice(0, 7);
  const collectionDaysAsOf = String(todayIso || salesAsOfDate || reportDate || "").slice(0, 10);
  const liveCompanyDays = buildAverageCollectionDaysSummaryRowFromInputs(
    categoryBreakdown?.companyCollectionDays,
    {
      monthKey: collectionDaysMonthKey,
      priorMonthKey: collectionDaysPriorMonth,
      asOf: collectionDaysAsOf,
    },
  );
  tableRows.push(...(liveCompanyDays
    ? [liveCompanyDays]
    : buildAverageCollectionDaysSummaryRows(receivableDaysReport)));

  if (categoryBreakdown?.outstandingBuckets) {
    const monthKey = collectionDaysMonthKey;
    const priorMonthKeyValue = collectionDaysPriorMonth;
    const asOf = collectionDaysAsOf;
    const facts = Array.isArray(categoryBreakdown.cubeFacts) ? categoryBreakdown.cubeFacts : [];
    const salesmanCodes = categoryBreakdown.salesmanCodes || null;
    const excludedCustomerCodes = categoryBreakdown.excludedCustomerCodes || null;
    const days3m = receivableTrailingDays(monthKey, 3, asOf);
    const credit3m = sumCreditSalesCategoryBucketsFromFacts(facts, {
      months: trailingMonthsEndingAt(monthKey, 3),
      salesmanCodes,
      excludedCustomerCodes,
    });
    const creditThisMonth = sumCreditSalesCategoryBucketsFromFacts(facts, {
      months: [monthKey],
      salesmanCodes,
      excludedCustomerCodes,
    });
    const collectionMtd = withKpiUploadSummaryNonBuilding(
      categoryBreakdown.collectionDaysCollectionMtd || categoryBreakdown.collectionBuckets || {},
    );
    const priorOutstanding = reconstructPriorOutstandingCategoryBuckets({
      currentOutstanding: categoryBreakdown.outstandingBuckets,
      creditSalesThisMonth: creditThisMonth,
      collectionMtd,
    });
    // Prior DSO uses reconstructed prior-month-end AR and full prior-month calendar windows.
    const priorCredit3m = priorMonthKeyValue
      ? sumCreditSalesCategoryBucketsFromFacts(facts, {
        months: trailingMonthsEndingAt(priorMonthKeyValue, 3),
        salesmanCodes,
        excludedCustomerCodes,
      })
      : null;
    const prior3mDays = priorMonthKeyValue ? receivableTrailingDays(priorMonthKeyValue, 3) : 0;
    const priorDaysByCategory3m = priorCredit3m
      ? buildCategoryReceivableDays({
        outstandingBuckets: priorOutstanding,
        creditSalesBuckets: priorCredit3m,
        days: prior3mDays,
      })
      : null;
    const collectionDaysByParent = {
      averageCollectionDays3m: buildCategoryCollectionDaysRows({
        parentKey: "averageCollectionDays3m",
        parentLabel: "Avg collection days (Rolling 3m)",
        daysByCategory: buildCategoryReceivableDays({
          outstandingBuckets: categoryBreakdown.outstandingBuckets,
          creditSalesBuckets: credit3m,
          days: days3m,
        }),
        priorDaysByCategory: priorDaysByCategory3m,
        compareFn: compareAverageCollectionDaysToPriorMonth,
        month: monthKey,
        statusLabel: "Lower is better · Rolling 3m category DSO",
      }),
    };
    const withDaysCategories = insertKpiUploadSummaryCategoryRows(tableRows, { collectionDaysByParent });
    tableRows.length = 0;
    tableRows.push(...withDaysCategories);
  }

  tableRows.push(...buildActiveCustomersSummaryRows(activeCustomersReport));

  const withDimensions = appendKpiUploadSummaryDimensionRows(tableRows, {
    categoryBreakdown,
    activeCustomersReport,
    reportDate,
    todayIso: todayIso || salesAsOfDate || reportDate,
    priorMonth,
  });

  return {
    salesmanCount: people.length,
    priorMonth: String(priorMonth || "").slice(0, 7),
    reportDate: String(reportDate || "").slice(0, 10),
    salesAsOfDate: String(salesAsOfDate || "").slice(0, 10),
    receiptAsOfDate: String(receiptAsOfDate || "").slice(0, 10),
    columns: KPI_UPLOAD_SUMMARY_ROW_KEYS.map((key) => ({
      key,
      label: KPI_UPLOAD_SUMMARY_ROW_LABELS[key],
    })),
    rows: withDimensions,
  };
}

export function kpiUploadSummarySignature(summary) {
  const parts = (summary?.rows || []).map((row) => {
    const total = row.totalFiltered || {};
    const pace = row.paceEstimate || {};
    const vs = row.vsLastMonth || {};
    return [
      row.key,
      Number(total.actual || 0).toFixed(2),
      Number(total.target || 0).toFixed(2),
      pace.estimate == null ? "" : Number(pace.estimate).toFixed(2),
      vs.delta == null ? "" : Number(vs.delta).toFixed(2),
    ].join(":");
  });
  return [
    String(summary?.reportDate || ""),
    String(summary?.salesmanCount || 0),
    ...parts,
  ].join("|");
}

function toneColor(tone) {
  if (tone === "green") return "#15803d";
  if (tone === "red") return "#b91c1c";
  if (tone === "orange") return "#c2410c";
  return "#475569";
}

function toneBackground(tone) {
  if (tone === "green") return "#dcfce7";
  if (tone === "red") return "#fee2e2";
  if (tone === "orange") return "#ffedd5";
  return "#e2e8f0";
}

function isCollectionDaysRow(row) {
  return COLLECTION_DAYS_KEYS.has(row?.key) || row?.kind === "collectionDays";
}

function isActiveCustomersRow(row) {
  return row?.key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY || row?.kind === "activeCustomers";
}

function isActiveCustomersSalesRow(row) {
  return row?.key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY || row?.kind === "activeCustomersSales";
}

function isActiveCustomersFamilyRow(row) {
  return isActiveCustomersRow(row) || isActiveCustomersSalesRow(row);
}

function isCategorySplitRow(row) {
  return row?.kind === "categorySplit"
    || row?.kind === "categoryCollectionDays"
    || row?.kind === "dimensionSplit"
    || String(row?.key || "").includes("_buildingMaterial")
    || String(row?.key || "").includes("_nonBuilding")
    || String(row?.key || "").includes("_electronics")
    || /_(rest)$/.test(String(row?.key || ""));
}

/** Top-level KPI module row (not a category child under Total sales / Collection / DSO). */
export function isKpiUploadSummaryModuleParentRow(row) {
  return Boolean(row) && !isCategorySplitRow(row);
}

/**
 * Insert a blank break after each module: a parent row plus its category children.
 * No break after the final module.
 */
export function shouldInsertKpiUploadSummaryModuleBreak(rows = [], index = 0) {
  const list = Array.isArray(rows) ? rows : [];
  if (index < 0 || index >= list.length - 1) return false;
  const next = list[index + 1];
  return isKpiUploadSummaryModuleParentRow(next);
}

const KPI_UPLOAD_SUMMARY_MODULE_BREAK_HTML = `<tr aria-hidden="true">
      <td colspan="4" style="padding:10px 0;border:none;height:12px;line-height:12px;font-size:0;background:transparent;">&nbsp;</td>
    </tr>`;

function isCategoryCollectionDaysRow(row) {
  return row?.kind === "categoryCollectionDays"
    || String(row?.key || "").startsWith("averageCollectionDays");
}

function summaryFormatKey(row) {
  return row?.formatKey || row?.key;
}

function isInfoOnlySummaryRow(row) {
  if (row?.kind === "dimensionSplit") {
    const key = row.formatKey || row.key;
    return COLLECTION_DAYS_KEYS.has(key)
      || key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY
      || key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY;
  }
  return isCollectionDaysRow(row)
    || isCategoryCollectionDaysRow(row)
    || isActiveCustomersFamilyRow(row);
}

function formatCollectionDaysValue(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  const text = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return `${text} days`;
}

function formatActiveCustomersValue(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  const count = Math.round(Number(value));
  const text = count.toLocaleString("en-SA");
  return `${text} customer${count === 1 ? "" : "s"}`;
}

function formatActiveCustomersSalesValue(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  return formatPerformanceKpiValue("totalSales", value);
}

function formatSignedMoney(key, value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  if (COLLECTION_DAYS_KEYS.has(key)) {
    const abs = formatCollectionDaysValue(Math.abs(number));
    if (number > 0) return `+${abs}`;
    if (number < 0) return `−${abs}`;
    return abs;
  }
  if (key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY) {
    const abs = formatActiveCustomersValue(Math.abs(number));
    if (number > 0) return `+${abs}`;
    if (number < 0) return `−${abs}`;
    return abs;
  }
  if (key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY) {
    const abs = formatActiveCustomersSalesValue(Math.abs(number));
    if (number > 0) return `+${abs}`;
    if (number < 0) return `−${abs}`;
    return abs;
  }
  const moneyKey = key === "collection" ? "collection" : "totalSales";
  const abs = formatPerformanceKpiValue(
    ["collection", "totalSales", "totalCashCollected", "officeSupplies", "localItemSales", "otherSales"].includes(key)
      ? key
      : moneyKey,
    Math.abs(number),
  );
  if (number > 0) return `+${abs}`;
  if (number < 0) return `−${abs}`;
  return abs;
}

function formatKpiCellValue(key, value) {
  if (COLLECTION_DAYS_KEYS.has(key)) return formatCollectionDaysValue(value);
  if (key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_KEY) return formatActiveCustomersValue(value);
  if (key === KPI_UPLOAD_SUMMARY_ACTIVE_CUSTOMERS_SALES_KEY) return formatActiveCustomersSalesValue(value);
  if (["collection", "totalSales", "totalCashCollected", "officeSupplies", "localItemSales", "otherSales"].includes(key)) {
    return formatPerformanceKpiValue(key, value);
  }
  return formatPerformanceKpiValue("totalSales", value);
}

function formatSignedPercent(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  const abs = `${Math.abs(number).toFixed(0)}%`;
  if (number > 0) return `+${abs}`;
  if (number < 0) return `−${abs}`;
  return abs;
}

function vsLastMonthDirectionLabel(cell) {
  if (!cell) return "same as last month";
  if (cell.polarity === "lower-is-better") {
    if (cell.direction === "up") return "improving vs last month";
    if (cell.direction === "down") return "getting worse vs last month";
    return "same as last month";
  }
  if (cell.polarity === "higher-is-better") {
    if (cell.direction === "up") return "growing vs last month";
    if (cell.direction === "down") return "shrinking vs last month";
    return "same as last month";
  }
  if (cell.direction === "up") return "higher than last month";
  if (cell.direction === "down") return "lower than last month";
  return "same as last month";
}

function infoOnlyAsOfLabel(row) {
  if (isCollectionDaysRow(row)) {
    return row.month ? `As of ${row.month}` : "Company YTD DSO";
  }
  if (isActiveCustomersRow(row)) {
    return row.month ? `As of ${row.month}` : "Rolling 4-month active";
  }
  if (isActiveCustomersSalesRow(row)) {
    return row.month ? `As of ${row.month}` : "Trailing 120-day sales";
  }
  if (row?.kind === "dimensionSplit") {
    return row.totalFiltered?.statusLabel || "Split";
  }
  if (isCategoryCollectionDaysRow(row)) {
    return "Lower is better · category DSO";
  }
  if (isCategorySplitRow(row)) {
    return row.metric === "collection"
      ? "MTD + open expected this month"
      : "Share of sales by item category";
  }
  return "Information only";
}

function totalFilteredHtml(row) {
  const cell = row.totalFiltered || {};
  const formatKey = summaryFormatKey(row);
  const actual = formatKpiCellValue(formatKey, cell.actual);
  const hasTarget = Number(cell.target) > 0;
  const target = hasTarget
    ? formatKpiCellValue(formatKey, cell.target)
    : "—";
  const achievement = formatAchievementPercent(cell.achievement);
  const status = String(cell.statusLabel || "No target");
  const infoLine = escapeHtml(infoOnlyAsOfLabel(row));
  return `
    <div style="font-weight:700;font-size:15px;color:#0f4c5c;">${escapeHtml(actual)}</div>
    ${hasTarget ? `<div style="color:#64748b;font-size:12px;margin-top:2px;">Target ${escapeHtml(target)}</div>
    <div style="margin-top:4px;">${escapeHtml(achievement)} of target</div>` : `<div style="color:#64748b;font-size:12px;margin-top:2px;">${infoLine}</div>`}
    <div style="margin-top:6px;display:inline-block;padding:2px 8px;border-radius:999px;background:${toneBackground(cell.statusTone)};color:${toneColor(cell.statusTone)};font-size:11px;font-weight:600;">
      ${escapeHtml(status)}
    </div>
  `;
}

function paceEstimateHtml(row) {
  const cell = row.paceEstimate || {};
  if (isInfoOnlySummaryRow(row)) {
    return `
      <div style="color:#94a3b8;">—</div>
      <div style="margin-top:6px;display:inline-block;padding:2px 8px;border-radius:999px;background:#e2e8f0;color:#475569;font-size:11px;font-weight:600;">
        No pace estimate
      </div>
    `;
  }
  if (cell.estimate == null) {
    return `<div style="color:#94a3b8;">—</div>`;
  }
  const formatKey = summaryFormatKey(row);
  const estimate = formatKpiCellValue(formatKey, cell.estimate);
  const hasTarget = Number(cell.target) > 0 && !isCategorySplitRow(row);
  const achievement = formatAchievementPercent(cell.achievement);
  return `
    <div style="font-weight:700;font-size:15px;color:#0f4c5c;">${escapeHtml(estimate)}</div>
    ${hasTarget ? `<div style="margin-top:4px;">${escapeHtml(achievement)} of target</div>` : ""}
    <div style="margin-top:6px;display:inline-block;padding:2px 8px;border-radius:999px;background:#ffedd5;color:#c2410c;font-size:11px;font-weight:600;">
      Estimated month-end sales
    </div>
  `;
}

function vsLastMonthHtml(row, priorMonth) {
  const cell = row.vsLastMonth;
  if (!cell) {
    return `<div style="color:#94a3b8;">—</div>`;
  }
  const color = cell.direction === "up"
    ? "#15803d"
    : (cell.direction === "down" ? "#b91c1c" : "#475569");
  const directionLabel = vsLastMonthDirectionLabel(cell);
  const comparisonMonth = isInfoOnlySummaryRow(row) && row.month
    ? previousMonthKey(row.month)
    : priorMonth;
  const priorLabel = comparisonMonth ? ` (${escapeHtml(comparisonMonth)})` : "";
  const formatKey = summaryFormatKey(row);
  const priorValue = cell.priorActual == null
    ? "—"
    : formatKpiCellValue(formatKey, cell.priorActual);
  return `
    <div style="font-weight:700;font-size:15px;color:${color};">${escapeHtml(formatSignedMoney(formatKey, cell.delta))}</div>
    <div style="color:#64748b;font-size:12px;margin-top:2px;">
      last month${priorLabel}: ${escapeHtml(priorValue)}
    </div>
    <div style="margin-top:4px;font-weight:700;color:${color};">${escapeHtml(formatSignedPercent(cell.percent))}</div>
    <div style="color:#64748b;font-size:12px;">${escapeHtml(directionLabel)}</div>
  `;
}

function totalFilteredText(row) {
  const cell = row.totalFiltered || {};
  const formatKey = summaryFormatKey(row);
  const hasTarget = Number(cell.target) > 0;
  return [
    formatKpiCellValue(formatKey, cell.actual),
    hasTarget
      ? `target ${formatKpiCellValue(formatKey, cell.target)}`
      : infoOnlyAsOfLabel(row).toLowerCase(),
    hasTarget ? `${formatAchievementPercent(cell.achievement)} of target` : null,
    cell.statusLabel || "No target",
  ].filter(Boolean).join("; ");
}

function paceEstimateText(row) {
  if (isInfoOnlySummaryRow(row)) return "—; No pace estimate";
  const cell = row.paceEstimate || {};
  if (cell.estimate == null) return "—";
  const formatKey = summaryFormatKey(row);
  const hasTarget = Number(cell.target) > 0 && !isCategorySplitRow(row);
  return [
    formatKpiCellValue(formatKey, cell.estimate),
    hasTarget ? `${formatAchievementPercent(cell.achievement)} of target` : null,
    "Estimated month-end sales",
  ].filter(Boolean).join("; ");
}

function vsLastMonthText(row, priorMonth) {
  const cell = row.vsLastMonth;
  if (!cell) return "—";
  const directionLabel = vsLastMonthDirectionLabel(cell);
  const comparisonMonth = isInfoOnlySummaryRow(row) && row.month
    ? previousMonthKey(row.month)
    : priorMonth;
  const formatKey = summaryFormatKey(row);
  const priorValue = cell.priorActual == null
    ? "—"
    : formatKpiCellValue(formatKey, cell.priorActual);
  return [
    formatSignedMoney(formatKey, cell.delta),
    `last month${comparisonMonth ? ` (${comparisonMonth})` : ""}: ${priorValue}`,
    formatSignedPercent(cell.percent),
    directionLabel,
  ].join("; ");
}

export function buildKpiUploadSummaryEmail({
  summary,
  trigger = "",
  triggers = [],
  env = process.env,
} = {}) {
  const month = String(summary?.reportDate || "").slice(0, 7);
  const reportUrl = buildKpiUploadSummaryReportUrl(env);
  const activeCustomersUrl = buildKpiUploadSummaryActiveCustomersReportUrl(env);
  const triggerList = [...new Set([
    ...(Array.isArray(triggers) ? triggers : []),
    String(trigger || "").trim(),
  ].filter(Boolean))];
  const subject = `KPI Targets summary — ${month || "current month"} — after upload`;

  const headerCells = [
    `<th style="padding:10px 8px;border:1px solid #0a3a45;text-align:left;">KPI</th>`,
    ...KPI_UPLOAD_SUMMARY_ROW_KEYS.map((key) => (
      `<th style="padding:10px 8px;border:1px solid #0a3a45;text-align:left;">${escapeHtml(KPI_UPLOAD_SUMMARY_ROW_LABELS[key])}</th>`
    )),
  ].join("");

  const summaryRows = summary?.rows || [];
  const bodyRows = summaryRows.map((row, index) => {
    const bg = index % 2 === 0 ? "#ffffff" : "#f0f7f8";
    const labelStyle = isCategorySplitRow(row)
      ? "padding:10px 8px 10px 20px;border:1px solid #d7e3ea;vertical-align:top;font-weight:600;color:#345c6e;"
      : "padding:10px 8px;border:1px solid #d7e3ea;vertical-align:top;font-weight:700;color:#0f4c5c;";
    const dataRow = `<tr style="background:${bg};">
      <td style="${labelStyle}">${escapeHtml(row.label)}</td>
      <td style="padding:10px 8px;border:1px solid #d7e3ea;vertical-align:top;">${totalFilteredHtml(row)}</td>
      <td style="padding:10px 8px;border:1px solid #d7e3ea;vertical-align:top;">${paceEstimateHtml(row)}</td>
      <td style="padding:10px 8px;border:1px solid #d7e3ea;vertical-align:top;">${vsLastMonthHtml(row, summary?.priorMonth)}</td>
    </tr>`;
    return shouldInsertKpiUploadSummaryModuleBreak(summaryRows, index)
      ? `${dataRow}${KPI_UPLOAD_SUMMARY_MODULE_BREAK_HTML}`
      : dataRow;
  }).join("");

  const metaBits = [
    summary?.salesmanCount != null ? `${summary.salesmanCount} salesman` : "",
    summary?.salesAsOfDate ? `Last sales date ${summary.salesAsOfDate}` : "",
    summary?.receiptAsOfDate ? `Last receipt date ${summary.receiptAsOfDate}` : "",
    triggerList.length ? `Uploads: ${triggerList.join(", ")}` : "",
  ].filter(Boolean);

  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#12263f;line-height:1.4;background:#f8fafc;padding:16px;">
  <div style="max-width:960px;margin:0 auto;background:#ffffff;border:1px solid #d7e3ea;border-radius:12px;padding:18px;">
    <h1 style="margin:0 0 8px;font-size:20px;color:#0f4c5c;">KPI Targets summary</h1>
    <p style="margin:0 0 12px;color:#475569;font-size:13px;">${escapeHtml(metaBits.join(" · "))}</p>
    <p style="margin:0 0 14px;font-size:13px;">Footer rows from KPI Targets with Building material / Non-building / Electronics / Rest under Total sales, Collection, and Avg collection days (Rolling 3m), plus Riyadh / Dammam / Jeddah under Total sales, Collection, Avg collection days, Active customers, and Active customers sales. Active customers and Avg collection days also list each salesman and the same item categories. Collection month-end = MTD collected + still-open invoices whose historical pay day falls on/before month-end (overdue open still counts). Avg collection days (company, category, branch, and salesman) leave out customers currently on the legal queue, including their outstanding, credit sales, and receipts. Category and branch DSO = (outstanding ÷ credit sales) × rolling 3m window days. A customer in two branches or categories is counted in each, so those rows are not a split of the company total. Lower collection days is better; higher active customers and 120-day sales are better.</p>
    <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;font-size:13px;">
      <thead><tr style="background:#0f4c5c;color:#ffffff;">${headerCells}</tr></thead>
      <tbody>${bodyRows || `<tr><td colspan="4" style="padding:12px;border:1px solid #d7e3ea;">No KPI rows.</td></tr>`}</tbody>
    </table>
    <p style="margin:16px 0 0;font-size:12px;">
      <a href="${escapeHtml(reportUrl)}" style="color:#0f4c5c;">Open KPI Targets</a>
      ·
      <a href="${escapeHtml(activeCustomersUrl)}" style="color:#0f4c5c;">Open Active Customers</a>
    </p>
  </div>
</body></html>`;

  const textRows = summaryRows.flatMap((row, index) => {
    const block = [
      row.label,
      `  Total (filtered): ${totalFilteredText(row)}`,
      `  Estimated month-end sales: ${paceEstimateText(row)}`,
      `  vs last month: ${vsLastMonthText(row, summary?.priorMonth)}`,
    ].join("\n");
    return shouldInsertKpiUploadSummaryModuleBreak(summaryRows, index)
      ? [block, ""]
      : [block];
  });

  return {
    subject,
    html,
    text: [
      `KPI Targets summary — ${month || "current month"}`,
      metaBits.join(" | "),
      "",
      ...textRows,
      "",
      reportUrl,
      activeCustomersUrl,
    ].join("\n"),
  };
}
