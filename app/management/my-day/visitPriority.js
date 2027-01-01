import { customerMatchesMasterSearch } from "../../lib/customerMasterQuery.js";
import { customerMatchesFieldSearch, rankFieldSearchRows } from "../../lib/fieldCustomerSearch.js";
import { customerAccountCodesMatch } from "../../lib/outstanding.js";
import { canonicalizeSalesmanDisplayText } from "../../lib/salesmanSpellingAliases.js";

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

export function customerMatchesVisitSearch(row, search = "") {
  const query = String(search || "").trim();
  if (!query) return true;

  const lower = query.toLowerCase();
  if ([row?.customer_code, row?.customer_name].some((value) => String(value || "").toLowerCase().includes(lower))) {
    return true;
  }

  if (customerMatchesMasterSearch(row, query)) return true;
  if (customerMatchesFieldSearch(row, query)) return true;
  return customerAccountCodesMatch(row?.customer_code, query);
}

export function buildRecentSalesByCustomer(rows) {
  const byCustomer = new Map();

  (rows || []).forEach((row) => {
    const customerCode = normalizeCode(row?.customer_code);
    if (!customerCode) return;

    const current = byCustomer.get(customerCode) || { salesValue: 0, transactionCount: 0 };
    current.salesValue += Math.max(Number(row?.sales_amount || 0), 0);
    current.transactionCount += 1;
    byCustomer.set(customerCode, current);
  });

  return byCustomer;
}

export function monthKeyFromDate(value) {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;

  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return "";

  const date = new Date(parsed);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function summarizeMonthlySales(byMonth) {
  const monthlyValues = [...(byMonth instanceof Map ? byMonth.values() : Object.values(byMonth || {}))]
    .map((value) => Math.max(Number(value || 0), 0))
    .filter((value) => value > 0);
  const salesValue = monthlyValues.reduce((sum, value) => sum + value, 0);
  const operationalMonths = monthlyValues.length;

  return {
    salesValue,
    operationalMonths,
    averageMonthlyPurchase: operationalMonths > 0 ? salesValue / operationalMonths : 0,
    highestMonthlySales: monthlyValues.length ? Math.max(...monthlyValues) : 0,
  };
}

export function visitOrderPriority(row) {
  const recentSalesValue = Math.max(Number(row?.recent_sales_value || 0), 0);
  const daysSinceInvoice = Math.max(Number(row?.days_since_last_invoice || 0), 0);
  const purchaseGapFactor = Math.min(2, Math.max(0.5, daysSinceInvoice / 30));
  const completionFactor = row?.status === "Visited" ? 0.1 : 1;
  return recentSalesValue * purchaseGapFactor * completionFactor;
}

export function outstandingVisitBand(row) {
  if (Number(row?.outstanding_0_30 || 0) > 0) return 0;
  if (Number(row?.outstanding_30_60 || 0) > 0) return 1;
  if (Number(row?.outstanding_61_90 || 0) > 0) return 2;
  if (Number(row?.outstanding_above_90 || 0) > 0) return 3;
  return 4;
}

export function filterAndRankVisitCustomers(rows, search = "", options = {}) {
  const matched = (rows || []).filter((row) => customerMatchesVisitSearch(row, search));
  if (String(search || "").trim()) {
    return rankFieldSearchRows(matched, options);
  }
  return matched
    .sort((a, b) => {
      const byAging = outstandingVisitBand(a) - outstandingVisitBand(b);
      if (byAging !== 0) return byAging;

      const byPriority = visitOrderPriority(b) - visitOrderPriority(a);
      if (byPriority !== 0) return byPriority;
      const byValue = Number(b?.recent_sales_value || 0) - Number(a?.recent_sales_value || 0);
      if (byValue !== 0) return byValue;
      return String(a?.customer_name || a?.customer_code || "").localeCompare(String(b?.customer_name || b?.customer_code || ""));
    });
}

export function splitVisitCustomersByOutstanding(rows) {
  return (rows || []).reduce((groups, row) => {
    const under90Balance = Number(row?.outstanding_0_30 || 0)
      + Number(row?.outstanding_30_60 || 0)
      + Number(row?.outstanding_61_90 || 0);
    const above90Balance = Number(row?.outstanding_above_90 || 0);

    if (above90Balance > 0) groups.above90.push(row);
    else if (under90Balance > 0) groups.under90.push(row);
    else if (row?.last_visit_date && !row?.last_invoice_date) groups.withoutInvoice.push(row);
    else groups.noOutstanding.push(row);
    return groups;
  }, { under90: [], above90: [], withoutInvoice: [], noOutstanding: [] });
}

export function buildProspectScheduleRows(rows) {
  return (rows || [])
    .filter((row) => row?.follow_up_date)
    .map((row) => ({
      customer_code: `PROSPECT-${row.id}`,
      customer_name: row.company_name || `Prospect ${row.id}`,
      city: row.city || "",
      area: row.area || "",
      next_visit_at: `${row.follow_up_date}T00:00:00`,
      schedule_date: row.follow_up_date,
      salesman_code: row.salesman_code || "",
      is_prospect: true,
    }));
}

export function normalizeVisitScheduleSalesmanLabel(value) {
  const text = canonicalizeSalesmanDisplayText(String(value || "").trim());
  if (!text) return "__UNASSIGNED__";
  if (text === "__UNASSIGNED__") return text;

  // Collapse "OSAMA (OSAMA)" / "Thamer (SM002)" to the bare name so one person
  // is not listed twice when rows use different display formatters.
  const match = text.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (!match) return text;
  const name = match[1].trim();
  return name || text;
}

export function visitScheduleSalesmanKey(row) {
  const raw = String(row?.scheduled_by_name || row?.salesman_name || "").trim();
  return normalizeVisitScheduleSalesmanLabel(raw || "__UNASSIGNED__");
}

/** Prefer visit-status rows (real Scheduled by) over prospect follow-up duplicates. */
export function mergePlannedVisitRows(visitStatusRows = [], prospectScheduleRows = [], isActiveSchedule = () => true) {
  const merged = [];
  const seen = new Set();

  function pushUnique(row) {
    if (!row || !isActiveSchedule(row)) return;
    const code = normalizeCode(row.customer_code);
    if (!code || seen.has(code)) return;
    seen.add(code);
    merged.push(row);
  }

  (visitStatusRows || []).forEach(pushUnique);
  (prospectScheduleRows || []).forEach(pushUnique);

  return merged;
}