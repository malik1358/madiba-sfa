import {
  UNCLASSIFIED_CATEGORY,
  normalizeCategoryName,
} from "./categoryIdentity.js";
import {
  itemIdentityKey,
  normalizeReportItemCode,
  preferItemDisplayName,
  reportItemGroupKey,
  reportItemLabel,
} from "./itemReportIdentity.js";
import {
  normalizeReportSalesmanCode,
  normalizeReportSalesmanName,
  reportSalesmanLabel,
} from "./salesmanReportIdentity.js";

export { UNCLASSIFIED_CATEGORY, normalizeCategoryName } from "./categoryIdentity.js";
export const DEFAULT_GROWTH_GROUP_BY = "category";

export const GROWTH_DIMENSIONS = [
  { key: "category", label: { en: "Category", ar: "الفئة" } },
  { key: "salesman", label: { en: "Salesman", ar: "المندوب" } },
  { key: "salesman_code", label: { en: "Salesman code", ar: "رمز المندوب" } },
  { key: "salesman_name", label: { en: "Salesman name", ar: "اسم المندوب" } },
  { key: "customer", label: { en: "Customer", ar: "العميل" } },
  { key: "customer_code", label: { en: "Customer code", ar: "رمز العميل" } },
  { key: "customer_name", label: { en: "Customer name", ar: "اسم العميل" } },
  { key: "item", label: { en: "Item", ar: "الصنف" } },
  { key: "item_code", label: { en: "Item code", ar: "رمز الصنف" } },
  { key: "item_name", label: { en: "Item name", ar: "اسم الصنف" } },
  { key: "voucher_type", label: { en: "Voucher type", ar: "نوع السند" } },
  { key: "voucher_number", label: { en: "Voucher number", ar: "رقم السند" } },
  { key: "reference", label: { en: "Reference", ar: "المرجع" } },
  { key: "local_import", label: { en: "Local / Import", ar: "محلي / مستورد" } },
  { key: "abc_class", label: { en: "ABC class", ar: "تصنيف ABC" } },
  { key: "year", label: { en: "Year", ar: "السنة" } },
  { key: "month", label: { en: "Month", ar: "الشهر" } },
  { key: "day_of_month", label: { en: "Day of month", ar: "يوم الشهر" } },
  { key: "year_month", label: { en: "Year-month", ar: "سنة-شهر" } },
];

export const DAY_OF_MONTH_OPTIONS = Array.from(
  { length: 31 },
  (_, index) => String(index + 1).padStart(2, "0"),
);

export function dayOfMonthRangeThrough(day) {
  const maxDay = Number(day);
  if (!Number.isInteger(maxDay) || maxDay < 1 || maxDay > 31) return [];
  return DAY_OF_MONTH_OPTIONS.slice(0, maxDay);
}

export const GROWTH_DIMENSION_KEYS = GROWTH_DIMENSIONS.map((item) => item.key);

export function growthDimensionLabel(key, language = "en") {
  const dimension = GROWTH_DIMENSIONS.find((item) => item.key === key);
  if (!dimension) return key;
  return dimension.label[language] || dimension.label.en;
}

function joinNameCode(name, code) {
  const display = String(name || "").trim();
  const id = String(code || "").trim();
  if (display && id) return `${display} · ${id}`;
  return display || id || UNCLASSIFIED_CATEGORY;
}

function optionalNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function dimensionValue(row = {}, key) {
  const dateKey = salesDateKey(row.transaction_date);
  switch (String(key || "")) {
    case "category":
      return normalizeCategoryName(row.category);
    case "salesman":
      return reportSalesmanLabel(row);
    case "salesman_code":
      return normalizeReportSalesmanCode(row.salesman_code) || UNCLASSIFIED_CATEGORY;
    case "salesman_name":
      return normalizeReportSalesmanName(row.salesman_name) || UNCLASSIFIED_CATEGORY;
    case "customer":
      return joinNameCode(row.customer_name, row.customer_code);
    case "item":
      return reportItemLabel(row);
    case "item_code":
      return normalizeReportItemCode(row.item_code) || UNCLASSIFIED_CATEGORY;
    case "year":
      return dateKey.slice(0, 4) || UNCLASSIFIED_CATEGORY;
    case "month":
    case "year_month":
      return monthKeyFromDateKey(dateKey) || UNCLASSIFIED_CATEGORY;
    case "day_of_month":
      return dayOfMonthFromDateKey(dateKey) || UNCLASSIFIED_CATEGORY;
    default:
      return normalizeCategoryName(row[key]);
  }
}

export function emptyCustomerGrowthFilters() {
  return {
    ...emptyGrowthFilters(),
    groupBy: "customer",
  };
}

export function emptyItemGrowthFilters() {
  return {
    ...emptyGrowthFilters(),
    groupBy: "item",
  };
}

