import {
  INTER_CITY_TRANSFER_COVER_DAYS,
  INTER_CITY_TRANSFER_DEST_MIN_QTY,
  INTER_CITY_TRANSFER_DIRECTION_KEYS,
  INTER_CITY_TRANSFER_SOURCE_MIN_QTY,
  INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
  applySourceMinimumLeft,
  buildPeakWeeklySalesByItemCity,
  buildSteadyStockAvailability,
  resolveInterCityDestinationPeak,
  findInterCityStockImbalances,
  interCityCoverDays,
  interCityJeddahQty,
  interCityRiyadhRegionQty,
  interCityRiyadhWarehouseQty,
  interCityStoreQty,
  isInterCityExcludedItem,
  isReportableInterCityTransferRow,
  normalizeInterCityItemCode,
  suggestTransferQty,
} from "./interCityStockTransfer.js";
import { roundEodQty } from "./eodStock.js";
import { lookupMasterUnitConv, toMasterStockQty } from "./masterUnitQty.js";

export function parseInterCityProbeCodes(value) {
  const raw = Array.isArray(value) ? value.join(",") : String(value || "");
  const codes = [];
  const seen = new Set();
  raw.split(/[\s,;]+/).forEach((part) => {
    const code = normalizeInterCityItemCode(part);
    if (!code || seen.has(code)) return;
    seen.add(code);
    codes.push(code);
  });
  return codes;
}

function pickTransferRow(rows = [], itemCode) {
  const code = normalizeInterCityItemCode(itemCode);
  return (rows || []).find((row) => normalizeInterCityItemCode(row?.itemCode) === code) || null;
}

function compactTransferRow(row) {
  if (!row) return null;
  return {
    itemCode: row.itemCode,
    itemName: row.itemName,
    unit: row.unit || "",
    direction: row.direction || "",
    sourceQty: row.sourceQty,
    destinationQty: row.destinationQty,
    peakWeeklyQty: row.peakWeeklyQty,
    usedSecondPeak: Boolean(row.usedSecondPeak),
    highestPeakWeeklyQty: row.highestPeakWeeklyQty ?? row.peakWeeklyQty,
    sourcePeakWeeklyQty: row.sourcePeakWeeklyQty,
    targetCoverQty: row.targetCoverQty,
    suggestedQty: row.suggestedQty,
    maxTransferableQty: row.maxTransferableQty,
    sourceMonthReserveQty: row.sourceMonthReserveQty,
    daysCoverAfterAtSource: row.daysCoverAfterAtSource,
    daysCoverAfterAtDestination: row.daysCoverAfterAtDestination,
    blockedBySourceReserve: Boolean(row.blockedBySourceReserve),
    cappedBySourceReserve: Boolean(row.cappedBySourceReserve),
    usedUnsoldMinimum: Boolean(row.usedUnsoldMinimum),
    usedDestinationMinimum: Boolean(row.usedDestinationMinimum),
    cappedBySourceMinimum: Boolean(row.cappedBySourceMinimum),
    onReport: isReportableInterCityTransferRow(row),
  };
}

function explainMissing({
  stockRow,
  excluded,
  riyadhQty,
  dammamQty,
  suggestion,
  reportRow,
}) {
  if (!stockRow) return "not_in_eod_stock";
  if (excluded) return "excluded_item";
  if (stockQtyZero(riyadhQty) && stockQtyZero(dammamQty)) return "no_stock_either_city";
  if (stockQtyZero(riyadhQty) && !stockQtyZero(dammamQty)) return "gap_is_dammam_to_riyadh";
  if (reportRow) return "on_report";
  if (suggestion?.blockedBySourceReserve) return "blocked_by_source_30day_reserve";
  if (
    Number(suggestion?.targetCoverQty || 0) > 0
    && roundEodQty(dammamQty) >= roundEodQty(suggestion.targetCoverQty)
  ) {
    return "destination_already_covered";
  }
  if (roundEodQty(riyadhQty) <= INTER_CITY_TRANSFER_SOURCE_MIN_QTY) {
    return "blocked_by_source_min_5";
  }
  if (!(Number(suggestion?.suggestedQty) > 0)) return "suggested_qty_zero";
  if (
    suggestion?.daysCoverAfterAtSource != null
    && Number(suggestion.daysCoverAfterAtSource) < INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS
  ) {
    return "source_cover_under_30_days";
  }
  return "filtered_from_report";
}

function convertProbePeak(qty, itemCode, stockRow, masterUnits) {
  if (!stockRow?.qtyInMasterUnits || !masterUnits) return roundEodQty(qty);
  const master = lookupMasterUnitConv(masterUnits, itemCode);
  if (!master) return roundEodQty(qty);
  return toMasterStockQty(qty, {
    stockUnit: master.baseUom || "",
    masterUom: master.masterUom,
    baseUom: master.baseUom,
    conv: master.conv,
  }).qty;
}

