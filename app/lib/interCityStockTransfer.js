import { isEodStockSectionLabel, normalizeEodCity, roundEodQty } from "./eodStock.js";
import { lookupMasterUnitConv, toMasterStockQty, unitSizeRank } from "./masterUnitQty.js";
import { isBuildingMaterialItem } from "./pricePayload.js";
import { isCatalogueProductCode } from "./productCatalogue.js";
import { isReturnsAboveSalesReturn } from "./returnsAboveSales.js";
import { addKsaCalendarDays, getKsaDateString, getKsaWeekdayIndexForDateString } from "./workdayActivity.js";

export const INTER_CITY_TRANSFER_CITIES = ["riyadh", "dammam", "jeddah"];
export const INTER_CITY_TRANSFER_COVER_DAYS = 15;
/** Jeddah has a bigger warehouse, so transfers into it cover more days. */
export const INTER_CITY_TRANSFER_JEDDAH_COVER_DAYS = 30;
/** Lookback for peak weekly sales (5 weeks). */
export const INTER_CITY_TRANSFER_SALES_DAYS = 35;
/** Items continuously available across all cities for more than this many months use the 2nd-highest week. */
export const INTER_CITY_TRANSFER_STEADY_STOCK_MONTHS = 6;
/** Rows whose Total CBM is above this always use the 2nd-highest week. */
export const INTER_CITY_TRANSFER_HIGH_CBM_LIMIT = 10;
/** Keep at least this many days of source-city sales stock before transferring. */
export const INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS = 30;
/** @deprecated Use INTER_CITY_TRANSFER_SALES_DAYS. Kept so older imports do not break. */
export const INTER_CITY_TRANSFER_SALES_MONTHS = 1;
/** Minimum destination stock (cartons/units) every destination warehouse should hold. */
export const INTER_CITY_TRANSFER_DEST_MIN_QTY = 5;
/** @deprecated Alias kept for older callers; minimum 5 applies to every destination. */
export const INTER_CITY_TRANSFER_UNSOLD_MIN_QTY = INTER_CITY_TRANSFER_DEST_MIN_QTY;
/** Transfers out of any warehouse city (Riyadh, Dammam, Jeddah) always leave at least this many master units at the source. */
export const INTER_CITY_TRANSFER_SOURCE_MIN_QTY = 5;
/** @deprecated Alias kept for older callers; every warehouse city keeps at least 5. */
export const INTER_CITY_TRANSFER_RIYADH_MIN_QTY = INTER_CITY_TRANSFER_SOURCE_MIN_QTY;
export const INTER_CITY_TRANSFER_DIRECTIONS = {
  riyadhToDammam: { key: "riyadhToDammam", source: "riyadh", destination: "dammam", label: "Riyadh → Dammam" },
  dammamToRiyadh: { key: "dammamToRiyadh", source: "dammam", destination: "riyadh", label: "Dammam → Riyadh" },
  riyadhToJeddah: { key: "riyadhToJeddah", source: "riyadh", destination: "jeddah", label: "Riyadh → Jeddah" },
  jeddahToRiyadh: { key: "jeddahToRiyadh", source: "jeddah", destination: "riyadh", label: "Jeddah → Riyadh" },
  dammamToJeddah: { key: "dammamToJeddah", source: "dammam", destination: "jeddah", label: "Dammam → Jeddah" },
  jeddahToDammam: { key: "jeddahToDammam", source: "jeddah", destination: "dammam", label: "Jeddah → Dammam" },
  storeToRiyadh: { key: "storeToRiyadh", source: "store", destination: "riyadh", label: "Store → Riyadh" },
};
export const INTER_CITY_TRANSFER_DIRECTION_KEYS = Object.keys(INTER_CITY_TRANSFER_DIRECTIONS);

const CITY_LABELS = {
  riyadh: "Riyadh",
  dammam: "Dammam",
  jeddah: "Jeddah",
  store: "Store",
};

/** Days of destination sales a transfer into this city should cover. */
export function interCityCoverDays(destinationCity = "") {
  return destinationCity === "jeddah"
    ? INTER_CITY_TRANSFER_JEDDAH_COVER_DAYS
    : INTER_CITY_TRANSFER_COVER_DAYS;
}

/** Warehouse Riyadh qty only (excludes Store/Dukan). */
export function interCityRiyadhWarehouseQty(row = {}) {
  return roundEodQty(row?.cities?.riyadh?.qty ?? row?.riyadh ?? 0);
}

/** Store / Dukan qty. */
export function interCityStoreQty(row = {}) {
  return roundEodQty(row?.cities?.store?.qty ?? row?.store ?? 0);
}

/** Jeddah warehouse qty. */
export function interCityJeddahQty(row = {}) {
  return roundEodQty(row?.cities?.jeddah?.qty ?? row?.jeddah ?? 0);
}

/** Dammam warehouse qty. */
export function interCityDammamQty(row = {}) {
  return roundEodQty(row?.cities?.dammam?.qty ?? row?.dammam ?? 0);
}

/**
 * Qty used for a transfer location.
 * City↔city Riyadh uses warehouse + store; Store → Riyadh uses warehouse only.
 */
export function interCityLocationQty(row = {}, city = "") {
  if (city === "riyadh") return interCityRiyadhRegionQty(row);
  if (city === "store") return interCityStoreQty(row);
  if (city === "dammam") return interCityDammamQty(row);
  if (city === "jeddah") return interCityJeddahQty(row);
  return 0;
}

/** Riyadh region for city-vs-city compare = warehouse + store. */
export function interCityRiyadhRegionQty(row = {}) {
  return roundEodQty(interCityRiyadhWarehouseQty(row) + interCityStoreQty(row));
}

export function interCityTransferCityLabel(city) {
  return CITY_LABELS[city] || String(city || "").trim();
}

/**
 * Jeddah stock is on the snapshot when the upload named Jeddah, or any catalogue
 * row already has Jeddah qty. A missing upload still allows inbound lists
 * (Riyadh/Dammam → Jeddah) by treating Jeddah qty as 0 for a new warehouse.
 * Outbound Jeddah lists stay empty until Jeddah stock is actually uploaded.
 */
export function interCityJeddahStockReady({ citiesPresent = [], coverage = null } = {}) {
  const present = (Array.isArray(citiesPresent) ? citiesPresent : [])
    .map((city) => String(city || "").trim().toLowerCase());
  if (present.includes("jeddah")) return true;
  return Number(coverage?.jeddahItems || 0) > 0;
}

export function isInterCityJeddahOutboundDirection(key) {
  const direction = INTER_CITY_TRANSFER_DIRECTIONS[key];
  return Boolean(direction && direction.source === "jeddah");
}

export function normalizeInterCityItemCode(value) {
  return String(value || "").trim().toUpperCase();
}

/**
 * Import catalogue codes for transfer suggestions (A004101, A005215/1).
 * Local / non-import series (LP*, B…, word codes) are out of scope.
 */
export function isInterCityImportItemCode(value) {
  const code = normalizeInterCityItemCode(value);
  return isCatalogueProductCode(code) && code.startsWith("A0");
}