export function emptyGrowthFilters() {
  return {
    groupBy: DEFAULT_GROWTH_GROUP_BY,
    itemNameContains: "",
    dateFrom: "",
    dateTo: "",
    amountMin: "",
    amountMax: "",
    quantityMin: "",
    quantityMax: "",
    values: Object.fromEntries(GROWTH_DIMENSION_KEYS.map((key) => [key, []])),
  };
}

export function normalizeGrowthFilters(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const valuesSource = source.values && typeof source.values === "object" ? source.values : source;
  const groupBy = GROWTH_DIMENSION_KEYS.includes(source.groupBy) ? source.groupBy : DEFAULT_GROWTH_GROUP_BY;
  const values = {};

  GROWTH_DIMENSION_KEYS.forEach((key) => {
    const selected = Array.isArray(valuesSource[key]) ? valuesSource[key] : [];
    values[key] = [...new Set(selected.map((item) => String(item ?? "").trim()).filter(Boolean))];
  });

  return {
    groupBy,
    itemNameContains: String(source.itemNameContains || "").trim().toLowerCase(),
    dateFrom: salesDateKey(source.dateFrom),
    dateTo: salesDateKey(source.dateTo),
    amountMin: optionalNumber(source.amountMin),
    amountMax: optionalNumber(source.amountMax),
    quantityMin: optionalNumber(source.quantityMin),
    quantityMax: optionalNumber(source.quantityMax),
    values,
  };
}

export function hasActiveGrowthFilters(input = {}) {
  const filters = normalizeGrowthFilters(input);
  if (filters.itemNameContains) return true;
  if (filters.dateFrom || filters.dateTo) return true;
  if (filters.amountMin != null || filters.amountMax != null) return true;
  if (filters.quantityMin != null || filters.quantityMax != null) return true;
  return GROWTH_DIMENSION_KEYS.some((key) => (filters.values[key] || []).length > 0);
}

function selectedValueSet(values, key) {
  return new Set((values || []).map((item) => {
    const value = String(item).trim();
    if (key === "salesman_code") return normalizeReportSalesmanCode(value).toLowerCase();
    if (key === "salesman_name") return normalizeReportSalesmanName(value).toLowerCase();
    if (key === "salesman") {
      const parts = value.split(/\s*·\s*/);
      return reportSalesmanLabel(parts.length > 1
        ? { salesman_name: parts[0], salesman_code: parts.slice(1).join(" · ") }
        : { salesman_name: value }).toLowerCase();
    }
    if (key === "item" || key === "item_code") return itemIdentityKey(value);
    if (key === "day_of_month" && /^\d{1,2}$/.test(value)) return value.padStart(2, "0");
    return value.toLowerCase();
  }));
}

function matchedDimensionValue(row, key) {
  if (key === "item" || key === "item_code") {
    return itemIdentityKey(row.item_code || dimensionValue(row, key));
  }
  return String(dimensionValue(row, key)).trim().toLowerCase();
}

export function rowMatchesGrowthFilters(row = {}, input = {}) {
  const filters = input?.values ? input : normalizeGrowthFilters(input);
  if (filters.itemNameContains && !String(row.item_name || "").toLowerCase().includes(filters.itemNameContains)) return false;
  const dateKey = salesDateKey(row.transaction_date);
  if (filters.dateFrom && (!dateKey || dateKey < filters.dateFrom)) return false;
  if (filters.dateTo && (!dateKey || dateKey > filters.dateTo)) return false;

  const amount = Number(row.sales_amount || 0);
  if (filters.amountMin != null && (!(amount >= filters.amountMin))) return false;
  if (filters.amountMax != null && (!(amount <= filters.amountMax))) return false;

  const quantity = Number(row.quantity || 0);
  if (filters.quantityMin != null && (!(quantity >= filters.quantityMin))) return false;
  if (filters.quantityMax != null && (!(quantity <= filters.quantityMax))) return false;

  return GROWTH_DIMENSION_KEYS.every((key) => {
    const selected = selectedValueSet(filters.values?.[key], key);
    if (selected.size === 0) return true;
    return selected.has(matchedDimensionValue(row, key));
  });
}

export function createGrowthCatalogs() {
  return Object.fromEntries(GROWTH_DIMENSION_KEYS.map((key) => [key, new Set()]));
}

export function addRowToGrowthCatalogs(catalogs, row) {
  GROWTH_DIMENSION_KEYS.forEach((key) => {
    if (key === "item") {
      const code = normalizeReportItemCode(row.item_code);
      const label = reportItemLabel(row);
      if (!code) {
        catalogs[key].add(label);
        return;
      }
      const byCode = catalogs.__itemByCode || (catalogs.__itemByCode = new Map());
      const previous = byCode.get(code) || "";
      const preferredName = preferItemDisplayName(
        previous.includes(" · ") ? previous.split(/\s*·\s*/).slice(0, -1).join(" · ") : previous,
        row.item_name,
        code,
      );
      const preferredLabel = joinNameCode(preferredName, code);
      byCode.set(code, preferredLabel);
      catalogs[key].add(preferredLabel);
      if (previous && previous !== preferredLabel) catalogs[key].delete(previous);
      return;
    }
    catalogs[key].add(dimensionValue(row, key));
  });
  return catalogs;
}

