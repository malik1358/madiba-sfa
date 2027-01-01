import { getKsaDateString } from "./workdayActivity.js";
import { currentMonthDateRange } from "./salesInvoices.js";
import { summarizeItemsSoldAtLoss } from "./itemsSoldAtLoss.js";

export const PREPARED_MANAGEMENT_REPORT_VERSION = 1;
export const PREPARED_REPORT_DIRTY_KEY = "prepared_reports_dirty_v1";
export const PREPARED_REPORT_MAX_CHARS = 8000000;

export const PREPARED_REPORT_IDS = [
  "expectedCollection",
  "expectedStockedSales",
  "activeCustomers",
  "returnsAboveSales",
  "interCityStockTransfer",
  "localRepeatOrder",
  "annualRebate",
  "ledgerInvoices",
  "itemsSoldAtLoss",
];

export const PREPARED_REPORT_TRIGGERS = {
  sales: [
    "expectedCollection",
    "expectedStockedSales",
    "activeCustomers",
    "returnsAboveSales",
    "interCityStockTransfer",
    "localRepeatOrder",
    "annualRebate",
    "ledgerInvoices",
    "itemsSoldAtLoss",
  ],
  outstanding: ["expectedCollection", "annualRebate"],
  receipts: ["expectedCollection"],
  eod: ["interCityStockTransfer", "localRepeatOrder"],
  discontinued: ["expectedStockedSales", "localRepeatOrder"],
  legal: ["expectedCollection"],
};

const DATE_SENSITIVE_REPORTS = new Set([
  "expectedCollection",
  "expectedStockedSales",
  "activeCustomers",
  "interCityStockTransfer",
  "localRepeatOrder",
  "ledgerInvoices",
]);

export function preparedReportSettingKey(reportId) {
  return `prepared_report_v1:${String(reportId || "").trim()}`;
}

export function reportsForPreparedTrigger(trigger) {
  const key = String(trigger || "").trim();
  if (!key || key === "all" || key === "cron" || key === "daily") {
    return [...PREPARED_REPORT_IDS];
  }
  return [...(PREPARED_REPORT_TRIGGERS[key] || [])];
}

export function isDateSensitivePreparedReport(reportId) {
  return DATE_SENSITIVE_REPORTS.has(String(reportId || "").trim());
}

export function preparedReportAsOfDate(now = new Date()) {
  return getKsaDateString(now);
}

export function serializePreparedManagementReport({
  reportId,
  payload,
  asOfDate = "",
  preparedAt = "",
  trigger = "",
} = {}) {
  return {
    version: PREPARED_MANAGEMENT_REPORT_VERSION,
    reportId: String(reportId || "").trim(),
    asOfDate: String(asOfDate || preparedReportAsOfDate()).slice(0, 10),
    preparedAt: preparedAt || new Date().toISOString(),
    trigger: String(trigger || "").trim(),
    payload: payload && typeof payload === "object" ? payload : null,
  };
}

export function deserializePreparedManagementReport(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Number(raw.version) !== PREPARED_MANAGEMENT_REPORT_VERSION) return null;
  if (!raw.payload || typeof raw.payload !== "object") return null;
  const reportId = String(raw.reportId || "").trim();
  if (!PREPARED_REPORT_IDS.includes(reportId)) return null;
  return {
    version: PREPARED_MANAGEMENT_REPORT_VERSION,
    reportId,
    asOfDate: String(raw.asOfDate || "").slice(0, 10),
    preparedAt: String(raw.preparedAt || ""),
    trigger: String(raw.trigger || ""),
    payload: raw.payload,
  };
}