/**
 * Drop Tally section titles (e.g. NON FOOD DIVISION, RIYADH W/H 1), local/non-A0
 * codes, and building-material items (category/name — same as catalogue / Missing Photos).
 * Category may come from EOD, recent sales, or items_master fallback.
 */
export function isInterCityExcludedItem({
  itemCode = "",
  itemName = "",
  category = "",
} = {}) {
  if (!isInterCityImportItemCode(itemCode)) return true;
  if (isEodStockSectionLabel(itemCode) || isEodStockSectionLabel(itemName)) return true;
  return isBuildingMaterialItem({
    item_code: itemCode,
    item_name: itemName,
    category,
  });
}

export function categoryByItemCodeFromSales(saleRows = []) {
  const byCode = new Map();
  (saleRows || []).forEach((row) => {
    const code = normalizeInterCityItemCode(row?.item_code || row?.itemCode);
    const category = String(row?.category || "").trim();
    if (!code || !category || byCode.has(code)) return;
    byCode.set(code, category);
  });
  return byCode;
}

/** Merge category maps; earlier maps win so sales can override master fallback. */
export function mergeItemCategoryMaps(...maps) {
  const byCode = new Map();
  (maps || []).forEach((source) => {
    if (!(source instanceof Map)) return;
    source.forEach((category, code) => {
      const normalizedCode = normalizeInterCityItemCode(code);
      const normalizedCategory = String(category || "").trim();
      if (!normalizedCode || !normalizedCategory || byCode.has(normalizedCode)) return;
      byCode.set(normalizedCode, normalizedCategory);
    });
  });
  return byCode;
}

export function categoryByItemCodeFromMaster(masterRows = []) {
  const byCode = new Map();
  (masterRows || []).forEach((row) => {
    const code = normalizeInterCityItemCode(row?.item_code || row?.itemCode);
    const category = String(row?.category || "").trim();
    if (!code || !category || byCode.has(code)) return;
    byCode.set(code, category);
  });
  return byCode;
}

export function resolveInterCitySalesWindow({
  now = new Date(),
  days = INTER_CITY_TRANSFER_SALES_DAYS,
} = {}) {
  const toDate = getKsaDateString(now);
  const daySpan = Math.max(1, Math.floor(Number(days) || INTER_CITY_TRANSFER_SALES_DAYS));
  const fromDate = addKsaCalendarDays(toDate, -(daySpan - 1));
  return {
    fromDate,
    toDate,
    days: daySpan,
    months: 1,
    coverDays: INTER_CITY_TRANSFER_COVER_DAYS,
    sourceReserveDays: INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
  };
}

/** Monday-start week key (YYYY-MM-DD of that Monday) for a KSA calendar date. */
export function interCityWeekKey(dateString) {
  const text = String(dateString || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const weekday = getKsaWeekdayIndexForDateString(text); // 0 Sun … 6 Sat
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  return addKsaCalendarDays(text, mondayOffset);
}

export function salesCityFromVoucherType(voucherType = "") {
  return normalizeEodCity(voucherType);
}

export function isInterCitySaleLine(row = {}) {
  if (isReturnsAboveSalesReturn(row)) return false;
  const qty = Number(row?.quantity);
  if (!Number.isFinite(qty) || qty <= 0) return false;
  const amount = Number(row?.sales_amount);
  if (Number.isFinite(amount) && amount < 0) return false;
  return true;
}

export function stockQtyPositive(value) {
  return roundEodQty(value) > 0;
}

function emptyInterCityImbalanceBuckets() {
  return Object.fromEntries(INTER_CITY_TRANSFER_DIRECTION_KEYS.map((key) => [key, []]));
}

/**
 * Candidate transfer rows:
 * - City↔city (Riyadh ↔ Dammam ↔ Jeddah): every eligible catalogue item stocked at the
 *   source city, whether the destination has 0 stock or partial low stock. Later cover
 *   and min-5 math drops rows whose destination is already at or above max(cover target, 5).
 * - Store → Riyadh warehouse: one-way return when Store has stock and warehouse has none.
 * Local/non-A0 item codes and building-material items (category or name pattern) are omitted.
 * City↔city Riyadh qty is warehouse + store. Jeddah inbound is filled from
 * Riyadh first; Dammam sends only the Jeddah need Riyadh cannot cover.
 */
export function findInterCityStockImbalances(stockRows = [], { categoryByCode = null } = {}) {
  const buckets = emptyInterCityImbalanceBuckets();
  const categories = categoryByCode instanceof Map ? categoryByCode : null;

  (stockRows || []).forEach((row) => {
    const itemCode = normalizeInterCityItemCode(row?.itemCode || row?.item_code);
    if (!itemCode) return;
    const riyadhWarehouseQty = interCityRiyadhWarehouseQty(row);
    const storeQty = interCityStoreQty(row);
    const riyadhQty = interCityRiyadhRegionQty(row);
    const dammamQty = interCityDammamQty(row);
    const jeddahQty = interCityJeddahQty(row);
    const itemName = String(row?.itemName || row?.item_name || itemCode).trim() || itemCode;
    const category = String(
      row?.category
      || categories?.get(itemCode)
      || "",
    ).trim();
    if (isInterCityExcludedItem({ itemCode, itemName, category })) return;
    const unit = String(row?.unit || "").trim();
    const base = {
      itemCode,
      itemName,
      unit,
      unitIsMaster: Boolean(row?.unitIsMaster),
      qtyInMasterUnits: Boolean(row?.qtyInMasterUnits),
      category,
      riyadhQty,
      dammamQty,
      jeddahQty,
      storeQty,
      riyadhWarehouseQty,
    };
    const qtyByCity = { riyadh: riyadhQty, dammam: dammamQty, jeddah: jeddahQty };

    INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
      const direction = INTER_CITY_TRANSFER_DIRECTIONS[key];
      if (direction.source === "store") return;
      const sourceQty = qtyByCity[direction.source];
      const destinationQty = qtyByCity[direction.destination];
      if (!stockQtyPositive(sourceQty)) return;
      buckets[key].push({
        ...base,
        sourceCity: direction.source,
        destinationCity: direction.destination,
        sourceQty,
        destinationQty,
        direction: direction.key,
      });
    });

    if (stockQtyPositive(storeQty) && !stockQtyPositive(riyadhWarehouseQty)) {
      buckets.storeToRiyadh.push({
        ...base,
        sourceCity: "store",
        destinationCity: "riyadh",
        sourceQty: storeQty,
        destinationQty: riyadhWarehouseQty,
        direction: INTER_CITY_TRANSFER_DIRECTIONS.storeToRiyadh.key,
      });
    }
  });

  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    buckets[key].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  });
  return buckets;
}

/**
 * Peak weekly positive qty by item + city from sale lines.
 * @returns {Map<string, { peakWeeklyQty: number, peakWeekKey: string, totalQty: number }>}
 * key = `${itemCode}|${city}`
 */
