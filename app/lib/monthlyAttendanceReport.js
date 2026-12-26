import { isAcceptedCustomerGpsUpdate } from "./acceptedCustomerGpsUpdate.js";
import { findUnloggedIdleGaps } from "./collectionDaySummary.js";
import { resolveDayRouteWorkingHours, extractWorkdayTimesFromRoute } from "./dayRouteMap.js";
import {
  assignOnSiteVisitNumbers,
  hideDuplicateVisitEntries,
  hideSupersededOrderDrafts,
  visitEntryType,
} from "./dailyVisitReportStats.js";
import { isCollectionOnlyAccess, isSalesmanRole, canViewManagementReports } from "./moduleAccess.js";
import { getKsaDateString, ksaDayBounds, KSA_TIMEZONE } from "./workdayActivity.js";

const CUSTOMER_VISIT_TYPES = new Set([
  "VISIT_REPORT",
  "COLLECTION_VISIT",
  "ORDER_SUBMITTED",
]);

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function roundMoney(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

function entryAmount(entry) {
  const amount = Number(
    entry?.amountReceived
    ?? entry?.amount_received
    ?? entry?.meta?.amountReceived
    ?? entry?.meta?.amount_received
    ?? 0,
  );
  return Number.isFinite(amount) ? amount : 0;
}

function entryOrderId(entry) {
  const value = Number(entry?.orderId ?? entry?.order_id ?? entry?.meta?.orderId ?? entry?.meta?.order_id);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function entryOrderValue(entry) {
  const value = Number(entry?.orderValue ?? entry?.order_value ?? entry?.meta?.orderValue ?? entry?.meta?.order_value ?? 0);
  return Number.isFinite(value) ? value : 0;
}

export function listKsaMonthDates(month, { throughDate = "" } = {}) {
  const match = String(month || "").trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) throw new Error("Invalid month. Use YYYY-MM.");
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) throw new Error("Invalid month. Use YYYY-MM.");

  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const cap = String(throughDate || "").trim();
  const dates = [];
  for (let day = 1; day <= lastDay; day += 1) {
    const date = `${match[1]}-${match[2]}-${String(day).padStart(2, "0")}`;
    if (cap && date > cap) break;
    dates.push(date);
  }
  return dates;
}

export function resolveMonthlyAttendanceDates(month, today = getKsaDateString()) {
  const target = String(month || "").trim();
  const currentMonth = String(today || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(target)) throw new Error("Invalid month. Use YYYY-MM.");
  if (target > currentMonth) throw new Error("Choose the current month or an earlier month.");
  const throughDate = target === currentMonth ? today : "";
  return {
    month: target,
    throughDate: throughDate || listKsaMonthDates(target).at(-1) || "",
    dates: listKsaMonthDates(target, { throughDate }),
  };
}

export function canOpenMonthlyAttendance(profile = {}) {
  if (canViewManagementReports(profile?.role)) return true;
  if (isCollectionOnlyAccess({
    role: profile?.role,
    salesmanCode: profile?.salesman_code || profile?.salesmanCode,
  })) return true;
  return isSalesmanRole(profile?.role);
}

export function isMonthlyAttendanceSubject(profile = {}) {
  return isSalesmanRole(profile?.role) || isCollectionOnlyAccess({
    role: profile?.role,
    salesmanCode: profile?.salesman_code || profile?.salesmanCode,
  });
}

function prepareEntries(entries = []) {
  return assignOnSiteVisitNumbers(
    hideDuplicateVisitEntries(hideSupersededOrderDrafts(entries)),
  );
}

export function countCustomerVisits(entries = []) {
  const codes = new Set();
  let anonymous = 0;
  (entries || []).forEach((entry) => {
    const acceptedGpsVisit = isAcceptedCustomerGpsUpdate(entry) && !entry?.isFarFromCustomer;
    if (!CUSTOMER_VISIT_TYPES.has(visitEntryType(entry)) && !acceptedGpsVisit) return;
    const code = normalizeCode(entry?.customerCode || entry?.customer_code);
    if (code) codes.add(code);
    else anonymous += 1;
  });
  return codes.size + anonymous;
}