export function finalizeGrowthCatalogs(catalogs = {}) {
  return Object.fromEntries(
    GROWTH_DIMENSION_KEYS.map((key) => {
      if (key === "day_of_month") return [key, [...DAY_OF_MONTH_OPTIONS]];
      const values = [...(catalogs[key] || [])].filter(Boolean).sort((left, right) => left.localeCompare(right));
      return [key, values];
    }),
  );
}

export function salesDateKey(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return "";
}

export function monthKeyFromDateKey(dateKey) {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey.slice(0, 7) : "";
}

export function dayOfMonthFromDateKey(dateKey) {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey.slice(8, 10) : "";
}

export function previousMonthKey(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return `${String(prev.year).padStart(4, "0")}-${String(prev.month).padStart(2, "0")}`;
}

export function daysInMonthKey(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return 0;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
}

export function lastThirtyDayAmount(byMonth, asOfDate) {
  const asOf = salesDateKey(asOfDate);
  if (!asOf || !byMonth) return 0;
  const currentMonth = asOf.slice(0, 7);
  const day = Number(asOf.slice(8, 10));
  const currentAmount = Number(byMonth.get?.(currentMonth) ?? byMonth[currentMonth] ?? 0);
  const priorMonth = previousMonthKey(currentMonth);
  const priorAmount = Number(byMonth.get?.(priorMonth) ?? byMonth[priorMonth] ?? 0);
  const priorDays = daysInMonthKey(priorMonth);
  const daysFromPrior = Math.max(0, 30 - Math.max(1, day));
  const priorSlice = priorDays > 0 ? priorAmount * (daysFromPrior / priorDays) : 0;
  return currentAmount + priorSlice;
}

export function lastSixMonthAverage(byMonth, asOfDate) {
  const asOf = salesDateKey(asOfDate);
  if (!asOf || !byMonth) return 0;
  let cursor = previousMonthKey(asOf.slice(0, 7));
  let sum = 0;
  let count = 0;
  for (let index = 0; index < 6 && cursor; index += 1) {
    sum += Number(byMonth.get?.(cursor) ?? byMonth[cursor] ?? 0);
    count += 1;
    cursor = previousMonthKey(cursor);
  }
  return count ? sum / count : 0;
}

export function nextMonthKey(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return `${String(next.year).padStart(4, "0")}-${String(next.month).padStart(2, "0")}`;
}

export function enumerateMonths(startMonth, endMonth) {
  const start = String(startMonth || "").slice(0, 7);
  const end = String(endMonth || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(start) || !/^\d{4}-\d{2}$/.test(end) || start > end) return [];

  const months = [];
  let cursor = start;
  while (cursor && cursor <= end) {
    months.push(cursor);
    cursor = nextMonthKey(cursor);
  }
  return months;
}

export function quarterKeyFromMonthKey(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  const quarter = Math.ceil(Number(match[2]) / 3);
  if (!(quarter >= 1 && quarter <= 4)) return "";
  return `${match[1]}-Q${quarter}`;
}

export function previousQuarterKey(quarterKey) {
  const match = String(quarterKey || "").match(/^(\d{4})-Q([1-4])$/);
  if (!match) return "";
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  return quarter === 1 ? `${year - 1}-Q4` : `${year}-Q${quarter - 1}`;
}

export function nextQuarterKey(quarterKey) {
  const match = String(quarterKey || "").match(/^(\d{4})-Q([1-4])$/);
  if (!match) return "";
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  return quarter === 4 ? `${year + 1}-Q1` : `${year}-Q${quarter + 1}`;
}

export function enumerateQuarters(startQuarter, endQuarter) {
  const start = String(startQuarter || "");
  const end = String(endQuarter || "");
  if (!/^\d{4}-Q[1-4]$/.test(start) || !/^\d{4}-Q[1-4]$/.test(end) || start > end) return [];
  const quarters = [];
  let cursor = start;
  while (cursor && cursor <= end) {
    quarters.push(cursor);
    cursor = nextQuarterKey(cursor);
  }
  return quarters;
}

export function monthsInQuarter(quarterKey, throughMonth = "") {
  const match = String(quarterKey || "").match(/^(\d{4})-Q([1-4])$/);
  if (!match) return [];
  const startMonth = ((Number(match[2]) - 1) * 3) + 1;
  const start = `${match[1]}-${String(startMonth).padStart(2, "0")}`;
  const end = `${match[1]}-${String(startMonth + 2).padStart(2, "0")}`;
  const months = enumerateMonths(start, end);
  const limit = String(throughMonth || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(limit)) return months;
  return months.filter((month) => month <= limit);
}

