/**
 * Local-item repeat order suggestions (excludes building material).
 *
 * Average monthly sales = max(
 *   last 7 days qty × 4,
 *   last 15 days qty × 2,
 *   last 30 days qty,
 *   highest calendar-month qty in the last 12 months
 * )
 * Suggest reorder when countrywide EOD stock falls below that average
 * (target cover = 1 month).
 */

import { monthKeyFromDateKey, salesDateKey } from "./categoryGrowth.js";
import { isEodStockSectionLabel, roundEodQty } from "./eodStock.js";
import { isLocalProductItemCode } from "./expectedStockedSales.js";
import { preferItemDisplayName, normalizeReportItemCode } from "./itemReportIdentity.js";
import { isBuildingMaterialItem } from "./pricePayload.js";
import { isReturnsAboveSalesReturn } from "./returnsAboveSales.js";
import { addKsaCalendarDays, getKsaDateString } from "./workdayActivity.js";

export const LOCAL_REPEAT_ORDER_COVER_MONTHS = 1;
export const LOCAL_REPEAT_ORDER_LOOKBACK_DAYS = 365;
export const LOCAL_REPEAT_ORDER_SALES_SELECT = [
  "item_code",
  "item_name",
  "category",
  "quantity",
  "sales_amount",
  "transaction_date",
  "voucher_type",
].join(",");

export const LOCAL_REPEAT_ORDER_FILTER_KEYS = [
  "itemCode",
  "itemName",
  "category",
  "qty7",
  "qty15",
  "qty30",
  "marker7",
  "marker15",
  "marker30",
  "peakMonth12m",
  "averageMonthly",
  "averageSource",
  "stockQty",
  "coverMonths",
  "suggestedQty",
];

function roundQty(value) {
  return roundEodQty(value);
}

export function normalizeLocalRepeatItemCode(value) {
  return normalizeReportItemCode(value);
}

/** Local catalogue codes only (non-A0). Building material and Tally section titles are out. */
export function isLocalRepeatOrderCandidate({
  itemCode = "",
  itemName = "",
  category = "",
} = {}) {
  const code = normalizeLocalRepeatItemCode(itemCode);
  if (!code || !isLocalProductItemCode(code)) return false;
  if (isEodStockSectionLabel(code) || isEodStockSectionLabel(itemName)) return false;
  return !isBuildingMaterialItem({
    item_code: code,
    item_name: itemName,
    category,
  });
}

/** Signed sales qty: ordinary sales add qty; credit notes / returns subtract abs(qty). */
export function localRepeatSaleQty(row = {}) {
  const qty = Number(row?.quantity);
  if (!Number.isFinite(qty) || qty === 0) return 0;
  if (isReturnsAboveSalesReturn(row)) return -Math.abs(qty);
  return qty;
}

export function resolveLocalRepeatOrderWindows({ now = new Date() } = {}) {
  const toDate = getKsaDateString(now);
  const from7 = addKsaCalendarDays(toDate, -6);
  const from15 = addKsaCalendarDays(toDate, -14);
  const from30 = addKsaCalendarDays(toDate, -29);
  const from12m = addKsaCalendarDays(toDate, -(LOCAL_REPEAT_ORDER_LOOKBACK_DAYS - 1));
  return {
    toDate,
    from7,
    from15,
    from30,
    from12m,
    days7: 7,
    days15: 15,
    days30: 30,
    days12m: LOCAL_REPEAT_ORDER_LOOKBACK_DAYS,
  };
}

/**
 * Average monthly demand markers and the winning source.
 * Available markers only — zeros do not invent demand when nothing sold.
 */
export function resolveLocalRepeatAverageMonthly({
  qty7 = 0,
  qty15 = 0,
  qty30 = 0,
  peakMonth12m = 0,
} = {}) {
  const marker7 = roundQty(Math.max(0, Number(qty7) || 0) * 4);
  const marker15 = roundQty(Math.max(0, Number(qty15) || 0) * 2);
  const marker30 = roundQty(Math.max(0, Number(qty30) || 0));
  const peak = roundQty(Math.max(0, Number(peakMonth12m) || 0));
  const candidates = [
    { source: "7d_x4", value: marker7 },
    { source: "15d_x2", value: marker15 },
    { source: "30d", value: marker30 },
    { source: "12m_peak_month", value: peak },
  ];
  let winner = candidates[0];
  for (const candidate of candidates) {
    if (candidate.value > winner.value) winner = candidate;
  }
  return {
    marker7,
    marker15,
    marker30,
    peakMonth12m: peak,
    averageMonthly: winner.value,
    averageSource: winner.value > 0 ? winner.source : "",
  };
}

