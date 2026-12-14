/**
 * Local-item repeat order suggestions (excludes building material).
 *
 * Per city (Riyadh, Dammam, Jeddah):
 * Average monthly sales = max(
 *   last 7 days qty × 4,
 *   last 15 days qty × 2,
 *   last 30 days qty,
 *   highest calendar-month qty in the last 12 months
 * )
 * Suggest reorder when that city's EOD stock falls below that average
 * (target cover = 1 month). City sales come from voucher_type city tokens.
 * Riyadh stock = warehouse + Store/Dukan. Dammam / Jeddah are warehouse only.
 */

import { monthKeyFromDateKey, salesDateKey } from "./categoryGrowth.js";
import { eodCityLabel, isEodStockSectionLabel, normalizeEodCity, roundEodQty } from "./eodStock.js";
import { isLocalProductItemCode } from "./expectedStockedSales.js";
import { preferItemDisplayName, normalizeReportItemCode } from "./itemReportIdentity.js";
import { isBuildingMaterialItem } from "./pricePayload.js";
import { isReturnsAboveSalesReturn } from "./returnsAboveSales.js";
import { addKsaCalendarDays, getKsaDateString } from "./workdayActivity.js";

export const LOCAL_REPEAT_ORDER_COVER_MONTHS = 1;
export const LOCAL_REPEAT_ORDER_LOOKBACK_DAYS = 365;
export const LOCAL_REPEAT_ORDER_CITIES = ["riyadh", "dammam", "jeddah"];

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
  "city",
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

export function localRepeatCityLabel(city) {
  return eodCityLabel(city) || String(city || "").trim();
}

export function localRepeatSalesCity(row = {}) {
  return normalizeEodCity(row?.voucher_type || row?.voucherType || "");
}