export function buildPeakWeeklySalesByItemCity(saleRows = []) {
  const weekly = new Map();

  (saleRows || []).forEach((row) => {
    if (!isInterCitySaleLine(row)) return;
    const itemCode = normalizeInterCityItemCode(row?.item_code || row?.itemCode);
    const city = salesCityFromVoucherType(row?.voucher_type || row?.voucherType);
    if (!itemCode || !INTER_CITY_TRANSFER_CITIES.includes(city)) return;
    const date = String(row?.transaction_date || "").trim().slice(0, 10);
    const weekKey = interCityWeekKey(date);
    if (!weekKey) return;
    const qty = roundEodQty(row?.quantity);
    const mapKey = `${itemCode}|${city}|${weekKey}`;
    weekly.set(mapKey, roundEodQty((weekly.get(mapKey) || 0) + qty));
  });

  const peaks = new Map();
  weekly.forEach((qty, mapKey) => {
    const [itemCode, city, weekKey] = mapKey.split("|");
    const peakKey = `${itemCode}|${city}`;
    const current = peaks.get(peakKey) || {
      peakWeeklyQty: 0,
      peakWeekKey: "",
      secondPeakWeeklyQty: 0,
      secondPeakWeekKey: "",
      totalQty: 0,
    };
    current.totalQty = roundEodQty(current.totalQty + qty);
    if (qty > current.peakWeeklyQty) {
      current.secondPeakWeeklyQty = current.peakWeeklyQty;
      current.secondPeakWeekKey = current.peakWeekKey;
      current.peakWeeklyQty = roundEodQty(qty);
      current.peakWeekKey = weekKey;
    } else if (qty > current.secondPeakWeeklyQty) {
      current.secondPeakWeeklyQty = roundEodQty(qty);
      current.secondPeakWeekKey = weekKey;
    }
    peaks.set(peakKey, current);
  });

  return peaks;
}

/** Same day of month `months` earlier, clamped to the end of shorter months. */
function subtractCalendarMonths(dateString, months) {
  const [year, month, day] = String(dateString).slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Oldest sale date needed to judge steady availability for any last sale inside the window. */
export function interCityAvailabilityHistoryStart(window = {}) {
  return subtractCalendarMonths(window.fromDate, INTER_CITY_TRANSFER_STEADY_STOCK_MONTHS + 1);
}

/**
 * Item codes whose destination has at least two selling weeks in the sales window.
 * When `masterUnits` is supplied and stock rows are already in master units, skip
 * rows whose destination already covers even the 1st-highest week (2nd-highest is ≤ 1st).
 */
export function interCitySecondPeakCandidateCodes(imbalances = {}, peakMap = new Map(), {
  masterUnits = null,
} = {}) {
  const codes = new Set();
  const hasMasterUnits = Boolean(masterUnits && typeof masterUnits === "object");
  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    (imbalances[key] || []).forEach((row) => {
      const peak = peakMap.get(`${row.itemCode}|${row.destinationCity}`);
      if (!(Number(peak?.secondPeakWeeklyQty || 0) > 0)) return;
      if (hasMasterUnits && row.qtyInMasterUnits && Number(row.destinationQty) > 0) {
        const master = lookupMasterUnitConv(masterUnits, row.itemCode);
        const highestPeak = master
          ? convertInterCityQty(peak.peakWeeklyQty, master.baseUom || "", master)
          : roundEodQty(peak.peakWeeklyQty);
        const coverDays = interCityCoverDays(row.destinationCity);
        const daily = roundEodQty(highestPeak / 7);
        const maxTarget = Math.max(
          daily > 0 ? Math.ceil(daily * coverDays - 1e-9) : 0,
          INTER_CITY_TRANSFER_DEST_MIN_QTY,
        );
        if (roundEodQty(row.destinationQty) >= maxTarget) return;
      }
      codes.add(row.itemCode);
    });
  });
  return [...codes];
}

/**
 * EOD stock keeps only the latest snapshot, so availability is read from sales
 * across all cities together, including vouchers that name no city. An item is
 * steadily available when, counting back from its latest sale, each of the
 * previous 6 months has a sale and a sale also falls in the month before that.
 * A month without sales counts as a stock-out.
 * @returns {Set<string>} item codes
 */
export function buildSteadyStockAvailability(saleRows = [], {
  months = INTER_CITY_TRANSFER_STEADY_STOCK_MONTHS,
} = {}) {
  const datesByKey = new Map();
  (saleRows || []).forEach((row) => {
    if (!isInterCitySaleLine(row)) return;
    const itemCode = normalizeInterCityItemCode(row?.item_code || row?.itemCode);
    if (!itemCode) return;
    const date = String(row?.transaction_date || "").trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const key = itemCode;
    if (!datesByKey.has(key)) datesByKey.set(key, new Set());
    datesByKey.get(key).add(date);
  });

  const steady = new Set();
  datesByKey.forEach((dateSet, key) => {
    const dates = [...dateSet].sort().reverse();
    const lastSale = dates[0];
    let index = 0;
    for (let back = 1; back <= months + 1; back += 1) {
      const periodStart = subtractCalendarMonths(lastSale, back);
      const newest = dates[index];
      if (!newest || newest < periodStart) return;
      while (index < dates.length && dates[index] >= periodStart) index += 1;
    }
    steady.add(key);
  });
  return steady;
}

/** Destination peak: 2nd-highest week when the item had steady stock for over 6 months. */
export function resolveInterCityDestinationPeak(peak = {}, steadyStock = false) {
  const highest = {
    peakWeeklyQty: peak.peakWeeklyQty || 0,
    peakWeekKey: peak.peakWeekKey || "",
    usedSecondPeak: false,
  };
  if (!steadyStock || !(Number(peak.secondPeakWeeklyQty || 0) > 0)) return highest;
  return {
    peakWeeklyQty: peak.secondPeakWeeklyQty,
    peakWeekKey: peak.secondPeakWeekKey || "",
    usedSecondPeak: true,
  };
}