export function preparedReportNeedsRebuild(stored, {
  reportId,
  today = preparedReportAsOfDate(),
  dirtyIds = [],
} = {}) {
  if (!stored?.payload) return true;
  if (Array.isArray(dirtyIds) && dirtyIds.includes(reportId)) return true;
  if (isDateSensitivePreparedReport(reportId) && stored.asOfDate && stored.asOfDate !== today) {
    return true;
  }
  return false;
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function filterAnnualRebatePreparedReport(report, { onlyWithRebate = false } = {}) {
  if (!report || !onlyWithRebate) return report;
  const rows = (Array.isArray(report.rows) ? report.rows : []).filter((row) => Number(row?.rebateTotal) > 0);
  const totals = rows.reduce((acc, row) => {
    acc.customers += 1;
    acc.outstanding = roundMoney(acc.outstanding + Number(row.outstanding || 0));
    acc.creditSalesTotal = roundMoney(acc.creditSalesTotal + Number(row.creditSalesTotal || 0));
    acc.rebateTotal = roundMoney(acc.rebateTotal + Number(row.rebateTotal || 0));
    acc.customersWithRebate += Number(row.rebateTotal) > 0 ? 1 : 0;
    return acc;
  }, {
    customers: 0,
    customersWithRebate: 0,
    outstanding: 0,
    creditSalesTotal: 0,
    rebateTotal: 0,
  });
  return { ...report, rows, totals };
}

export function filterLocalRepeatPreparedReport(report, { includeOk = false } = {}) {
  if (!report || includeOk) return report;
  const sourceRows = Array.isArray(report.rows) ? report.rows : [];
  const rows = sourceRows.filter((row) => row?.needsReorder);
  const cities = Array.isArray(report.cities) ? report.cities : [];
  const byCity = {};
  cities.forEach((cityKey) => {
    const cityRows = rows.filter((row) => row.city === cityKey);
    const previous = report.byCity?.[cityKey] || {};
    byCity[cityKey] = {
      ...previous,
      city: cityKey,
      rows: cityRows,
      summary: {
        itemCount: cityRows.length,
        reorderCount: cityRows.length,
        suggestedQtyTotal: cityRows.reduce((sum, row) => sum + Number(row.suggestedQty || 0), 0),
        okCount: 0,
      },
    };
  });
  const suggestedQtyTotal = rows.reduce((sum, row) => sum + Number(row.suggestedQty || 0), 0);
  return {
    ...report,
    byCity,
    rows,
    summary: {
      itemCount: rows.length,
      reorderCount: rows.length,
      suggestedQtyTotal,
      okCount: 0,
      byCity: Object.fromEntries(cities.map((cityKey) => [cityKey, byCity[cityKey].summary])),
    },
  };
}

export function filterItemsSoldAtLossPreparedReport(report, { dateFrom = "", dateTo = "" } = {}) {
  if (!report) return report;
  const from = String(dateFrom || "").slice(0, 10);
  const to = String(dateTo || "").slice(0, 10);
  if (!from && !to) {
    return {
      ...report,
      dateFrom: "",
      dateTo: "",
    };
  }
  const rows = (Array.isArray(report.rows) ? report.rows : []).filter((row) => {
    const date = String(row?.transactionDate || "").slice(0, 10);
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  });
  return {
    ...report,
    dateFrom: from,
    dateTo: to,
    rows,
    totals: summarizeItemsSoldAtLoss(rows),
  };
}

export function ledgerInvoicesPreparedRange(today = preparedReportAsOfDate()) {
  return currentMonthDateRange(today);
}

export function preparedPayloadMatchesRequest(reportId, payload, request = {}) {
  if (!payload) return false;
  if (reportId === "expectedCollection") {
    const month = String(request.month || "").trim();
    if (!month) return true;
    const storedMonth = String(payload.monthEnd || payload.asOf || "").slice(0, 7);
    return month.slice(0, 7) === storedMonth;
  }
  if (reportId === "annualRebate") {
    if (String(request.customerCode || "").trim()) return false;
    const year = Number(request.year || 2026);
    return Number(payload.simulationYear || payload.year || 0) === year;
  }
  if (reportId === "ledgerInvoices") {
    const today = String(request.todayIso || preparedReportAsOfDate()).slice(0, 10);
    const defaults = ledgerInvoicesPreparedRange(today);
    const from = String(request.from || defaults.from).slice(0, 10);
    const to = String(request.to || defaults.to).slice(0, 10);
    return String(payload.from || payload.dateFrom || "") === from
      && String(payload.to || payload.dateTo || "") === to;
  }
  return true;
}