export function selectRecentGrowthQuarters({ firstMonth = "", lastDataMonth = "", asOfMonth = "" } = {}) {
  const endMonth = [lastDataMonth, asOfMonth]
    .filter((month) => /^\d{4}-\d{2}$/.test(month))
    .sort()
    .at(-1) || "";
  const end = quarterKeyFromMonthKey(endMonth);
  const startBound = quarterKeyFromMonthKey(firstMonth);
  if (!end) return [];
  const history = enumerateQuarters(startBound && startBound < end ? startBound : end, end);
  const start = history.slice(-8)[0] || end;
  return enumerateQuarters(start, end);
}

function buildQuarterSeries(byMonth, quarters, throughMonth) {
  const series = {};
  (quarters || []).forEach((quarter) => {
    series[quarter] = sumMonths(byMonth, monthsInQuarter(quarter, throughMonth));
  });
  return series;
}

export function quarterLabel(quarterKey, currentQuarter) {
  const match = String(quarterKey || "").match(/^(\d{4})-Q([1-4])$/);
  if (!match) return quarterKey || "—";
  const label = `Q${match[2]} ${match[1].slice(2)}`;
  return quarterKey === currentQuarter ? `${label} QTD` : label;
}

export function enumerateYears(startYear, endYear) {
  const start = Number(String(startYear || "").slice(0, 4));
  const end = Number(String(endYear || "").slice(0, 4));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return [];

  const years = [];
  for (let year = start; year <= end; year += 1) {
    years.push(String(year));
  }
  return years;
}

export function growthPercent(current, previous) {
  const now = Number(current || 0);
  const prior = Number(previous || 0);
  if (!(prior > 0) || !Number.isFinite(now)) return null;
  return ((now - prior) / prior) * 100;
}

export function cagrPercent(startValue, endValue, periods) {
  const start = Number(startValue || 0);
  const end = Number(endValue || 0);
  const count = Number(periods || 0);
  if (!(start > 0) || !(end > 0) || count < 1) return null;
  return ((end / start) ** (1 / count) - 1) * 100;
}