export function suggestTransferQty({
  sourceQty = 0,
  destinationQty = 0,
  peakWeeklyQty = 0,
  sourcePeakWeeklyQty = 0,
  coverDays = INTER_CITY_TRANSFER_COVER_DAYS,
  sourceReserveDays = INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
  unsoldMinQty = INTER_CITY_TRANSFER_UNSOLD_MIN_QTY,
} = {}) {
  const source = Math.max(0, roundEodQty(sourceQty));
  const destination = Math.max(0, roundEodQty(destinationQty));
  const peakWeekly = Math.max(0, roundEodQty(peakWeeklyQty));
  const sourcePeak = Math.max(0, roundEodQty(sourcePeakWeeklyQty));
  const days = Math.max(1, Number(coverDays) || INTER_CITY_TRANSFER_COVER_DAYS);
  const reserveDays = Math.max(0, Number(sourceReserveDays) || 0);
  const minUnsold = Math.max(0, roundEodQty(unsoldMinQty));
  const dailyDemand = roundEodQty(peakWeekly / 7);
  const sourceDailyDemand = roundEodQty(sourcePeak / 7);
  // Ceil to whole units when demand is fractional so cover is at least the requested days.
  // Every destination also gets a minimum floor of minUnsold (default 5 CTN).
  const demandCoverQty = dailyDemand > 0 ? Math.ceil(dailyDemand * days - 1e-9) : 0;
  const targetCoverQty = minUnsold > 0 ? Math.max(demandCoverQty, minUnsold) : demandCoverQty;
  const shortfall = Math.max(0, roundEodQty(targetCoverQty - destination));

  // Source must keep ≥ reserveDays (30) of its own peak-week pace — never leave
  // days-cover-after-at-source below that floor when source has sales pace.
  const sourceMonthReserveQty = sourceDailyDemand > 0 && reserveDays > 0
    ? Math.ceil(sourceDailyDemand * reserveDays - 1e-9)
    : 0;
  const maxTransferable = Math.max(0, roundEodQty(source - sourceMonthReserveQty));
  let suggestedQty = roundEodQty(Math.min(shortfall, maxTransferable));
  let remainingAtSource = roundEodQty(source - suggestedQty);
  let daysCoverAfterAtSource = sourceDailyDemand > 0
    ? roundEodQty(remainingAtSource / sourceDailyDemand)
    : null;
  // Hard gate: if days left at source would be under the reserve, send nothing.
  if (
    sourceDailyDemand > 0
    && reserveDays > 0
    && suggestedQty > 0
    && (daysCoverAfterAtSource == null || daysCoverAfterAtSource < reserveDays)
  ) {
    suggestedQty = 0;
    remainingAtSource = source;
    daysCoverAfterAtSource = roundEodQty(remainingAtSource / sourceDailyDemand);
  }
  const afterAtDestination = roundEodQty(destination + suggestedQty);
  const daysCoverAfterAtDestination = dailyDemand > 0
    ? roundEodQty(afterAtDestination / dailyDemand)
    : (afterAtDestination > 0 ? null : 0);
  // Keep legacy alias for destination cover.
  const daysCoverAfter = daysCoverAfterAtDestination;
  const blockedBySourceReserve = sourceMonthReserveQty > 0 && shortfall > 0 && maxTransferable <= 0;
  const cappedBySourceReserve = sourceMonthReserveQty > 0
    && shortfall > maxTransferable
    && maxTransferable > 0
    && suggestedQty > 0;

  return {
    peakWeeklyQty: peakWeekly,
    sourcePeakWeeklyQty: sourcePeak,
    sourceReserveDays: reserveDays,
    sourceMonthReserveQty,
    maxTransferable,
    dailyDemand,
    sourceDailyDemand,
    coverDays: days,
    unsoldMinQty: minUnsold,
    targetCoverQty,
    suggestedQty,
    remainingAtSource,
    afterAtDestination,
    daysCoverAfter,
    daysCoverAfterAtDestination,
    daysCoverAfterAtSource,
    cappedBySource: shortfall > source && shortfall > 0 && suggestedQty > 0,
    cappedBySourceReserve,
    blockedBySourceReserve,
    usedUnsoldMinimum: peakWeekly <= 0 && minUnsold > 0 && suggestedQty > 0,
    usedDestinationMinimum: peakWeekly > 0 && minUnsold > 0 && demandCoverQty < minUnsold && targetCoverQty === minUnsold && suggestedQty > 0,
  };
}

/**
 * Report/email rows: positive suggestions only.
 * Known source cover must stay ≥30 days; blank cover (no source sales pace) is still allowed
 * so never-sold / no-pace stock gaps remain visible.
 */
export function isReportableInterCityTransferRow(row = {}) {
  const suggested = Number(row.suggestedQty || 0);
  if (!(suggested > 0)) return false;
  const cover = row.daysCoverAfterAtSource;
  if (cover == null || cover === "") return true;
  const numeric = Number(cover);
  if (!Number.isFinite(numeric)) return true;
  return numeric >= INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS;
}

/**
 * Warehouse transfers (Riyadh, Dammam, Jeddah) keep at least 5 master units at the
 * source city. The 30-day reserve only protects a source with sales pace, so without
 * this a no-pace item could empty a warehouse or raid a city below its own 5-unit floor.
 * Store → Riyadh is exempt (store is closed and returning leftover stock).
 */
export function applySourceMinimumLeft(row = {}) {
  if (!INTER_CITY_TRANSFER_CITIES.includes(row.sourceCity) || !(Number(row.suggestedQty) > 0)) return row;
  const source = Math.max(0, roundEodQty(row.sourceQty));
  const maxSend = Math.max(0, roundEodQty(source - INTER_CITY_TRANSFER_SOURCE_MIN_QTY));
  const before = Math.max(0, roundEodQty(row.suggestedQty));
  if (before <= maxSend) return row;
  const suggestedQty = maxSend;
  const destination = Math.max(0, roundEodQty(row.destinationQty));
  const remainingAtSource = roundEodQty(source - suggestedQty);
  const sourceDaily = roundEodQty(Number(row.sourcePeakWeeklyQty || 0) / 7);
  const destDaily = roundEodQty(Number(row.peakWeeklyQty || 0) / 7);
  const afterAtDestination = roundEodQty(destination + suggestedQty);
  const daysCoverAfterAtDestination = destDaily > 0
    ? roundEodQty(afterAtDestination / destDaily)
    : (afterAtDestination > 0 ? null : 0);
  const capped = suggestedQty > 0;
  const blocked = !(suggestedQty > 0);
  return {
    ...row,
    suggestedQty,
    remainingAtSource,
    afterAtDestination,
    daysCoverAfter: daysCoverAfterAtDestination,
    daysCoverAfterAtDestination,
    daysCoverAfterAtSource: sourceDaily > 0 ? roundEodQty(remainingAtSource / sourceDaily) : null,
    cappedBySource: false,
    usedUnsoldMinimum: false,
    usedDestinationMinimum: false,
    cappedBySourceMinimum: capped,
    blockedBySourceMinimum: blocked,
    cappedByRiyadhMinimum: row.sourceCity === "riyadh" && capped,
    blockedByRiyadhMinimum: row.sourceCity === "riyadh" && blocked,
  };
}

/** @deprecated Alias kept for callers; applies to every warehouse city. */
export const applyRiyadhMinimumLeft = applySourceMinimumLeft;