export function sumCollectionAmount(entries = []) {
  return roundMoney((entries || []).reduce((sum, entry) => {
    if (visitEntryType(entry) !== "COLLECTION_VISIT") return sum;
    const amount = entryAmount(entry);
    return amount > 0 ? sum + amount : sum;
  }, 0));
}

export function sumOrderAmount(entries = []) {
  const seen = new Set();
  let total = 0;
  (entries || []).forEach((entry) => {
    if (visitEntryType(entry) !== "ORDER_SUBMITTED") return;
    const orderId = entryOrderId(entry);
    const key = orderId > 0 ? `id:${orderId}` : `row:${entry?.id || entry?.savedAt || entry?.saved_at || total}`;
    if (seen.has(key)) return;
    seen.add(key);
    const value = entryOrderValue(entry);
    if (value > 0) total += value;
  });
  return roundMoney(total);
}

function idleGapsForEntries(entries = []) {
  const times = extractWorkdayTimesFromRoute(entries);
  return findUnloggedIdleGaps({
    activities: (entries || [])
      .filter((entry) => visitEntryType(entry) !== "GPS_PING")
      .map((entry) => ({ saved_at: entry?.savedAt || entry?.saved_at })),
    loginAt: times.loginAt,
    logoutAt: times.logoutAt,
    lunchOutAt: times.lunchOutAt,
    lunchInAt: times.lunchInAt,
  });
}

export function buildMonthlyAttendanceDayRow({ date, entries = [] } = {}) {
  const prepared = prepareEntries(entries);
  const times = extractWorkdayTimesFromRoute(prepared);
  const hours = resolveDayRouteWorkingHours(prepared, idleGapsForEntries(prepared));
  return {
    date: String(date || ""),
    attended: Boolean(times.loginAt),
    hadWork: prepared.some((entry) => visitEntryType(entry) !== "GPS_PING"),
    loginAt: times.loginAt,
    workingHoursMinutes: Number(hours.minutes || 0),
    workingHoursLabel: hours.value || "0h",
    customerVisits: countCustomerVisits(prepared),
    collectionAmount: sumCollectionAmount(prepared),
    orderAmount: sumOrderAmount(prepared),
  };
}

function ksaNoon(dateString) {
  const { startIso } = ksaDayBounds(dateString);
  return new Date(Date.parse(startIso) + 12 * 60 * 60 * 1000);
}

/** Friday is the KSA field holiday. */
export function isKsaFriday(dateString) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) return false;
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: KSA_TIMEZONE,
    weekday: "short",
  }).format(ksaNoon(dateString));
  return weekday === "Fri";
}

export function ksaWeekdayName(dateString, language = "en") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) return "";
  const locale = String(language || "").toLowerCase().startsWith("ar") ? "ar" : "en-GB";
  return new Intl.DateTimeFormat(locale, {
    timeZone: KSA_TIMEZONE,
    weekday: "long",
  }).format(ksaNoon(dateString));
}

/** Daily mean of the rows already totaled. Zero days stay in the divisor. */
export function averageMonthlyAttendance(totals = {}, dayCount = 0) {
  const days = Number(dayCount || 0);
  if (!Number.isFinite(days) || days <= 0) {
    return {
      workingMinutes: 0,
      customerVisits: 0,
      collectionAmount: 0,
      orderAmount: 0,
    };
  }
  return {
    workingMinutes: Math.round(Number(totals.totalWorkingMinutes ?? totals.minutes ?? 0) / days),
    customerVisits: Math.round((Number(totals.totalCustomerVisits ?? totals.visits ?? 0) / days) * 10) / 10,
    collectionAmount: roundMoney(Number(totals.totalCollectionAmount ?? totals.collection ?? 0) / days),
    orderAmount: roundMoney(Number(totals.totalOrderAmount ?? totals.orders ?? 0) / days),
  };
}

/**
 * Completed days when the field force did not work.
 * Friday is handled on its own. Today stays open. A month with no field work
 * at all keeps its empty days so a blank month is not wiped out.
 */
export function resolveCompanyIdleDates(dates = [], workedDates = [], today = "") {
  const worked = workedDates instanceof Set ? workedDates : new Set(workedDates || []);
  const todayKey = String(today || "").trim();
  const candidates = (dates || []).filter((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return false;
    if (isKsaFriday(date)) return false;
    if (todayKey && String(date) >= todayKey) return false;
    return true;
  });
  if (!candidates.some((date) => worked.has(date))) return [];
  return candidates.filter((date) => !worked.has(date));
}