/** Local catalogue codes only (non-A0). Building material, discontinued, and Tally section titles are out. */
export function isLocalRepeatOrderCandidate({
  itemCode = "",
  itemName = "",
  category = "",
  discontinuedCodes = null,
} = {}) {
  const code = normalizeLocalRepeatItemCode(itemCode);
  if (!code || !isLocalProductItemCode(code)) return false;
  if (isEodStockSectionLabel(code) || isEodStockSectionLabel(itemName)) return false;
  if (discontinuedCodes instanceof Set && discontinuedCodes.has(code)) return false;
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

function emptySalesBucket(itemCode = "") {
  return {
    itemCode,
    itemName: "",
    category: "",
    qty7: 0,
    qty15: 0,
    qty30: 0,
    monthQty: new Map(),
  };
}

/**
 * Aggregate trailing sales qty windows and peak calendar month per item×city.
 * Key = `${itemCode}|${city}`
 */
export function aggregateLocalRepeatSalesByCity(saleRows = [], windows = {}, {
  discontinuedCodes = null,
} = {}) {
  const {
    toDate = "",
    from7 = "",
    from15 = "",
    from30 = "",
    from12m = "",
  } = windows || {};
  const byKey = new Map();

  function ensure(code, city) {
    const key = `${code}|${city}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = { ...emptySalesBucket(code), city, key };
      byKey.set(key, entry);
    }
    return entry;
  }

  (saleRows || []).forEach((row) => {
    const code = normalizeLocalRepeatItemCode(row?.item_code || row?.itemCode);
    const itemName = String(row?.item_name || row?.itemName || "").trim();
    const category = String(row?.category || "").trim();
    if (!isLocalRepeatOrderCandidate({ itemCode: code, itemName, category, discontinuedCodes })) return;
    const city = localRepeatSalesCity(row);
    if (!LOCAL_REPEAT_ORDER_CITIES.includes(city)) return;
    const date = salesDateKey(row?.transaction_date || row?.date);
    if (!date || (from12m && date < from12m) || (toDate && date > toDate)) return;
    const qty = localRepeatSaleQty(row);
    if (!qty) return;
    const entry = ensure(code, city);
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

  byKey.forEach((entry) => {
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

  return byKey;
}

/**
 * City stock map from EOD rows.
 * Riyadh = warehouse + Store/Dukan. Dammam / Jeddah = that city only.
 * Key = `${itemCode}|${city}`
 */
export function cityStockByItemFromEodRows(stockRows = []) {
  const byKey = new Map();

  function touch(code, city, qty, meta = {}) {
    if (!LOCAL_REPEAT_ORDER_CITIES.includes(city)) return;
    const amount = Math.max(0, roundQty(qty));
    const key = `${code}|${city}`;
    const existing = byKey.get(key) || {
      itemCode: code,
      city,
      itemName: "",
      category: "",
      unit: "",
      stockQty: 0,
      warehouseQty: 0,
      storeQty: 0,
    };
    existing.stockQty = roundQty(existing.stockQty + amount);
    if (city === "riyadh") {
      if (meta.part === "warehouse") {
        existing.warehouseQty = roundQty(existing.warehouseQty + amount);
      } else if (meta.part === "store") {
        existing.storeQty = roundQty(existing.storeQty + amount);
      }
    }
    existing.itemName = preferItemDisplayName(existing.itemName, meta.itemName || "", code)
      || existing.itemName;
    if (meta.category && !existing.category) existing.category = meta.category;
    if (meta.unit && !existing.unit) existing.unit = meta.unit;
    byKey.set(key, existing);
  }

  (stockRows || []).forEach((row) => {
    const code = normalizeLocalRepeatItemCode(row?.itemCode || row?.item_code);
    const itemName = String(row?.itemName || row?.item_name || "").trim();
    const category = String(row?.category || "").trim();
    if (!code) return;
    if (isEodStockSectionLabel(code) || isEodStockSectionLabel(itemName)) return;
    const cities = row?.cities && typeof row.cities === "object" ? row.cities : {};
    const unit = String(row?.unit || "").trim();
    const meta = { itemName, category, unit };
    const riyadh = Math.max(0, roundQty(cities?.riyadh?.qty ?? row?.riyadh ?? 0));
    const dammam = Math.max(0, roundQty(cities?.dammam?.qty ?? row?.dammam ?? 0));
    const jeddah = Math.max(0, roundQty(cities?.jeddah?.qty ?? row?.jeddah ?? 0));
    const store = Math.max(0, roundQty(cities?.store?.qty ?? row?.store ?? 0));
    touch(code, "riyadh", riyadh, { ...meta, part: "warehouse" });
    touch(code, "riyadh", store, { ...meta, part: "store" });
    touch(code, "dammam", dammam, meta);
    touch(code, "jeddah", jeddah, meta);
  });

  return byKey;
}

/** @deprecated Use cityStockByItemFromEodRows. Kept for older imports. */
export function countryStockByItemFromEodRows(stockRows = []) {
  const byCode = new Map();
  cityStockByItemFromEodRows(stockRows).forEach((entry) => {
    const existing = byCode.get(entry.itemCode) || {
      itemCode: entry.itemCode,
      itemName: "",
      category: "",
      unit: "",
      stockQty: 0,
    };
    existing.stockQty = roundQty(existing.stockQty + Number(entry.stockQty || 0));
    existing.itemName = preferItemDisplayName(existing.itemName, entry.itemName, entry.itemCode)
      || existing.itemName;
    if (entry.category && !existing.category) existing.category = entry.category;
    if (entry.unit && !existing.unit) existing.unit = entry.unit;
    byCode.set(entry.itemCode, existing);
  });
  return byCode;
}

/** @deprecated Use aggregateLocalRepeatSalesByCity. */
export function aggregateLocalRepeatSales(saleRows = [], windows = {}) {
  const byCode = new Map();
  aggregateLocalRepeatSalesByCity(saleRows, windows).forEach((entry) => {
    const existing = byCode.get(entry.itemCode) || emptySalesBucket(entry.itemCode);
    existing.itemName = preferItemDisplayName(existing.itemName, entry.itemName, entry.itemCode)
      || existing.itemName;
    if (entry.category && !existing.category) existing.category = entry.category;
    existing.qty7 = roundQty(existing.qty7 + entry.qty7);
    existing.qty15 = roundQty(existing.qty15 + entry.qty15);
    existing.qty30 = roundQty(existing.qty30 + entry.qty30);
    existing.peakMonth12m = roundQty(Math.max(existing.peakMonth12m || 0, entry.peakMonth12m || 0));
    byCode.set(entry.itemCode, existing);
  });
  return byCode;
}

function buildRowFromParts({
  code,
  city,
  sales,
  stock,
  categoryByCode,
  includeOk,
  discontinuedCodes = null,
}) {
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
  if (!isLocalRepeatOrderCandidate({
    itemCode: code,
    itemName,
    category,
    discontinuedCodes,
  })) return null;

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
  if (!(average.averageMonthly > 0)) return null;

  const needsReorder = localRepeatNeedsReorder(stockQty, average.averageMonthly);
  if (!includeOk && !needsReorder) return null;

  return {
    key: `${code}|${city}`,
    city,
    cityLabel: localRepeatCityLabel(city),
    itemCode: code,
    itemName,
    category,
    unit: String(stock?.unit || "").trim(),
    warehouseQty: roundQty(Math.max(0, stock?.warehouseQty || 0)),
    storeQty: roundQty(Math.max(0, stock?.storeQty || 0)),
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
    suggestedQty: localRepeatSuggestedQty(stockQty, average.averageMonthly),
    needsReorder,
  };
}

/**
 * Build city-wise repeat-order rows. By default only lines that need a reorder.
 * Pass includeOk=true to also keep covered city lines with average > 0.
 */
export function buildLocalRepeatOrderReport({
  stockRows = [],
  saleRows = [],
  categoryByCode = null,
  discontinuedCodes = null,
  now = new Date(),
  stockDate = "",
  fileName = "",
  includeOk = false,
  city = "",
} = {}) {
  const windows = resolveLocalRepeatOrderWindows({ now });
  const discontinued = discontinuedCodes instanceof Set
    ? discontinuedCodes
    : null;
  const salesByKey = aggregateLocalRepeatSalesByCity(saleRows, windows, {
    discontinuedCodes: discontinued,
  });
  const stockByKey = cityStockByItemFromEodRows(stockRows);
  const keys = new Set([...salesByKey.keys(), ...stockByKey.keys()]);
  const cityFilter = String(city || "").trim().toLowerCase();
  const rows = [];

  keys.forEach((key) => {
    const [code, rowCity] = String(key).split("|");
    if (!code || !LOCAL_REPEAT_ORDER_CITIES.includes(rowCity)) return;
    if (cityFilter && cityFilter !== rowCity) return;
    if (discontinued && discontinued.has(normalizeLocalRepeatItemCode(code))) return;
    const built = buildRowFromParts({
      code,
      city: rowCity,
      sales: salesByKey.get(key),
      stock: stockByKey.get(key),
      categoryByCode,
      includeOk,
      discontinuedCodes: discontinued,
    });
    if (built) rows.push(built);
  });

  rows.sort((a, b) => {
    if (a.needsReorder !== b.needsReorder) return a.needsReorder ? -1 : 1;
    if (b.suggestedQty !== a.suggestedQty) return b.suggestedQty - a.suggestedQty;
    if (a.city !== b.city) return a.city.localeCompare(b.city);
    return a.itemCode.localeCompare(b.itemCode);
  });

  const byCity = {};
  LOCAL_REPEAT_ORDER_CITIES.forEach((cityKey) => {
    const cityRows = rows.filter((row) => row.city === cityKey);
    const reorderRows = cityRows.filter((row) => row.needsReorder);
    byCity[cityKey] = {
      city: cityKey,
      cityLabel: localRepeatCityLabel(cityKey),
      rows: cityRows,
      summary: {
        itemCount: cityRows.length,
        reorderCount: reorderRows.length,
        suggestedQtyTotal: roundQty(
          reorderRows.reduce((sum, row) => sum + Number(row.suggestedQty || 0), 0),
        ),
        okCount: cityRows.length - reorderRows.length,
      },
    };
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
    cities: LOCAL_REPEAT_ORDER_CITIES,
    byCity,
    summary: {
      itemCount: rows.length,
      reorderCount: reorderRows.length,
      suggestedQtyTotal,
      okCount: rows.length - reorderRows.length,
      byCity: Object.fromEntries(
        LOCAL_REPEAT_ORDER_CITIES.map((cityKey) => [
          cityKey,
          byCity[cityKey].summary,
        ]),
      ),
    },
    rows,
  };
}