export function decorateInterCityTransferRows(imbalanceRows = [], peakMap = new Map(), {
  filter = true,
  steadyStock = new Set(),
} = {}) {
  return (imbalanceRows || []).map((row) => {
    // Store has no sales vouchers — do not borrow Riyadh peak as Store demand/reserve.
    const peakCity = row.destinationCity === "store" ? "" : row.destinationCity;
    const sourcePeakCity = row.sourceCity === "store" ? "" : row.sourceCity;
    const peakKey = peakCity ? `${row.itemCode}|${peakCity}` : "";
    const peak = (peakKey && peakMap.get(peakKey)) || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const destPeak = resolveInterCityDestinationPeak(peak, Boolean(peakKey) && steadyStock.has(row.itemCode));
    const sourcePeakKey = sourcePeakCity ? `${row.itemCode}|${sourcePeakCity}` : "";
    const sourcePeak = (sourcePeakKey && peakMap.get(sourcePeakKey))
      || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const suggestion = suggestTransferQty({
      sourceQty: row.sourceQty,
      destinationQty: row.destinationQty,
      peakWeeklyQty: destPeak.peakWeeklyQty,
      sourcePeakWeeklyQty: sourcePeak.peakWeeklyQty,
      coverDays: interCityCoverDays(row.destinationCity),
      sourceReserveDays: INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
    });
    const destinationSalesQty = roundEodQty(peak.totalQty || 0);
    return {
      ...row,
      peakWeeklyQty: suggestion.peakWeeklyQty,
      peakWeekKey: destPeak.peakWeekKey,
      usedSecondPeak: destPeak.usedSecondPeak,
      highestPeakWeeklyQty: roundEodQty(peak.peakWeeklyQty || 0),
      highestPeakWeekKey: peak.peakWeekKey || "",
      secondPeakWeeklyQty: roundEodQty(peak.secondPeakWeeklyQty || 0),
      secondPeakWeekKey: peak.secondPeakWeekKey || "",
      destinationSalesQty,
      destinationSalesQty6m: destinationSalesQty,
      sourcePeakWeeklyQty: suggestion.sourcePeakWeeklyQty,
      sourceReserveDays: suggestion.sourceReserveDays,
      sourceMonthReserveQty: suggestion.sourceMonthReserveQty,
      maxTransferableQty: suggestion.maxTransferable,
      dailyDemand: suggestion.dailyDemand,
      sourceDailyDemand: suggestion.sourceDailyDemand,
      coverDays: suggestion.coverDays,
      targetCoverQty: suggestion.targetCoverQty,
      suggestedQty: suggestion.suggestedQty,
      remainingAtSource: suggestion.remainingAtSource,
      afterAtDestination: suggestion.afterAtDestination,
      daysCoverAfter: suggestion.daysCoverAfter,
      daysCoverAfterAtDestination: suggestion.daysCoverAfterAtDestination,
      daysCoverAfterAtSource: suggestion.daysCoverAfterAtSource,
      cappedBySource: suggestion.cappedBySource,
      cappedBySourceReserve: suggestion.cappedBySourceReserve,
      blockedBySourceReserve: suggestion.blockedBySourceReserve,
      usedUnsoldMinimum: suggestion.usedUnsoldMinimum,
      usedDestinationMinimum: suggestion.usedDestinationMinimum,
    };
  })
    .map(applySourceMinimumLeft)
    .map((row) => ({
      ...row,
      sourceLabel: interCityTransferCityLabel(row.sourceCity),
      destinationLabel: interCityTransferCityLabel(row.destinationCity),
    }))
    .filter((row) => !filter || isReportableInterCityTransferRow(row)).sort((a, b) => {
    const qtyDiff = Number(b.suggestedQty || 0) - Number(a.suggestedQty || 0);
    if (qtyDiff) return qtyDiff;
    return String(a.itemCode).localeCompare(String(b.itemCode));
  });
}

export function summarizeInterCityStockCoverage(stockRows = [], options = {}) {
  let riyadhItems = 0;
  let dammamItems = 0;
  let jeddahItems = 0;
  let storeItems = 0;
  let bothItems = 0;
  let skippedNonCatalogue = 0;
  const categories = options.categoryByCode instanceof Map ? options.categoryByCode : null;
  (stockRows || []).forEach((row) => {
    const itemCode = normalizeInterCityItemCode(row?.itemCode || row?.item_code);
    const itemName = String(row?.itemName || row?.item_name || itemCode).trim() || itemCode;
    if (!itemCode) return;
    const category = String(row?.category || categories?.get(itemCode) || "").trim();
    if (isInterCityExcludedItem({ itemCode, itemName, category })) {
      skippedNonCatalogue += 1;
      return;
    }
    const riyadhQty = interCityRiyadhRegionQty(row);
    const dammamQty = interCityDammamQty(row);
    const jeddahQty = interCityJeddahQty(row);
    const storeQty = interCityStoreQty(row);
    const hasR = stockQtyPositive(riyadhQty);
    const hasD = stockQtyPositive(dammamQty);
    const hasJ = stockQtyPositive(jeddahQty);
    const hasStore = stockQtyPositive(storeQty);
    if (hasR) riyadhItems += 1;
    if (hasD) dammamItems += 1;
    if (hasJ) jeddahItems += 1;
    if (hasStore) storeItems += 1;
    if (hasR && hasD) bothItems += 1;
  });
  return { riyadhItems, dammamItems, jeddahItems, storeItems, bothItems, skippedNonCatalogue };
}

export function buildInterCityStockTransferReport({
  stockRows = [],
  saleRows = [],
  masterCategoryRows = [],
  categoryByCode: categoryByCodeOverride = null,
  now = new Date(),
  stockDate = "",
  citiesPresent = [],
  fileName = "",
  masterUnits = null,
  availabilitySaleRows = [],
} = {}) {
  const window = resolveInterCitySalesWindow({ now });
  const convertFirst = masterUnits && typeof masterUnits === "object";
  if (convertFirst) {
    stockRows = convertInterCityStockRowsToMaster(stockRows, masterUnits);
  }
  const categoryByCode = categoryByCodeOverride instanceof Map
    ? categoryByCodeOverride
    : mergeItemCategoryMaps(
      categoryByItemCodeFromSales(saleRows),
      categoryByItemCodeFromMaster(masterCategoryRows),
    );
  const windowSaleRows = (saleRows || []).filter((row) => {
    const date = String(row?.transaction_date || "").trim().slice(0, 10);
    return date && date >= window.fromDate && date <= window.toDate;
  });
  const coverage = summarizeInterCityStockCoverage(stockRows, { categoryByCode });
  const imbalances = findInterCityStockImbalances(stockRows, { categoryByCode });
  const jeddahReady = interCityJeddahStockReady({ citiesPresent, coverage });
  if (!jeddahReady) {
    // New warehouse / missing Jeddah upload: still suggest transfers INTO Jeddah
    // (Jeddah qty reads as 0). Do not invent outbound Jeddah stock.
    INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
      if (isInterCityJeddahOutboundDirection(key)) imbalances[key] = [];
    });
  }
  const peaks = buildPeakWeeklySalesByItemCity(windowSaleRows);
  const historyRows = (availabilitySaleRows || []).filter((row) => {
    const date = String(row?.transaction_date || "").trim().slice(0, 10);
    return date && date < window.fromDate;
  });
  const steadyStock = historyRows.length
    ? buildSteadyStockAvailability([...historyRows, ...windowSaleRows])
    : new Set();
  const sumSuggested = (rows) => roundEodQty(
    rows.reduce((total, row) => total + Number(row.suggestedQty || 0), 0),
  );
  const directions = {};
  const summary = {
    riyadhStockItems: coverage.riyadhItems,
    dammamStockItems: coverage.dammamItems,
    jeddahStockItems: coverage.jeddahItems,
    storeStockItems: coverage.storeItems,
    bothCityStockItems: coverage.bothItems,
  };
  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    const rows = decorateInterCityTransferRows(imbalances[key] || [], peaks, { filter: !convertFirst, steadyStock });
    directions[key] = {
      ...INTER_CITY_TRANSFER_DIRECTIONS[key],
      coverDays: interCityCoverDays(INTER_CITY_TRANSFER_DIRECTIONS[key].destination),
      rows,
      itemCount: rows.length,
      suggestedTotalQty: sumSuggested(rows),
    };
    summary[`${key}Items`] = rows.length;
    summary[`${key}SuggestedQty`] = sumSuggested(rows);
  });

  const report = {
    stockDate: String(stockDate || "").trim(),
    fileName: String(fileName || "").trim(),
    citiesPresent: Array.isArray(citiesPresent) ? citiesPresent.map((city) => String(city || "").trim()).filter(Boolean) : [],
    window,
    coverDays: INTER_CITY_TRANSFER_COVER_DAYS,
    coverage,
    jeddahStockReady: jeddahReady,
    directions,
    summary,
  };
  return convertFirst ? applyMasterUnitsToInterCityReport(report, masterUnits) : report;
}