function countedAttendanceRows(rows = [], companyIdleDates = []) {
  const idle = companyIdleDates instanceof Set ? companyIdleDates : new Set(companyIdleDates || []);
  return (rows || []).filter((row) => !isKsaFriday(row?.date) && !idle.has(row?.date) && !row?.holiday);
}

/** Average of the listed days except KSA Fridays and company holidays. */
export function averageMonthlyAttendanceRows(rows = [], { companyIdleDates = [] } = {}) {
  const counted = countedAttendanceRows(rows, companyIdleDates);
  return averageMonthlyAttendance({
    minutes: counted.reduce((sum, row) => sum + Number(row.workingHoursMinutes || 0), 0),
    visits: counted.reduce((sum, row) => sum + Number(row.customerVisits || 0), 0),
    collection: counted.reduce((sum, row) => sum + Number(row.collectionAmount || 0), 0),
    orders: counted.reduce((sum, row) => sum + Number(row.orderAmount || 0), 0),
  }, counted.length);
}

/** Attended days below 4 hours (240 minutes) count as half days; 4 hours or more are full days. */
export const FULL_DAY_MIN_MINUTES = 240;

export function isHalfDayWorkingMinutes(workingHoursMinutes = 0) {
  const minutes = Number(workingHoursMinutes || 0);
  return !Number.isFinite(minutes) || minutes < FULL_DAY_MIN_MINUTES;
}

/** Split non-Friday attended day rows into full days (>= 4h) and half days (< 4h). */
export function countFullAndHalfDaysFromDayRows(rows = []) {
  let fullDays = 0;
  let halfDays = 0;
  for (const row of rows || []) {
    if (!row?.attended || isKsaFriday(row?.date)) continue;
    if (isHalfDayWorkingMinutes(row.workingHoursMinutes)) {
      halfDays += 1;
    } else {
      fullDays += 1;
    }
  }
  return { fullDays, halfDays };
}

/**
 * Daily mean working minutes. `minutes` is null when no day is counted.
 * Zero-hour days that remain in the list stay in the divisor.
 */
export function averageWorkingHoursFromDayRows(rows = [], { companyIdleDates = [] } = {}) {
  const counted = countedAttendanceRows(rows, companyIdleDates);
  if (!counted.length) return { minutes: null, dayCount: 0 };
  return {
    minutes: averageMonthlyAttendanceRows(rows, { companyIdleDates }).workingMinutes,
    dayCount: counted.length,
  };
}

export function summarizeMonthlyAttendance(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    dayCount: list.length,
    attendedDays: list.filter((row) => row.attended).length,
    totalWorkingMinutes: list.reduce((sum, row) => sum + Number(row.workingHoursMinutes || 0), 0),
    totalCustomerVisits: list.reduce((sum, row) => sum + Number(row.customerVisits || 0), 0),
    totalCollectionAmount: roundMoney(list.reduce((sum, row) => sum + Number(row.collectionAmount || 0), 0)),
    totalOrderAmount: roundMoney(list.reduce((sum, row) => sum + Number(row.orderAmount || 0), 0)),
  };
}

export function buildMonthlyAttendanceReport({
  month,
  user = null,
  dates = [],
  entriesByDate = {},
  companyIdleDates = [],
  excludeHolidays = false,
} = {}) {
  const sourceDates = Array.isArray(dates) ? dates : [];
  const idle = new Set((companyIdleDates || []).filter((date) => !isKsaFriday(date)));
  const shownDates = excludeHolidays
    ? sourceDates.filter((date) => !isKsaFriday(date) && !idle.has(date))
    : sourceDates;
  const rows = shownDates.map((date) => buildMonthlyAttendanceDayRow({
    date,
    entries: entriesByDate?.get?.(date) || entriesByDate?.[date] || [],
  }));
  return {
    month: String(month || ""),
    user,
    rows,
    totals: summarizeMonthlyAttendance(rows),
    excludedDays: {
      fridays: excludeHolidays ? sourceDates.filter((date) => isKsaFriday(date)).length : 0,
      companyHolidays: excludeHolidays ? sourceDates.filter((date) => idle.has(date)).length : 0,
    },
  };
}
