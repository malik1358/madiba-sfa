import {
  availableEodStockQty,
  countryEodStockQty,
  extractEodStockItemCode,
  normalizeEodStockAvailability,
  roundEodQty,
} from "./eodStock.js";
import { catalogueCategoryLabel } from "./missingCataloguePhotos.js";
import { isBuildingMaterialItem } from "./pricePayload.js";
import { isCatalogueProductCode, normalizeCatalogueCode } from "./productCatalogue.js";

function doNotUse(name) {
  return /do\s*not\s*use+/i.test(String(name || ""));
}

function isBuildingCategory(category) {
  const compact = String(category || "").toLowerCase().replace(/[^a-z]/g, "");
  return compact.includes("buildingmaterial") || compact.includes("buidingmaterial");
}

function positivePrice(value) {
  const amount = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0;
}

function addPositivePriceCodes(target, priceMap) {
  for (const [key, value] of Object.entries(priceMap || {})) {
    if (!positivePrice(value)) continue;
    const code = extractEodStockItemCode(key) || normalizeCatalogueCode(key);
    if (code) target.add(code);
  }
}

/**
 * Catalogue price means a positive published wholesale or retail rate in any
 * city map. Sibling alias rates are not copied into these maps.
 */
export function publishedCataloguePriceCodes({
  priceMap = {},
  regionPriceMaps = {},
  retailRegionPriceMaps = {},
} = {}) {
  const codes = new Set();
  addPositivePriceCodes(codes, priceMap);
  for (const maps of [regionPriceMaps, retailRegionPriceMaps]) {
    if (!maps || typeof maps !== "object") continue;
    for (const regionMap of Object.values(maps)) {
      if (regionMap && typeof regionMap === "object") addPositivePriceCodes(codes, regionMap);
    }
  }
  return codes;
}

function rememberItem(byCode, row, { fromSheet = false, fromStock = false } = {}) {
  const code = extractEodStockItemCode(row?.item_code || row?.itemCode || row?.code);
  if (!code) return;
  const name = String(row?.item_name || row?.itemName || row?.name || "").trim();
  const category = String(row?.category || "").trim();
  const existing = byCode.get(code);
  if (!existing) {
    byCode.set(code, {
      code,
      name,
      category,
      active: fromSheet || fromStock || (row?.is_active !== false && row?.active !== false),
    });
    return;
  }
  if (fromSheet && name) existing.name = name;
  else if (name && !existing.name) existing.name = name;
  if (fromSheet && category) existing.category = category;
  else if (category && !existing.category) existing.category = category;
  if (fromSheet) existing.active = true;
}

function cityQty(availability, city, code) {
  return Math.max(0, roundEodQty(availableEodStockQty(availability, city, code) || 0));
}

/**
 * Catalogue-code items with positive KSA EOD stock (Riyadh + Dammam + Jeddah,
 * Store folded into Riyadh) and no published catalogue price.
 */
export function inStockUnpricedCatalogueReport({
  master = [],
  sheet = [],
  stockRows = [],
  priceMap = {},
  regionPriceMaps = {},
  retailRegionPriceMaps = {},
  discontinuedCodes = [],
  eodStock = null,
} = {}) {
  const stock = normalizeEodStockAvailability(eodStock);
  const priced = publishedCataloguePriceCodes({ priceMap, regionPriceMaps, retailRegionPriceMaps });
  const discontinued = new Set(
    [...(discontinuedCodes instanceof Set ? discontinuedCodes : discontinuedCodes || [])]
      .map((code) => normalizeCatalogueCode(code))
      .filter(Boolean),
  );
  const byCode = new Map();
  for (const row of master) rememberItem(byCode, row);
  for (const row of stockRows) rememberItem(byCode, row, { fromStock: true });
  for (const row of sheet) rememberItem(byCode, row, { fromSheet: true });

  if (!stock.active) {
    return {
      stockReady: false,
      priceReady: priced.size > 0,
      rows: [],
      summary: {
        missing: 0,
        pricedInStock: 0,
        excludedBuilding: 0,
        excludedDiscontinued: 0,
        excludedNonProduct: 0,
        stockDate: "",
      },
    };
  }

  const inStockCodes = new Set();
  for (const city of ["riyadh", "dammam", "jeddah"]) {
    for (const rawCode of Object.keys(stock.byCity?.[city] || {})) {
      const code = extractEodStockItemCode(rawCode);
      if (code) inStockCodes.add(code);
    }
  }

  const rows = [];
  let pricedInStock = 0;
  let excludedBuilding = 0;
  let excludedDiscontinued = 0;
  let excludedNonProduct = 0;

  for (const code of inStockCodes) {
    const countryQty = countryEodStockQty(stock, code);
    if (!(countryQty > 0)) continue;
    if (!isCatalogueProductCode(code)) {
      excludedNonProduct += 1;
      continue;
    }
    const item = byCode.get(code) || { code, name: code, category: "" };
    if (doNotUse(item.name)) continue;
    if (isBuildingCategory(item.category) || isBuildingMaterialItem({
      item_code: code,
      item_name: item.name,
      category: item.category,
    })) {
      excludedBuilding += 1;
      continue;
    }
    if (discontinued.has(code)) {
      excludedDiscontinued += 1;
      continue;
    }
    if (priced.has(code)) {
      pricedInStock += 1;
      continue;
    }
    rows.push({
      code,
      name: item.name || code,
      category: catalogueCategoryLabel(item.category),
      riyadhQty: cityQty(stock, "riyadh", code),
      dammamQty: cityQty(stock, "dammam", code),
      jeddahQty: cityQty(stock, "jeddah", code),
      countryQty: roundEodQty(countryQty),
      unit: String(stock.units?.[code] || "").trim(),
    });
  }

  rows.sort((a, b) => a.category.localeCompare(b.category) || a.code.localeCompare(b.code));
  return {
    stockReady: true,
    priceReady: priced.size > 0,
    rows,
    summary: {
      missing: rows.length,
      pricedInStock,
      excludedBuilding,
      excludedDiscontinued,
      excludedNonProduct,
      stockDate: stock.stockDate,
    },
  };
}