function convertInterCityQty(raw, stockUnit, master) {
  if (!master) return roundEodQty(raw);
  return toMasterStockQty(raw, {
    stockUnit,
    masterUom: master.masterUom,
    baseUom: master.baseUom,
    conv: master.conv,
  }).qty;
}

/** EOD closing stays as-is only when the upload proved it is already the master unit. */
function interCityStockUnit(row = {}, master = null) {
  if (row?.unitIsMaster && master?.masterUom) return master.masterUom;
  const unit = String(row?.unit || "").trim();
  // A bare CTN label on a Location Summary is not proof the closing qty is cartons.
  // Alt/Qty sets unitIsMaster when the closing quantity is already the bigger unit.
  if (master && unitSizeRank(unit) >= 50 && unitSizeRank(master.masterUom) >= 50 && !row?.unitIsMaster) {
    return master.baseUom || "";
  }
  return unit;
}

function interCityMasterUnitLabel(master, fallback = "") {
  if (!master) return fallback;
  if (unitSizeRank(master.masterUom) >= 50) return "CTN";
  return master.masterUom || fallback;
}

function convertInterCityCityQty(raw, stockUnit, master) {
  return convertInterCityQty(raw, stockUnit, master);
}

/** Convert EOD city qtys to the master unit before gap and cover math. */
export function convertInterCityStockRowsToMaster(stockRows = [], masterUnits = {}) {
  return (stockRows || []).map((row) => {
    const itemCode = normalizeInterCityItemCode(row?.itemCode || row?.item_code);
    const master = lookupMasterUnitConv(masterUnits, itemCode);
    if (!master || row?.qtyInMasterUnits) return row;
    const stockUnit = interCityStockUnit(row, master);
    const cities = {};
    Object.entries(row?.cities || {}).forEach(([city, value]) => {
      cities[city] = {
        ...(value && typeof value === "object" ? value : {}),
        qty: convertInterCityCityQty(value?.qty, stockUnit, master),
      };
    });
    return {
      ...row,
      cities,
      unit: interCityMasterUnitLabel(master, row?.unit || ""),
      unitIsMaster: true,
      qtyInMasterUnits: true,
    };
  });
}

/**
 * Unsold-min is a display/carton floor. Re-apply after master-unit conversion so
 * "Min 5" never becomes 1 CTN when conv turns 5 pcs into 1 carton.
 * Negative destination qty stays visible but is treated as 0 for cover math.
 * Source days-cover after transfer must stay ≥ reserve days (30) when source has pace.
 */
function finalizeInterCityDisplayRow(row = {}) {
  const source = Math.max(0, roundEodQty(row.sourceQty));
  const destinationDisplayed = roundEodQty(row.destinationQty);
  const destinationForCalc = Math.max(0, destinationDisplayed);
  const sourcePeak = Math.max(0, roundEodQty(row.sourcePeakWeeklyQty));
  const peakWeekly = Math.max(0, roundEodQty(row.peakWeeklyQty));
  const reserveDays = Math.max(0, Number(row.sourceReserveDays) || INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS);
  const sourceDaily = roundEodQty(sourcePeak / 7);
  const destDaily = roundEodQty(peakWeekly / 7);
  let sourceMonthReserveQty = sourceDaily > 0 && reserveDays > 0
    ? Math.ceil(sourceDaily * reserveDays - 1e-9)
    : 0;
  sourceMonthReserveQty = roundEodQty(sourceMonthReserveQty);
  const maxTransferable = Math.max(0, roundEodQty(source - sourceMonthReserveQty));

  // Rebuild the cover target from the peak already converted to master units.
  // Leaving the pre-conversion target made A004092 show peak 2 CTN with target 412.
  // Every destination keeps a minimum floor of 5 cartons (even when sold slowly or unsold).
  const coverDays = Math.max(1, Number(row.coverDays) || interCityCoverDays(row.destinationCity));
  const demandCoverQty = destDaily > 0 ? Math.ceil(destDaily * coverDays - 1e-9) : 0;
  const targetCoverQty = INTER_CITY_TRANSFER_DEST_MIN_QTY > 0
    ? Math.max(demandCoverQty, INTER_CITY_TRANSFER_DEST_MIN_QTY)
    : demandCoverQty;
  const usedUnsoldMinimum = peakWeekly <= 0 && INTER_CITY_TRANSFER_DEST_MIN_QTY > 0;
  const usedDestinationMinimum = peakWeekly > 0
    && INTER_CITY_TRANSFER_DEST_MIN_QTY > 0
    && demandCoverQty < INTER_CITY_TRANSFER_DEST_MIN_QTY
    && targetCoverQty === INTER_CITY_TRANSFER_DEST_MIN_QTY;

  const shortfall = Math.max(0, roundEodQty(targetCoverQty - destinationForCalc));
  let suggestedQty = roundEodQty(Math.min(shortfall, maxTransferable, source));
  let remainingAtSource = roundEodQty(source - suggestedQty);
  let daysCoverAfterAtSource = sourceDaily > 0
    ? roundEodQty(remainingAtSource / sourceDaily)
    : null;
  if (
    sourceDaily > 0
    && reserveDays > 0
    && suggestedQty > 0
    && (daysCoverAfterAtSource == null || daysCoverAfterAtSource < reserveDays)
  ) {
    suggestedQty = 0;
    remainingAtSource = source;
    daysCoverAfterAtSource = roundEodQty(remainingAtSource / sourceDaily);
  }
  const afterAtDestination = roundEodQty(destinationForCalc + suggestedQty);
  const daysCoverAfterAtDestination = destDaily > 0
    ? roundEodQty(afterAtDestination / destDaily)
    : (afterAtDestination > 0 ? null : 0);

  return {
    ...row,
    // Keep signed destination for display; math above used destinationForCalc.
    destinationQty: destinationDisplayed,
    dailyDemand: destDaily,
    sourceDailyDemand: sourceDaily,
    sourceMonthReserveQty,
    maxTransferableQty: maxTransferable,
    targetCoverQty,
    suggestedQty,
    remainingAtSource,
    afterAtDestination,
    daysCoverAfter: daysCoverAfterAtDestination,
    daysCoverAfterAtDestination,
    daysCoverAfterAtSource,
    cappedBySource: shortfall > source && shortfall > 0 && maxTransferable >= source && suggestedQty > 0,
    cappedBySourceReserve: sourceMonthReserveQty > 0 && shortfall > maxTransferable && maxTransferable > 0 && suggestedQty > 0,
    blockedBySourceReserve: sourceMonthReserveQty > 0 && shortfall > 0 && maxTransferable <= 0,
    usedUnsoldMinimum: usedUnsoldMinimum && suggestedQty > 0,
    usedDestinationMinimum: usedDestinationMinimum && suggestedQty > 0,
  };
}