export function localRepeatCoverMonths(stockQty, averageMonthly) {
  const stock = roundQty(Math.max(0, Number(stockQty) || 0));
  const average = roundQty(Math.max(0, Number(averageMonthly) || 0));
  if (!(average > 0)) return null;
  return roundQty(stock / average);
}

export function localRepeatNeedsReorder(stockQty, averageMonthly) {
  const average = roundQty(Math.max(0, Number(averageMonthly) || 0));
  if (!(average > 0)) return false;
  const stock = roundQty(Math.max(0, Number(stockQty) || 0));
  return stock < average;
}

/** Units to buy so stock reaches at least one month of average sales. */
export function localRepeatSuggestedQty(stockQty, averageMonthly) {
  if (!localRepeatNeedsReorder(stockQty, averageMonthly)) return 0;
  const average = roundQty(Math.max(0, Number(averageMonthly) || 0));
  const stock = roundQty(Math.max(0, Number(stockQty) || 0));
  const shortfall = average - stock;
  if (!(shortfall > 0)) return 0;
  return Math.ceil(shortfall - 1e-9);
}

export function localRepeatAverageSourceLabel(source) {
  const key = String(source || "").trim();
  if (key === "7d_x4") return "7d × 4";
  if (key === "15d_x2") return "15d × 2";
  if (key === "30d") return "30d";
  if (key === "12m_peak_month") return "12m peak month";
  return "";
}

/**
 * Aggregate trailing sales qty windows and peak calendar month for each local item.
 */
export function aggregateLocalRepeatSales(saleRows = [], windows = {}) {
  const {
    toDate = "",
    from7 = "",
    from15 = "",
    from30 = "",
    from12m = "",
  } = windows || {};
  const byCode = new Map();

  function ensure(code) {
    let entry = byCode.get(code);
    if (!entry) {
      entry = {
        itemCode: code,
        itemName: "",
        category: "",
        qty7: 0,
        qty15: 0,
        qty30: 0,
        monthQty: new Map(),
      };
      byCode.set(code, entry);
    }
    return entry;
  }

  (saleRows || []).forEach((row) => {
    const code = normalizeLocalRepeatItemCode(row?.item_code || row?.itemCode);
    const itemName = String(row?.item_name || row?.itemName || "").trim();
    const category = String(row?.category || "").trim();
    if (!isLocalRepeatOrderCandidate({ itemCode: code, itemName, category })) return;
    const date = salesDateKey(row?.transaction_date || row?.date);
    if (!date || (from12m && date < from12m) || (toDate && date > toDate)) return;
    const qty = localRepeatSaleQty(row);
    if (!qty) return;
    const entry = ensure(code);
    entry.itemName = preferItemDisplayName(entry.itemName, itemName, code) || entry.itemName;
    if (category && !entry.category) entry.category = category;
    if (!from7 || date >= from7) entry.qty7 = roundQty(entry.qty7 + qty);
    if (!from15 || date >= from15) entry.qty15 = roundQty(entry.qty15 + qty);
    if (!from30 || date >= from30) entry.qty30 = roundQty(entry.qty30 + qty);
    const month = monthKeyFromDateKey(date);
    if (month) {
      entry.monthQty.set(month, roundQty((entry.monthQty.get(month) || 0) + qty));
    }
  });

  byCode.forEach((entry) => {
    let peak = 0;
    entry.monthQty.forEach((qty) => {
      if (qty > peak) peak = qty;
    });
    entry.peakMonth12m = roundQty(Math.max(0, peak));
    entry.qty7 = roundQty(Math.max(0, entry.qty7));
    entry.qty15 = roundQty(Math.max(0, entry.qty15));
    entry.qty30 = roundQty(Math.max(0, entry.qty30));
    delete entry.monthQty;
  });

  return byCode;
}

/**
 * Countrywide stock map from EOD rows (Riyadh+Store + Dammam + Jeddah).
 * Store is already folded into Riyadh in buildEodStockAvailability; here we sum
 * city columns from raw dataset rows the same way countryEodStockQty does after fold.
 */