export function formatWholePercent(value) {
  if (value == null || !Number.isFinite(value)) return "";
  const rounded = Math.round(value);
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded}%`;
}

export function formatGrowthPercent(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatWholePercent(value);
}

export function formatAmountWithDelta(current, previous, hasPrevious = true) {
  const amount = Number(current || 0);
  const amountText = amount ? formatMoneyAmount(amount) : "—";
  if (!hasPrevious) return amountText;
  const delta = formatWholePercent(growthPercent(current, previous));
  return delta ? `${amountText} ${delta}` : amountText;
}

export function formatMoneyAmount(value) {
  return Number(value || 0).toLocaleString("en-SA", { maximumFractionDigits: 0 });
}

export function formatSharePercent(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

export function createCategoryGrowthAccumulator() {
  return {
    byGroup: new Map(),
    companyByMonth: new Map(),
    firstDate: "",
    lastDate: "",
    rowCount: 0,
    sourceRowCount: 0,
  };
}

function addAmount(map, key, amount) {
  map.set(key, Number(map.get(key) || 0) + amount);
}

function ensureGroup(acc, key, dateKey, { label = key, itemCode = "", itemName = "" } = {}) {
  let entry = acc.byGroup.get(key);
  if (entry) {
    if (itemCode) {
      entry.itemName = preferItemDisplayName(entry.itemName, itemName, itemCode);
      entry.label = joinNameCode(entry.itemName, itemCode);
      entry.category = entry.label;
    }
    return entry;
  }
  entry = {
    label,
    category: label,
    itemCode: itemCode || "",
    itemName: itemName || "",
    byMonth: new Map(),
    firstDate: dateKey,
    lastDate: dateKey,
  };
  acc.byGroup.set(key, entry);
  return entry;
}

function groupKeyForDimension(row, groupBy) {
  if (groupBy === "item") return reportItemGroupKey(row);
  return dimensionValue(row, groupBy);
}

function groupLabelForDimension(row, groupBy) {
  return dimensionValue(row, groupBy);
}

export function growthRowAmount(row = {}, measure = "sales") {
  if (String(measure || "sales") === "profit") return Number(row.profit_amount || 0);
  return Number(row.sales_amount || 0);
}

export function pickBiMeasure(report, measure = "sales") {
  const key = String(measure || "sales") === "profit" ? "profit" : "sales";
  const slice = report?.measures?.[key];
  if (!slice) return report;
  return { ...report, ...slice, measure: key };
}

export function ingestCategoryGrowthRows(acc, rows = [], options = {}) {
  const filters = normalizeGrowthFilters(options.filters || options);
  const groupBy = filters.groupBy || DEFAULT_GROWTH_GROUP_BY;
  const catalogs = options.catalogs;
  const measure = options.measure || "sales";

  const catalogMatchedOnly = options.catalogMatchedOnly === true;

  (rows || []).forEach((row) => {
    const dateKey = salesDateKey(row.transaction_date);
    const month = monthKeyFromDateKey(dateKey);
    if (!month) return;

    const amount = growthRowAmount(row, measure);
    if (!Number.isFinite(amount)) return;

    acc.sourceRowCount += 1;
    const matches = rowMatchesGrowthFilters(row, filters);
    if (catalogs && (!catalogMatchedOnly || matches)) {
      addRowToGrowthCatalogs(catalogs, row);
    }
    if (!matches) return;

    const groupKey = groupKeyForDimension(row, groupBy);
    const label = groupLabelForDimension(row, groupBy);
    const entry = ensureGroup(acc, groupKey, dateKey, groupBy === "item"
      ? {
        label,
        itemCode: normalizeReportItemCode(row.item_code),
        itemName: String(row.item_name || "").trim(),
      }
      : { label });
    addAmount(entry.byMonth, month, amount);
    if (dateKey < entry.firstDate) entry.firstDate = dateKey;
    if (dateKey > entry.lastDate) entry.lastDate = dateKey;

    addAmount(acc.companyByMonth, month, amount);
    if (!acc.firstDate || dateKey < acc.firstDate) acc.firstDate = dateKey;
    if (!acc.lastDate || dateKey > acc.lastDate) acc.lastDate = dateKey;
    acc.rowCount += 1;
  });

  return acc;
}

export function sumMonths(byMonth, months = []) {
  return (months || []).reduce((sum, month) => sum + Number(byMonth.get(month) || 0), 0);
}

export function monthsInYearThrough(year, throughMonth) {
  const yearText = String(year || "");
  const limit = String(throughMonth || "").slice(0, 7);
  if (!/^\d{4}$/.test(yearText)) return [];
  const start = `${yearText}-01`;
  const yearEnd = `${yearText}-12`;
  const end = !/^\d{4}-\d{2}$/.test(limit)
    ? yearEnd
    : limit.startsWith(`${yearText}-`)
      ? limit
      : limit < start
        ? ""
        : yearEnd;
  return end ? enumerateMonths(start, end) : [];
}

export function consecutiveDecliningMonths(byMonth, latestCompleteMonth, lookback = 3) {
  if (!latestCompleteMonth) return 0;
  let count = 0;
  let cursor = latestCompleteMonth;

  for (let index = 0; index < lookback; index += 1) {
    const prior = previousMonthKey(cursor);
    if (!prior) break;
    const current = Number(byMonth.get(cursor) || 0);
    const previous = Number(byMonth.get(prior) || 0);
    if (!(previous > 0) || current >= previous) break;
    count += 1;
    cursor = prior;
  }

  return count;
}

export function silentMonthCount(lastSaleMonth, latestDataMonth) {
  if (!lastSaleMonth || !latestDataMonth || lastSaleMonth >= latestDataMonth) return 0;
  const gap = enumerateMonths(nextMonthKey(lastSaleMonth), latestDataMonth);
  return gap.length;
}

export function classifyCategoryStatus({
  yoyPercent = null,
  momPercent = null,
  silentMonths = 0,
  decliningMonths = 0,
  yearCount = 0,
  currentMonthAmount = 0,
  peakMonthAmount = 0,
  last30Amount = 0,
  sixMonthAverage = 0,
} = {}) {
  const current = Number(currentMonthAmount || 0);
  const peak = Number(peakMonthAmount || 0);
  const last30 = Number(last30Amount || 0);
  const sixMonthAvg = Number(sixMonthAverage || 0);
  const pacePercent = sixMonthAvg > 0 ? (last30 / sixMonthAvg) * 100 : null;
  if (current > 0 && peak > 0 && current >= peak) {
    return { status: "green", code: "record_month", label: "Record month" };
  }
  if (pacePercent != null && pacePercent >= 100) {
    return { status: "green", code: "on_pace", label: "On 6-month pace" };
  }
  if (silentMonths >= 2 && last30 <= 0) {
    return { status: "red", code: "silent", label: "No recent sales" };
  }
  if (pacePercent != null && pacePercent < 70) {
    return { status: "red", code: "behind_pace", label: "Behind 6-month pace" };
  }
  if (yoyPercent != null && yoyPercent <= -15 && (pacePercent == null || pacePercent < 100)) {
    return { status: "red", code: "yoy_down", label: "Down vs last year" };
  }
  if (decliningMonths >= 3 && (pacePercent == null || pacePercent < 100)) {
    return { status: "red", code: "streak_down", label: "Falling 3 months" };
  }
  if (momPercent != null && momPercent <= -15 && (pacePercent == null || pacePercent < 85)) {
    return { status: "red", code: "mom_down", label: "Latest month down" };
  }
  if (pacePercent != null && pacePercent < 85) {
    return { status: "orange", code: "soft_pace", label: "Soft vs 6-month pace" };
  }
  if ((yoyPercent != null && yoyPercent < -5) || (momPercent != null && momPercent < -5)) {
    return { status: "orange", code: "softening", label: "Softening" };
  }
  if ((yoyPercent != null && yoyPercent >= 5) || (momPercent != null && momPercent >= 5)) {
    return { status: "green", code: "growing", label: "Growing" };
  }
  if (yearCount < 2 && yoyPercent == null) {
    return { status: "neutral", code: "new", label: "New / limited history" };
  }
  return { status: "orange", code: "flat", label: "Flat" };
}

function buildYearSeries(byMonth, years, throughMonth) {
  const series = {};
  years.forEach((year) => {
    series[year] = sumMonths(byMonth, monthsInYearThrough(year, throughMonth));
  });
  return series;
}

function buildMonthSeries(byMonth, months) {
  const series = {};
  months.forEach((month) => {
    series[month] = Number(byMonth.get(month) || 0);
  });
  return series;
}

export function monthChangeTone(current, previous, hasPrevious = true) {
  if (!hasPrevious) return "";
  const now = Number(current || 0);
  const prior = Number(previous || 0);
  if (now > prior) return "up";
  if (now < prior) return "down";
  return "";
}

/**
 * Baseline for a yearly cell delta. The open year is YTD, so compare it to prior YTD
 * through the same month — not the full prior calendar year shown in yearValues.
 */
export function yearCellComparisonPrevious(row = {}, year = "", currentYear = "", years = [], index = 0) {
  if (String(year) === String(currentYear) && row.priorYtd != null && row.priorYtd !== "") {
    return Number(row.priorYtd || 0);
  }
  const previousYear = index > 0 ? years[index - 1] : "";
  return previousYear ? Number(row.yearValues?.[previousYear] || 0) : 0;
}

export function formatAvgPayingDays(value) {
  if (value == null || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString("en-SA", { maximumFractionDigits: 0 });
}

/** Attach sales-weighted avg paying days onto growth groups from a customer→days map. */
export function attachAvgPayingDaysToGrowthReport(report, sourceRows = [], customerDaysMap = null) {
  if (!report || !customerDaysMap || !(customerDaysMap instanceof Map) || !customerDaysMap.size) {
    return report;
  }
  const groupBy = report.filters?.groupBy || report.meta?.groupBy || "category";
  const weightByGroup = new Map();

  (sourceRows || []).forEach((row) => {
    const code = String(row.customer_code || "").trim().toUpperCase();
    if (!code) return;
    const days = customerDaysMap.get(code);
    if (days == null || !Number.isFinite(Number(days))) return;
    const sales = Math.abs(Number(row.sales_amount || 0));
    if (!(sales > 0.009)) return;
    const key = groupKeyForDimension(row, groupBy);
    if (!key) return;
    const entry = weightByGroup.get(key) || { weighted: 0, weight: 0 };
    entry.weighted += Number(days) * sales;
    entry.weight += sales;
    weightByGroup.set(key, entry);
  });

  function rowLookupKey(row = {}) {
    if (groupBy === "item") {
      return reportItemGroupKey({
        item_code: row.itemCode || row.item_code,
        item_name: row.itemName || row.item_name || row.label,
      });
    }
    if (groupBy === "customer" || groupBy === "customer_code") {
      return dimensionValue({
        customer_code: row.customerCode || row.customer_code,
        customer_name: row.customerName || row.customer_name || row.label,
      }, groupBy === "customer_code" ? "customer_code" : "customer");
    }
    if (groupBy === "salesman" || groupBy === "salesman_code" || groupBy === "salesman_name") {
      return dimensionValue({
        salesman_code: row.salesmanCode || row.salesman_code,
        salesman_name: row.salesmanName || row.salesman_name || row.label,
      }, groupBy);
    }
    return dimensionValue({ category: row.category || row.label }, "category");
  }

  function withDays(rows = []) {
    return (rows || []).map((row) => {
      const entry = weightByGroup.get(rowLookupKey(row))
        || weightByGroup.get(String(row.label || row.category || "").trim())
        || null;
      const avgDaysToPay = entry && entry.weight > 0
        ? Math.round(entry.weighted / entry.weight)
        : (row.avgDaysToPay ?? null);
      return { ...row, avgDaysToPay };
    });
  }

  const groups = withDays(report.groups || report.categories || []);
  const next = {
    ...report,
    groups,
    categories: groups,
  };
  if (report.measures?.sales) {
    next.measures = {
      ...report.measures,
      sales: {
        ...report.measures.sales,
        groups: withDays(report.measures.sales.groups || report.measures.sales.categories || []),
        categories: withDays(report.measures.sales.categories || report.measures.sales.groups || []),
      },
    };
  }
  if (report.measures?.profit) {
    next.measures = {
      ...next.measures,
      profit: {
        ...report.measures.profit,
        groups: withDays(report.measures.profit.groups || report.measures.profit.categories || []),
        categories: withDays(report.measures.profit.categories || report.measures.profit.groups || []),
      },
    };
  }
  return next;
}

export function formatContributionPercent(value) {
  if (value == null || !Number.isFinite(Number(value)) || Number(value) === 0) return "—";
  return `${Math.round(Number(value))}%`;
}

export function formatSharePointDelta(current, previous, hasPrevious = true) {
  if (!hasPrevious) return "";
  const delta = Number(current || 0) - Number(previous || 0);
  if (!Number.isFinite(delta)) return "";
  const rounded = Math.round(delta);
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded}pp`;
}