function finalizeWithRiyadhMinimum(row) {
  return applySourceMinimumLeft(finalizeInterCityDisplayRow(row));
}

function applyMasterUnitsToInterCityRows(rows = [], masterUnits = {}) {
  return (rows || []).map((row) => {
    const master = lookupMasterUnitConv(masterUnits, row.itemCode);
    let next = row;
    if (!master) {
      const unit = String(row.unit || "").trim();
      if (/^(ctn|carton|cartons|cx)$/i.test(unit)) {
        next = { ...row, unit: "CTN" };
      }
    } else if (row.qtyInMasterUnits) {
      const salesUnit = master.baseUom || "";
      next = {
        ...row,
        unit: interCityMasterUnitLabel(master, row.unit || ""),
        peakWeeklyQty: convertInterCityQty(row.peakWeeklyQty, salesUnit, master),
        sourcePeakWeeklyQty: convertInterCityQty(row.sourcePeakWeeklyQty, salesUnit, master),
        destinationSalesQty: convertInterCityQty(row.destinationSalesQty, salesUnit, master),
        destinationSalesQty6m: convertInterCityQty(row.destinationSalesQty6m, salesUnit, master),
        dailyDemand: convertInterCityQty(row.dailyDemand, salesUnit, master),
      };
    } else {
      const stockUnit = interCityStockUnit(row, master);
      // active_sales quantity is the base unit. Do not reuse the stock unit label,
      // or a CTN stock label leaves peak sales and the suggested transfer in pieces.
      const salesUnit = master.baseUom || "";
      const masterUnit = interCityMasterUnitLabel(master, row.unit || "");
      next = {
        ...row,
        unit: masterUnit,
        sourceQty: convertInterCityQty(row.sourceQty, stockUnit, master),
        destinationQty: convertInterCityQty(row.destinationQty, stockUnit, master),
        riyadhQty: convertInterCityQty(row.riyadhQty, stockUnit, master),
        dammamQty: convertInterCityQty(row.dammamQty, stockUnit, master),
        jeddahQty: convertInterCityQty(row.jeddahQty, stockUnit, master),
        storeQty: convertInterCityQty(row.storeQty, stockUnit, master),
        riyadhWarehouseQty: convertInterCityQty(row.riyadhWarehouseQty, stockUnit, master),
        peakWeeklyQty: convertInterCityQty(row.peakWeeklyQty, salesUnit, master),
        sourcePeakWeeklyQty: convertInterCityQty(row.sourcePeakWeeklyQty, salesUnit, master),
        sourceMonthReserveQty: convertInterCityQty(row.sourceMonthReserveQty, stockUnit, master),
        maxTransferableQty: convertInterCityQty(row.maxTransferableQty, stockUnit, master),
        destinationSalesQty: convertInterCityQty(row.destinationSalesQty, salesUnit, master),
        destinationSalesQty6m: convertInterCityQty(row.destinationSalesQty6m, salesUnit, master),
        dailyDemand: convertInterCityQty(row.dailyDemand, salesUnit, master),
        targetCoverQty: convertInterCityQty(row.targetCoverQty, stockUnit, master),
        suggestedQty: convertInterCityQty(row.suggestedQty, stockUnit, master),
        remainingAtSource: convertInterCityQty(row.remainingAtSource, stockUnit, master),
        afterAtDestination: convertInterCityQty(row.afterAtDestination, stockUnit, master),
      };
    }
    if (master && row.highestPeakWeeklyQty != null) {
      next = {
        ...next,
        highestPeakWeeklyQty: convertInterCityQty(row.highestPeakWeeklyQty, master.baseUom || "", master),
        secondPeakWeeklyQty: convertInterCityQty(row.secondPeakWeeklyQty || 0, master.baseUom || "", master),
      };
    }
    // A 2nd-highest week that rounds to 0 cartons would look never sold.
    if (next.usedSecondPeak && !(Number(next.peakWeeklyQty) > 0) && Number(next.highestPeakWeeklyQty) > 0) {
      next = {
        ...next,
        peakWeeklyQty: next.highestPeakWeeklyQty,
        peakWeekKey: next.highestPeakWeekKey || "",
        usedSecondPeak: false,
      };
    }
    return finalizeWithRiyadhMinimum(next);
  }).filter(isReportableInterCityTransferRow);
}

/** Convert stock/sales qty columns to master units (cartons when Master UOM is CTN). */
export function applyMasterUnitsToInterCityReport(report, masterUnits = {}) {
  if (!report || typeof report !== "object") return report;
  if (report.masterUnitsApplied) return report;
  const map = masterUnits && typeof masterUnits === "object" ? masterUnits : {};
  const sumSuggested = (rows) => roundEodQty(
    rows.reduce((total, row) => total + Number(row.suggestedQty || 0), 0),
  );
  const directions = { ...report.directions };
  const summary = { ...report.summary };
  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    const rows = applyMasterUnitsToInterCityRows(report.directions?.[key]?.rows || [], map);
    directions[key] = {
      ...report.directions?.[key],
      rows,
      itemCount: rows.length,
      suggestedTotalQty: sumSuggested(rows),
    };
    summary[`${key}Items`] = rows.length;
    summary[`${key}SuggestedQty`] = sumSuggested(rows);
  });
  return {
    ...report,
    directions,
    summary,
    masterUnitsApplied: true,
  };
}

/**
 * Switch rows with Total CBM above 10 to the 2nd-highest destination week.
 * Call after master-unit conversion and before the Jeddah split, so both
 * Jeddah sources share the same destination peak.
 */
export function applyHighCbmSecondPeak(report, cbmPerCtnMap = {}) {
  if (!report || typeof report !== "object") return report;
  const directions = { ...report.directions };
  const summary = { ...report.summary };
  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    const rows = (report.directions?.[key]?.rows || []).map((row) => {
      if (row.usedSecondPeak || !(Number(row.secondPeakWeeklyQty) > 0)) return row;
      const cbmPerCtn = lookupCbmPerCtn(cbmPerCtnMap, row.itemCode);
      if (cbmPerCtn == null) return row;
      const totalCbm = roundCbm(Number(row.suggestedQty || 0) * cbmPerCtn);
      if (!(totalCbm > INTER_CITY_TRANSFER_HIGH_CBM_LIMIT)) return row;
      return finalizeWithRiyadhMinimum({
        ...row,
        peakWeeklyQty: row.secondPeakWeeklyQty,
        peakWeekKey: row.secondPeakWeekKey || "",
        usedSecondPeak: true,
      });
    }).filter(isReportableInterCityTransferRow);
    directions[key] = {
      ...report.directions?.[key],
      rows,
      itemCount: rows.length,
      suggestedTotalQty: roundEodQty(rows.reduce((total, row) => total + Number(row.suggestedQty || 0), 0)),
    };
    summary[`${key}Items`] = rows.length;
    summary[`${key}SuggestedQty`] = directions[key].suggestedTotalQty;
  });
  return { ...report, directions, summary };
}