function stockQtyZero(value) {
  return !(roundEodQty(value) > 0);
}

/**
 * Diagnose specific item codes against an already-built inter-city report + EOD rows.
 * Includes items that never make the email (reserve block, both cities stocked, etc.).
 */
export function buildInterCityItemProbe({
  codes = [],
  stockRows = [],
  saleRows = [],
  availabilitySaleRows = [],
  report = null,
  categoryByCode = null,
  masterUnits = null,
} = {}) {
  const wanted = parseInterCityProbeCodes(codes);
  if (!wanted.length) return [];

  const stockByCode = new Map();
  (stockRows || []).forEach((row) => {
    const code = normalizeInterCityItemCode(row?.itemCode || row?.item_code);
    if (!code || stockByCode.has(code)) return;
    stockByCode.set(code, row);
  });

  const peaks = buildPeakWeeklySalesByItemCity(saleRows || []);
  const steadyStock = availabilitySaleRows?.length
    ? buildSteadyStockAvailability([...availabilitySaleRows, ...(saleRows || [])])
    : new Set();
  const imbalances = findInterCityStockImbalances(stockRows, { categoryByCode });
  // decorateInterCityTransferRows drops non-reportable rows; keep raw suggestions for diagnostics.
  const rawDecorated = Object.fromEntries(
    INTER_CITY_TRANSFER_DIRECTION_KEYS.map((key) => [key, decorateAll(imbalances[key] || [], peaks, steadyStock)]),
  );

  return wanted.map((itemCode) => {
    const stockRow = stockByCode.get(itemCode) || null;
    const itemName = String(stockRow?.itemName || stockRow?.item_name || itemCode).trim() || itemCode;
    const category = String(
      stockRow?.category
      || (categoryByCode instanceof Map ? categoryByCode.get(itemCode) : "")
      || "",
    ).trim();
    const excluded = isInterCityExcludedItem({ itemCode, itemName, category });
    const riyadhWarehouseQty = stockRow ? interCityRiyadhWarehouseQty(stockRow) : 0;
    const storeQty = stockRow ? interCityStoreQty(stockRow) : 0;
    const riyadhQty = stockRow ? interCityRiyadhRegionQty(stockRow) : 0;
    const dammamQty = stockRow
      ? roundEodQty(stockRow?.cities?.dammam?.qty ?? stockRow?.dammam ?? 0)
      : 0;
    const jeddahQty = stockRow ? interCityJeddahQty(stockRow) : 0;

    const reportR2D = pickTransferRow(report?.directions?.riyadhToDammam?.rows, itemCode);
    const reportD2R = pickTransferRow(report?.directions?.dammamToRiyadh?.rows, itemCode);
    const reportR2J = pickTransferRow(report?.directions?.riyadhToJeddah?.rows, itemCode);
    const reportJ2R = pickTransferRow(report?.directions?.jeddahToRiyadh?.rows, itemCode);
    const reportD2J = pickTransferRow(report?.directions?.dammamToJeddah?.rows, itemCode);
    const reportJ2D = pickTransferRow(report?.directions?.jeddahToDammam?.rows, itemCode);
    const reportS2R = pickTransferRow(report?.directions?.storeToRiyadh?.rows, itemCode);

    const rawR2D = pickTransferRow(rawDecorated.riyadhToDammam, itemCode);
    const rawD2R = pickTransferRow(rawDecorated.dammamToRiyadh, itemCode);
    const rawR2J = pickTransferRow(rawDecorated.riyadhToJeddah, itemCode);

    const peakDammam = peaks.get(`${itemCode}|dammam`) || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const peakRiyadh = peaks.get(`${itemCode}|riyadh`) || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const peakJeddah = peaks.get(`${itemCode}|jeddah`) || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const dammamDestPeak = convertProbePeak(
      resolveInterCityDestinationPeak(peakDammam, steadyStock.has(itemCode)).peakWeeklyQty,
      itemCode,
      stockRow,
      masterUnits,
    );
    const jeddahDestPeak = convertProbePeak(
      resolveInterCityDestinationPeak(peakJeddah, steadyStock.has(itemCode)).peakWeeklyQty,
      itemCode,
      stockRow,
      masterUnits,
    );
    const riyadhSourcePeak = convertProbePeak(peakRiyadh.peakWeeklyQty, itemCode, stockRow, masterUnits);
    const riyadhToDammamSuggestion = suggestTransferQty({
      sourceQty: riyadhQty,
      destinationQty: dammamQty,
      peakWeeklyQty: dammamDestPeak,
      sourcePeakWeeklyQty: riyadhSourcePeak,
      coverDays: INTER_CITY_TRANSFER_COVER_DAYS,
      sourceReserveDays: INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
      unsoldMinQty: INTER_CITY_TRANSFER_DEST_MIN_QTY,
    });
    const riyadhToJeddahSuggestion = suggestTransferQty({
      sourceQty: riyadhQty,
      destinationQty: jeddahQty,
      peakWeeklyQty: jeddahDestPeak,
      sourcePeakWeeklyQty: riyadhSourcePeak,
      coverDays: interCityCoverDays("jeddah"),
      sourceReserveDays: INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
      unsoldMinQty: INTER_CITY_TRANSFER_DEST_MIN_QTY,
    });

    return {
      itemCode,
      itemName,
      category,
      excluded,
      stock: {
        riyadhQty,
        riyadhWarehouseQty,
        storeQty,
        dammamQty,
        jeddahQty,
        unit: String(stockRow?.unit || "").trim(),
      },
      steadyStock: steadyStock.has(itemCode),
      salesWindow: {
        dammamPeakWeeklyQty: peakDammam.peakWeeklyQty,
        dammamPeakWeekKey: peakDammam.peakWeekKey || "",
        dammamSalesQty: peakDammam.totalQty || 0,
        riyadhPeakWeeklyQty: peakRiyadh.peakWeeklyQty,
        riyadhPeakWeekKey: peakRiyadh.peakWeekKey || "",
        riyadhSalesQty: peakRiyadh.totalQty || 0,
        jeddahPeakWeeklyQty: peakJeddah.peakWeeklyQty,
        jeddahPeakWeekKey: peakJeddah.peakWeekKey || "",
        jeddahSalesQty: peakJeddah.totalQty || 0,
      },
      riyadhToDammam: {
        onEmailReport: Boolean(reportR2D),
        reportRow: compactTransferRow(reportR2D),
        computedRow: compactTransferRow(rawR2D),
        suggestion: riyadhToDammamSuggestion,
        reason: explainMissing({
          stockRow,
          excluded,
          riyadhQty,
          dammamQty,
          suggestion: riyadhToDammamSuggestion,
          reportRow: reportR2D,
        }),
      },
      dammamToRiyadh: {
        onEmailReport: Boolean(reportD2R),
        reportRow: compactTransferRow(reportD2R),
        computedRow: compactTransferRow(rawD2R),
      },
      riyadhToJeddah: {
        onEmailReport: Boolean(reportR2J),
        reportRow: compactTransferRow(reportR2J),
        computedRow: compactTransferRow(rawR2J),
        suggestion: riyadhToJeddahSuggestion,
      },
      jeddahToRiyadh: {
        onEmailReport: Boolean(reportJ2R),
        reportRow: compactTransferRow(reportJ2R),
      },
      dammamToJeddah: {
        onEmailReport: Boolean(reportD2J),
        reportRow: compactTransferRow(reportD2J),
      },
      jeddahToDammam: {
        onEmailReport: Boolean(reportJ2D),
        reportRow: compactTransferRow(reportJ2D),
      },
      storeToRiyadh: {
        onEmailReport: Boolean(reportS2R),
        reportRow: compactTransferRow(reportS2R),
      },
    };
  });
}