export function buildContributionGridRows(rows = [], periods = [], valuesOf = (row) => row?.monthValues) {
  const columnTotals = (periods || []).map((period) => (
    (rows || []).reduce((sum, row) => sum + Number((valuesOf(row) || {})[period] || 0), 0)
  ));
  const grandTotal = columnTotals.reduce((sum, value) => sum + value, 0);
  return (rows || []).map((row) => {
    const source = valuesOf(row) || {};
    const contributionValues = {};
    let windowAmount = 0;
    (periods || []).forEach((period, index) => {
      const amount = Number(source[period] || 0);
      windowAmount += amount;
      const total = Number(columnTotals[index] || 0);
      contributionValues[period] = total ? (amount / total) * 100 : 0;
    });
    return {
      ...row,
      contributionValues,
      windowShare: grandTotal ? (windowAmount / grandTotal) * 100 : 0,
    };
  });
}

export function periodGridTotals(rows = [], periods = [], valuesOf = (row) => row?.monthValues) {
  const rowTotals = (rows || []).map((row) => {
    const values = valuesOf(row) || {};
    return (periods || []).reduce((sum, period) => sum + Number(values[period] || 0), 0);
  });
  const columnTotals = (periods || []).map((period) => (
    (rows || []).reduce((sum, row) => sum + Number((valuesOf(row) || {})[period] || 0), 0)
  ));
  const grandTotal = columnTotals.reduce((sum, value) => sum + value, 0);
  return { rowTotals, columnTotals, grandTotal };
}