export function countryStockByItemFromEodRows(stockRows = []) {
  const byCode = new Map();
  (stockRows || []).forEach((row) => {
    const code = normalizeLocalRepeatItemCode(row?.itemCode || row?.item_code);
    const itemName = String(row?.itemName || row?.item_name || "").trim();
    const category = String(row?.category || "").trim();
    if (!code) return;
    if (isEodStockSectionLabel(code) || isEodStockSectionLabel(itemName)) return;
    const cities = row?.cities && typeof row.cities === "object" ? row.cities : {};
    const riyadh = Math.max(0, roundQty(cities?.riyadh?.qty ?? row?.riyadh ?? 0));
    const dammam = Math.max(0, roundQty(cities?.dammam?.qty ?? row?.dammam ?? 0));
    const jeddah = Math.max(0, roundQty(cities?.jeddah?.qty ?? row?.jeddah ?? 0));
    const store = Math.max(0, roundQty(cities?.store?.qty ?? row?.store ?? 0));
    // Countrywide Available = Riyadh + Store + Dammam + Jeddah (Store is Riyadh-region).
    const stockQty = roundQty(riyadh + store + dammam + jeddah);
    const existing = byCode.get(code) || {
      itemCode: code,
      itemName: "",
      category: "",
      unit: "",
      stockQty: 0,
    };
    existing.stockQty = roundQty(existing.stockQty + stockQty);
    existing.itemName = preferItemDisplayName(existing.itemName, itemName, code) || existing.itemName;
    if (category && !existing.category) existing.category = category;
    const unit = String(row?.unit || "").trim();
    if (unit && !existing.unit) existing.unit = unit;
    byCode.set(code, existing);
  });
  return byCode;
}

/**
 * Build repeat-order rows. By default only lines that need a reorder.
 * Pass includeOk=true to also keep local non-BM items with average > 0 that are covered.
 */
export function buildLocalRepeatOrderReport({
  stockRows = [],
  saleRows = [],
  categoryByCode = null,
  now = new Date(),
  stockDate = "",
  fileName = "",
  includeOk = false,
} = {}) {
  const windows = resolveLocalRepeatOrderWindows({ now });
  const salesByCode = aggregateLocalRepeatSales(saleRows, windows);
  const stockByCode = countryStockByItemFromEodRows(stockRows);
  const codes = new Set([...salesByCode.keys(), ...stockByCode.keys()]);
  const rows = [];

  codes.forEach((code) => {
    const sales = salesByCode.get(code);
    const stock = stockByCode.get(code);
    const itemName = preferItemDisplayName(
      sales?.itemName || "",
      stock?.itemName || "",
      code,
    ) || code;
    const categoryFromMap = categoryByCode instanceof Map
      ? String(categoryByCode.get(code) || "").trim()
      : "";
    const category = String(
      sales?.category || stock?.category || categoryFromMap || "",
    ).trim();
    if (!isLocalRepeatOrderCandidate({ itemCode: code, itemName, category })) return;

    const stockQty = roundQty(Math.max(0, stock?.stockQty || 0));
    const qty7 = roundQty(Math.max(0, sales?.qty7 || 0));
    const qty15 = roundQty(Math.max(0, sales?.qty15 || 0));
    const qty30 = roundQty(Math.max(0, sales?.qty30 || 0));
    const peakMonth12m = roundQty(Math.max(0, sales?.peakMonth12m || 0));
    const average = resolveLocalRepeatAverageMonthly({
      qty7,
      qty15,
      qty30,
      peakMonth12m,
    });
    if (!(average.averageMonthly > 0)) return;

    const needsReorder = localRepeatNeedsReorder(stockQty, average.averageMonthly);
    if (!includeOk && !needsReorder) return;

    const suggestedQty = localRepeatSuggestedQty(stockQty, average.averageMonthly);
    rows.push({
      itemCode: code,
      itemName,
      category,
      unit: String(stock?.unit || "").trim(),
      qty7,
      qty15,
      qty30,
      marker7: average.marker7,
      marker15: average.marker15,
      marker30: average.marker30,
      peakMonth12m: average.peakMonth12m,
      averageMonthly: average.averageMonthly,
      averageSource: average.averageSource,
      averageSourceLabel: localRepeatAverageSourceLabel(average.averageSource),
      stockQty,
      coverMonths: localRepeatCoverMonths(stockQty, average.averageMonthly),
      suggestedQty,
      needsReorder,
    });
  });

  rows.sort((a, b) => {
    if (a.needsReorder !== b.needsReorder) return a.needsReorder ? -1 : 1;
    if (b.suggestedQty !== a.suggestedQty) return b.suggestedQty - a.suggestedQty;
    return a.itemCode.localeCompare(b.itemCode);
  });

  const reorderRows = rows.filter((row) => row.needsReorder);
  const suggestedQtyTotal = roundQty(
    reorderRows.reduce((sum, row) => sum + Number(row.suggestedQty || 0), 0),
  );

  return {
    asOfDate: windows.toDate,
    stockDate: String(stockDate || "").trim(),
    fileName: String(fileName || "").trim(),
    windows,
    coverMonthsTarget: LOCAL_REPEAT_ORDER_COVER_MONTHS,
    summary: {
      itemCount: rows.length,
      reorderCount: reorderRows.length,
      suggestedQtyTotal,
      okCount: rows.length - reorderRows.length,
    },
    rows,
  };
}