/** Like decorateInterCityTransferRows but keeps blocked/zero rows for diagnostics. */
function decorateAll(imbalanceRows = [], peakMap = new Map(), steadyStock = new Set()) {
  return (imbalanceRows || []).map((row) => {
    const peakCity = row.destinationCity === "store" ? "" : row.destinationCity;
    const sourcePeakCity = row.sourceCity === "store" ? "" : row.sourceCity;
    const peakKey = peakCity ? `${row.itemCode}|${peakCity}` : "";
    const peak = (peakKey && peakMap.get(peakKey)) || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const sourcePeakKey = sourcePeakCity ? `${row.itemCode}|${sourcePeakCity}` : "";
    const sourcePeak = (sourcePeakKey && peakMap.get(sourcePeakKey))
      || { peakWeeklyQty: 0, peakWeekKey: "", totalQty: 0 };
    const destPeak = resolveInterCityDestinationPeak(peak, Boolean(peakKey) && steadyStock.has(row.itemCode));
    const suggestion = suggestTransferQty({
      sourceQty: row.sourceQty,
      destinationQty: row.destinationQty,
      peakWeeklyQty: destPeak.peakWeeklyQty,
      sourcePeakWeeklyQty: sourcePeak.peakWeeklyQty,
      coverDays: interCityCoverDays(row.destinationCity),
      sourceReserveDays: INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
    });
    return applySourceMinimumLeft({
      ...row,
      peakWeeklyQty: suggestion.peakWeeklyQty,
      peakWeekKey: destPeak.peakWeekKey,
      usedSecondPeak: destPeak.usedSecondPeak,
      highestPeakWeeklyQty: peak.peakWeeklyQty || 0,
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
    });
  });
}