export function monthGridTotals(rows = [], months = []) {
  return periodGridTotals(rows, months, (row) => row?.monthValues);
}

export function quarterGridTotals(rows = [], quarters = []) {
  return periodGridTotals(rows, quarters, (row) => row?.quarterValues);
}

export function yearGridTotals(rows = [], years = []) {
  return periodGridTotals(rows, years, (row) => row?.yearValues);
}

export function selectRecentGrowthMonths({ firstMonth = "", lastDataMonth = "", asOfMonth = "" } = {}) {
  const end = [lastDataMonth, asOfMonth]
    .filter((month) => /^\d{4}-\d{2}$/.test(month))
    .sort()
    .at(-1) || "";
  if (!end) return [];
  const startBound = firstMonth && firstMonth < end ? firstMonth : end;
  const history = enumerateMonths(startBound, end);
  const start = history.slice(-12)[0] || end;
  return enumerateMonths(start, end);
}

export function buildCategoryGrowthReport(acc, { asOfDate = "" } = {}) {
  const lastDate = acc.lastDate || "";
  const firstDate = acc.firstDate || "";
  const lastDataMonth = lastDate ? lastDate.slice(0, 7) : "";
  const firstMonth = firstDate ? firstDate.slice(0, 7) : "";
  const asOfMonth = /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate.slice(0, 7) : lastDataMonth;
  const latestMonthIsPartial = Boolean(asOfMonth && lastDataMonth && lastDataMonth === asOfMonth);
  const latestCompleteMonth = latestMonthIsPartial ? previousMonthKey(lastDataMonth) : lastDataMonth;
  const priorCompleteMonth = previousMonthKey(latestCompleteMonth);
  const latestYear = lastDataMonth ? lastDataMonth.slice(0, 4) : "";
  const firstYear = firstMonth ? firstMonth.slice(0, 4) : "";
  const years = enumerateYears(firstYear, latestYear);
  const currentMonth = asOfMonth || lastDataMonth;
  const recentMonths = selectRecentGrowthMonths({
    firstMonth,
    lastDataMonth,
    asOfMonth: currentMonth,
  });
  const currentQuarter = quarterKeyFromMonthKey(currentMonth);
  const recentQuarters = selectRecentGrowthQuarters({
    firstMonth,
    lastDataMonth,
    asOfMonth: currentMonth,
  });
  const monthValueKeys = recentMonths[0]
    ? [previousMonthKey(recentMonths[0]), ...recentMonths].filter(Boolean)
    : recentMonths;
  const quarterValueKeys = recentQuarters[0]
    ? [previousQuarterKey(recentQuarters[0]), ...recentQuarters].filter(Boolean)
    : recentQuarters;

  const lifetimeTotal = sumMonths(acc.companyByMonth, enumerateMonths(firstMonth, lastDataMonth));
  const currentYtdMonths = latestYear ? monthsInYearThrough(latestYear, lastDataMonth) : [];
  const priorYear = latestYear ? String(Number(latestYear) - 1) : "";
  const priorYtdMonths = priorYear ? monthsInYearThrough(priorYear, `${priorYear}-${lastDataMonth.slice(5, 7)}`) : [];

  const categories = [...acc.byGroup.values()].map((entry) => {
    const lifetime = sumMonths(entry.byMonth, enumerateMonths(entry.firstDate.slice(0, 7), lastDataMonth));
    const yearValues = buildYearSeries(entry.byMonth, years, lastDataMonth);
    const monthValues = buildMonthSeries(entry.byMonth, monthValueKeys);
    const quarterValues = buildQuarterSeries(entry.byMonth, quarterValueKeys, currentMonth);
    const currentYtd = sumMonths(entry.byMonth, currentYtdMonths);
    const priorYtd = sumMonths(entry.byMonth, priorYtdMonths);
    const latestMonthAmount = Number(entry.byMonth.get(latestCompleteMonth) || 0);
    const priorMonthAmount = Number(entry.byMonth.get(priorCompleteMonth) || 0);
    const currentMonthAmount = Number(entry.byMonth.get(currentMonth) || 0);
    const peakMonthAmount = Math.max(0, ...[...entry.byMonth.values()].map((value) => Number(value || 0)));
    const yoyPercent = growthPercent(currentYtd, priorYtd);
    const momPercent = growthPercent(latestMonthAmount, priorMonthAmount);
    const statusMomPercent = currentMonthAmount > 0
      ? growthPercent(currentMonthAmount, latestMonthAmount > 0 ? latestMonthAmount : priorMonthAmount)
      : momPercent;
    const recoveredThisMonth = currentMonthAmount > 0 && currentMonthAmount >= Math.max(latestMonthAmount, priorMonthAmount);
    const last30Amount = lastThirtyDayAmount(entry.byMonth, asOfDate || lastDate);
    const sixMonthAverage = lastSixMonthAverage(entry.byMonth, asOfDate || lastDate);
    const firstFullYear = years.find((year) => yearValues[year] > 0) || "";
    const lastFullYear = latestMonthIsPartial
      ? years.filter((year) => year < latestYear && yearValues[year] > 0).at(-1) || ""
      : years.filter((year) => yearValues[year] > 0).at(-1) || "";
    const cagrPeriods = firstFullYear && lastFullYear
      ? Number(lastFullYear) - Number(firstFullYear)
      : 0;
    const lastSaleMonth = entry.lastDate.slice(0, 7);
    const status = classifyCategoryStatus({
      yoyPercent,
      momPercent: statusMomPercent,
      silentMonths: silentMonthCount(lastSaleMonth, lastDataMonth),
      decliningMonths: recoveredThisMonth ? 0 : consecutiveDecliningMonths(entry.byMonth, latestCompleteMonth),
      yearCount: years.filter((year) => yearValues[year] > 0).length,
      currentMonthAmount,
      peakMonthAmount,
      last30Amount,
      sixMonthAverage,
    });

    return {
      label: entry.label || entry.category,
      category: entry.label || entry.category,
      firstDate: entry.firstDate,
      lastDate: entry.lastDate,
      lifetime,
      sharePercent: lifetimeTotal > 0 ? (lifetime / lifetimeTotal) * 100 : 0,
      currentYtd,
      priorYtd,
      yoyPercent,
      latestMonth: latestCompleteMonth,
      latestMonthAmount,
      priorMonthAmount,
      momPercent,
      cagrPercent: cagrPercent(
        firstFullYear ? yearValues[firstFullYear] : 0,
        lastFullYear ? yearValues[lastFullYear] : 0,
        cagrPeriods,
      ),
      yearValues,
      monthValues,
      quarterValues,
      status: status.status,
      statusCode: status.code,
      statusLabel: status.label,
    };
  }).sort((left, right) => {
    if (right.lifetime !== left.lifetime) return right.lifetime - left.lifetime;
    return left.category.localeCompare(right.category);
  });

  const alerts = categories
    .filter((row) => row.status === "red")
    .map((row) => ({
      code: `category-${row.statusCode}-${row.category}`,
      severity: "red",
      title: row.label || row.category,
      detail: `${row.statusLabel}. Lifetime ${formatMoneyAmount(row.lifetime)}, YTD ${formatGrowthPercent(row.yoyPercent)} vs last year.`,
    }));

  const growing = categories.filter((row) => row.status === "green").length;
  const declining = categories.filter((row) => row.status === "red").length;

  return {
    firstDate,
    lastDate,
    years,
    recentMonths,
    currentMonth,
    recentQuarters,
    currentQuarter,
    latestCompleteMonth,
    latestMonthIsPartial,
    lifetimeTotal,
    currentYtd: sumMonths(acc.companyByMonth, currentYtdMonths),
    priorYtd: sumMonths(acc.companyByMonth, priorYtdMonths),
    yoyPercent: growthPercent(
      sumMonths(acc.companyByMonth, currentYtdMonths),
      sumMonths(acc.companyByMonth, priorYtdMonths),
    ),
    groups: categories,
    categories,
    alerts,
    meta: {
      rowCount: acc.rowCount,
      sourceRowCount: acc.sourceRowCount,
      categoryCount: categories.length,
      groupCount: categories.length,
      growingCount: growing,
      decliningCount: declining,
      warningCount: categories.filter((row) => row.status === "orange").length,
      asOfDate: asOfDate || lastDate,
    },
  };
}