function jeddahInboundNeed(row = {}) {
  const destination = Math.max(0, roundEodQty(row.destinationQty));
  const target = Math.max(0, roundEodQty(row.targetCoverQty));
  return Math.max(0, roundEodQty(target - destination));
}

function withJeddahInboundSuggestion(row = {}, suggestedQty, jeddahAfterQty) {
  const source = Math.max(0, roundEodQty(row.sourceQty));
  const suggested = Math.max(0, roundEodQty(suggestedQty));
  const remainingAtSource = roundEodQty(source - suggested);
  const sourceDaily = roundEodQty(Number(row.sourcePeakWeeklyQty || 0) / 7);
  const destDaily = roundEodQty(Number(row.peakWeeklyQty || 0) / 7);
  const afterAtDestination = roundEodQty(jeddahAfterQty);
  const daysCoverAfterAtSource = sourceDaily > 0
    ? roundEodQty(remainingAtSource / sourceDaily)
    : null;
  const daysCoverAfterAtDestination = destDaily > 0
    ? roundEodQty(afterAtDestination / destDaily)
    : (afterAtDestination > 0 ? null : 0);
  const reduced = suggested < Number(row.suggestedQty || 0);
  return {
    ...row,
    suggestedQty: suggested,
    remainingAtSource,
    afterAtDestination,
    daysCoverAfter: daysCoverAfterAtDestination,
    daysCoverAfterAtDestination,
    daysCoverAfterAtSource,
    remainderAfterRiyadh: reduced,
    cappedBySource: reduced ? false : row.cappedBySource,
    cappedBySourceReserve: reduced ? false : row.cappedBySourceReserve,
    usedUnsoldMinimum: Boolean(row.usedUnsoldMinimum) && suggested > 0 && !reduced,
    usedDestinationMinimum: Boolean(row.usedDestinationMinimum) && suggested > 0 && !reduced,
  };
}

/**
 * Jeddah stock is one destination need. Riyadh sends first, up to its own
 * 30-day reserve cap. Dammam sends only what Jeddah still needs after that.
 * Call after master-unit conversion so quantities are cartons.
 */
export function allocateJeddahInboundFromRiyadhFirst(report) {
  if (!report || typeof report !== "object") return report;
  const riyadhRows = Array.isArray(report.directions?.riyadhToJeddah?.rows)
    ? report.directions.riyadhToJeddah.rows
    : [];
  const dammamRows = Array.isArray(report.directions?.dammamToJeddah?.rows)
    ? report.directions.dammamToJeddah.rows
    : [];
  const riyadhByCode = new Map();
  riyadhRows.forEach((row) => {
    const code = normalizeInterCityItemCode(row?.itemCode);
    if (code) riyadhByCode.set(code, row);
  });

  const nextRiyadh = riyadhRows.map((row) => {
    const code = normalizeInterCityItemCode(row?.itemCode);
    const dammam = dammamRows.find((entry) => normalizeInterCityItemCode(entry?.itemCode) === code);
    const need = jeddahInboundNeed(row);
    const riyadhSend = Math.max(0, roundEodQty(row.suggestedQty));
    const dammamCap = dammam ? Math.max(0, roundEodQty(dammam.suggestedQty)) : 0;
    const dammamSend = Math.max(0, roundEodQty(Math.min(dammamCap, Math.max(0, need - riyadhSend))));
    const jeddahAfter = roundEodQty(Math.max(0, roundEodQty(row.destinationQty)) + riyadhSend + dammamSend);
    return withJeddahInboundSuggestion(row, riyadhSend, jeddahAfter);
  });

  const nextDammam = [];
  dammamRows.forEach((row) => {
    const code = normalizeInterCityItemCode(row?.itemCode);
    const riyadh = riyadhByCode.get(code);
    const need = jeddahInboundNeed(riyadh || row);
    const riyadhSend = riyadh ? Math.max(0, roundEodQty(riyadh.suggestedQty)) : 0;
    const dammamCap = Math.max(0, roundEodQty(row.suggestedQty));
    const dammamSend = Math.max(0, roundEodQty(Math.min(dammamCap, Math.max(0, need - riyadhSend))));
    if (!(dammamSend > 0)) return;
    const jeddahAfter = roundEodQty(Math.max(0, roundEodQty(row.destinationQty)) + riyadhSend + dammamSend);
    nextDammam.push(withJeddahInboundSuggestion(row, dammamSend, jeddahAfter));
  });

  const sumSuggested = (rows) => roundEodQty(
    rows.reduce((total, row) => total + Number(row.suggestedQty || 0), 0),
  );
  return {
    ...report,
    directions: {
      ...report.directions,
      riyadhToJeddah: {
        ...report.directions?.riyadhToJeddah,
        rows: nextRiyadh,
        itemCount: nextRiyadh.length,
        suggestedTotalQty: sumSuggested(nextRiyadh),
      },
      dammamToJeddah: {
        ...report.directions?.dammamToJeddah,
        rows: nextDammam,
        itemCount: nextDammam.length,
        suggestedTotalQty: sumSuggested(nextDammam),
      },
    },
    summary: {
      ...report.summary,
      riyadhToJeddahItems: nextRiyadh.length,
      riyadhToJeddahSuggestedQty: sumSuggested(nextRiyadh),
      dammamToJeddahItems: nextDammam.length,
      dammamToJeddahSuggestedQty: sumSuggested(nextDammam),
    },
  };
}

function roundCbm(value) {
  return Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
}

function lookupCbmPerCtn(cbmPerCtnMap, itemCode) {
  if (!cbmPerCtnMap || typeof cbmPerCtnMap !== "object") return null;
  const code = normalizeInterCityItemCode(itemCode);
  if (!code) return null;
  const direct = cbmPerCtnMap[code] ?? cbmPerCtnMap[String(itemCode || "").trim()];
  const value = Number(direct);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Add CBM per carton (from the costing sheet "CBM/Ctn" column) and total CBM
 * (suggested cartons × CBM/Ctn) to each row. Call after master-unit conversion so
 * suggestedQty is in cartons.
 */
export function applyCbmToInterCityReport(report, cbmPerCtnMap = {}) {
  if (!report || typeof report !== "object") return report;
  const decorate = (rows) => (rows || []).map((row) => {
    const cbmPerCtn = lookupCbmPerCtn(cbmPerCtnMap, row.itemCode);
    return {
      ...row,
      cbmPerCtn,
      totalCbm: cbmPerCtn == null ? null : roundCbm(Number(row.suggestedQty || 0) * cbmPerCtn),
    };
  });
  const sumCbm = (rows) => roundCbm(
    rows.reduce((total, row) => total + Number(row.totalCbm || 0), 0),
  );
  const directions = { ...report.directions };
  const summary = { ...report.summary };
  INTER_CITY_TRANSFER_DIRECTION_KEYS.forEach((key) => {
    const rows = decorate(report.directions?.[key]?.rows);
    directions[key] = {
      ...report.directions?.[key],
      rows,
      totalCbm: sumCbm(rows),
    };
    summary[`${key}TotalCbm`] = sumCbm(rows);
  });
  return {
    ...report,
    directions,
    summary,
  };
}
