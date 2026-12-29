import { applyPriceCodeAliases, PRICE_CODE_ALIASES } from "./itemCodeAliases.js";
import { normalizeCategoryName } from "./categoryIdentity.js";
import { PRICE_CACHE_KEY as DEFAULT_PRICE_CACHE_KEY } from "./priceApiConfig.js";
import { normalizeEodStockAvailability } from "./eodStock.js";
import { resolveStoredOrderSchemes } from "./orderSchemes.js";
import {
  ORDER_QUANTITY_CONTROLS_LOCAL_KEY,
  resolveStoredOrderQuantityControls,
} from "./orderQuantityControls.js";
import {
  DEFAULT_PRICING_REGION,
  PRICING_REGIONS,
  REGION_PRICE_COLUMNS,
  RETAIL_PRICE_COLUMNS,
  SCHEME_COLUMNS,
  VALUE_DISCOUNT_SLABS,
  emptyRegionPriceMaps,
  normalizeValueDiscountSlabs,
  parseDiscountRate,
  withRegionFallbacks,
} from "./regionalPricing.js";

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeText(value) {
  return String(value || "").trim();
}

function looksLikeItemCode(value) {
  return /^[A-Z][A-Z0-9/.-]{3,20}$/i.test(String(value || "").trim());
}

function looksLikeItemName(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (looksLikeItemCode(text)) return false;
  if (/^\d+(\.\d+)?$/.test(text)) return false;
  return text.length >= 3;
}

/**
 * Local-product (LP*) item-code prefix. Catalogue / New Order visibility must not
 * hide an LP code solely for this prefix — use {@link isBuildingMaterialItem}
 * (category + name patterns). Expected Stocked Sales keeps local non-BM
 * items and still drops local building material via `isBuildingMaterialItem`.
 */
export function isExcludedItemCode(value) {
  return normalizeCode(value).startsWith("LP");
}

export function isExcludedCategory(value) {
  const compact = normalizeText(value).toLowerCase().replace(/[^a-z]/g, "");
  return ["buildingmaterial", "buildingmaterials", "buidingmaterial", "buidingmaterials"].includes(compact);
}

export function isMissingOrderCategory(value) {
  const compact = normalizeText(value).toLowerCase().replace(/[^a-z]/g, "");
  return compact === "missingcategory";
}

const PAPER_STATIONERY_NAME_PATTERN = /photocopy|copy\s*paper|\bgsm\b|\breams?\b|(?:\ba4\b.{0,24}\bpaper\b)|(?:\bpaper\b.{0,24}\ba4\b)|\btissues?\b|\btoilet\s*papers?\b|\bkitchen\s*towels?\b|\bnapkins?\b|\bjumbo\s*(?:tissue|roll|papers?)\b|\bpaper\s*jumbo\b/i;
const BUILDING_MATERIAL_NAME_PATTERN = /(?:^|[^a-z0-9])(?:mdf|hdf|osb|hmr|lvl|grade[\s-]*e2|plywood|chipboard|particle\s*boards?|gypsum|plasterboards?|ventilation|ladders?|melamine|blockboards?|sandwich\s*panels?|rebar|concrete|steel\s*mesh|steel\s*bars?|angle\s*irons?|cement\s*boards?|tie\s*rods?|welding\s*rods?|wing\s*nuts?|hessian|jute|curing|mesh|meranti|softwoods?|hardwoods?|timbers?)(?:[^a-z0-9]|$)/i;
const BUILDING_MATERIAL_SHEET_SIZE_PATTERN = /\b\d+(?:\.\d+)?\s*(?:mm|cm|mtr|meter|metre|inch|in)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm|cm|mtr|meter|metre|inch|in)(?:\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm|cm|mtr|meter|metre|inch|in))?\b/i;
const BUILDING_MATERIAL_FAN_PATTERN = /(?:\b\d+\s*-?\s*inch\b|\bportable\b|\bindustrial\b).{0,24}\bfans?\b|\bfans?\b.{0,24}(?:\b\d+\s*-?\s*inch\b|\bportable\b|\bindustrial\b|\bventilation\b)/i;

export function isPaperStationeryName(value) {
  return PAPER_STATIONERY_NAME_PATTERN.test(normalizeText(value));
}

export function isUsableCatalogItemName(value, itemCode = "") {
  const text = normalizeText(value);
  if (!text) return false;
  if (/do\s*not\s*use+/i.test(text)) return false;
  if (looksLikeItemCode(text)) return false;
  if (normalizeCode(text) === normalizeCode(itemCode)) return false;
  return true;
}

/**
 * Prefer live Google Sheet item names over cached/sales names.
 * Uses the sheet label whenever it is a real product name.
 */
export function overlayGoogleSheetItemNames(sheetItems, googleSheetItems) {
  const byCode = new Map();

  (Array.isArray(sheetItems) ? sheetItems : []).forEach((item) => {
    const code = normalizeCode(item?.item_code);
    if (!code) return;
    byCode.set(code, {
      ...item,
      item_code: code,
      item_name: normalizeText(item?.item_name) || code,
      category: normalizeText(item?.category) || "Unclassified",
    });
  });

  (Array.isArray(googleSheetItems) ? googleSheetItems : []).forEach((item) => {
    const code = normalizeCode(item?.item_code);
    const name = normalizeText(item?.item_name);
    if (!code || !isUsableCatalogItemName(name, code)) return;

    const existing = byCode.get(code);
    if (!existing) {
      byCode.set(code, {
        item_code: code,
        item_name: name,
        category: pickCatalogCategory(item.category) || "Unclassified",
        source: item.source || "GOOGLE_SHEET",
      });
      return;
    }

    byCode.set(code, {
      ...existing,
      item_name: name,
      category: pickCatalogCategory(item.category, existing.category) || existing.category || "Unclassified",
      source: "GOOGLE_SHEET",
    });
  });

  return Array.from(byCode.values());
}

export function isBuildingMaterialName(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (isPaperStationeryName(text)) return false;

  const compact = text.toLowerCase().replace(/[^a-z]/g, "");
  if (compact.includes("buildingmaterial") || compact.includes("buidingmaterial")) return true;
  if (/مواد\s*ال?بناء/.test(text)) return true;
  if (BUILDING_MATERIAL_NAME_PATTERN.test(text)) return true;
  if (/\bcement\b/i.test(text)) return true;
  if (BUILDING_MATERIAL_FAN_PATTERN.test(text)) return true;
  if (/\b1220\s*mm\b/i.test(text) && /\b2440\s*mm\b/i.test(text)) return true;
  return BUILDING_MATERIAL_SHEET_SIZE_PATTERN.test(text);
}

export function isBuildingMaterialItem(item) {
  if (item == null) return false;
  if (typeof item !== "object") {
    return !isPaperStationeryName(item)
      && (isExcludedCategory(item) || isBuildingMaterialName(item));
  }

  if (isPaperStationeryName(item.item_name) || isPaperStationeryName(item.name)) {
    return false;
  }

  // LP* alone is not building material — a non-BM category (e.g. Sundry trolley
  // LP00656) must stay on New Order / Product Catalogue when priced.
  return isExcludedCategory(item.category)
    || isMissingOrderCategory(item.category)
    || isBuildingMaterialName(item.item_name)
    || isBuildingMaterialName(item.name);
}

export function isStaleCatalogCategory(value) {
  const compact = normalizeText(value).toLowerCase().replace(/[^a-z]/g, "");
  return compact === "cosmetics" || compact === "cosmetic";
}

export function pickCatalogCategory(...candidates) {
  for (const value of candidates) {
    const text = normalizeText(value);
    if (!text) continue;
    if (["UNCLASSIFIED", "TO_MAP", "TBD", "TODO", "N/A", "NA", "-"].includes(text.toUpperCase())) continue;
    if (isExcludedCategory(text) || isStaleCatalogCategory(text)) continue;
    return normalizeCategoryName(text);
  }
  return "";
}

function toNumber(value) {
  const cleaned = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[^\d.-]/g, "")
    .trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function applyDiscountCodeAliases(discountMap) {
  const aliased = applyPriceCodeAliases(discountMap);
  const next = {};
  Object.entries(aliased || {}).forEach(([code, rate]) => {
    const parsed = parseDiscountRate(rate);
    if (parsed > 0) next[code] = parsed;
  });
  return next;
}

function applyValueDiscountAliases(discountMap) {
  const next = {};
  Object.entries(discountMap || {}).forEach(([code, value]) => {
    const slabs = normalizeValueDiscountSlabs(value);
    const normalized = normalizeCode(code);
    if (normalized && Object.keys(slabs).length) next[normalized] = slabs;
  });

  Object.entries(PRICE_CODE_ALIASES).forEach(([targetCode, sourceCodes]) => {
    const family = [normalizeCode(targetCode), ...(sourceCodes || []).map((code) => normalizeCode(code))].filter(Boolean);
    const donor = family.find((code) => next[code] && Object.keys(next[code]).length);
    if (!donor) return;
    family.forEach((code) => {
      if (!next[code] || !Object.keys(next[code]).length) next[code] = { ...next[donor] };
    });
  });

  return next;
}

function findRegionWholesaleIndex(rows, region, fallbackColumn, maxRows = 5) {
  const regionToken = String(region || "").trim().toLowerCase();
  const otherTokens = PRICING_REGIONS.filter((entry) => entry !== regionToken);
  const fallbackIndex = sheetColumnIndex(fallbackColumn);

  if (fallbackIndex >= 0 && hasDataAtIndex(rows, fallbackIndex)) return fallbackIndex;
  if (!Array.isArray(rows) || rows.length === 0) return fallbackIndex;

  const limit = Math.min(maxRows, rows.length);
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;

    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const header = normalizeHeaderCell(row[columnIndex]);
      if (!header) continue;
      const isWholesale = header.includes("wholesale");
      if (!isWholesale && !header.includes("price")) continue;
      if (otherTokens.some((token) => header.includes(token))) continue;
      if (regionToken && !header.includes(regionToken) && regionToken !== DEFAULT_PRICING_REGION) continue;
      if (regionToken === DEFAULT_PRICING_REGION && otherTokens.some((token) => header.includes(token))) continue;

      const regionAliases = regionToken === "riyadh" ? ["riyadh", "riyad"] : [regionToken];
      const hasRegion = regionAliases.some((token) => token && header.includes(token));
      const score = (hasRegion ? 2000 : 0) + (isWholesale ? 1500 : 400) + (row.length - columnIndex);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = columnIndex;
      }
    }
  }

  if (bestIndex >= 0) return bestIndex;
  return hasDataAtIndex(rows, fallbackIndex) ? fallbackIndex : bestIndex;
}

function findProductCategoryIndex(rows, maxRows = 8) {
  const fallbackIndex = sheetColumnIndex("CP");
  if (!Array.isArray(rows) || rows.length === 0) return fallbackIndex;

  const limit = Math.min(maxRows, rows.length);
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;

    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const header = normalizeHeaderCell(row[columnIndex]);
      if (!header.includes("categor")) continue;
      if (header.includes("prev")) continue;

      const exactProduct = header === "product category";
      const score = (exactProduct ? 3000 : header.includes("product category") ? 2000 : 800)
        + (row.length - columnIndex);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = columnIndex;
      }
    }
  }

  if (bestIndex >= 0) return bestIndex;
  const wideEnough = rows.some((row) => Array.isArray(row) && row.length > fallbackIndex);
  return wideEnough ? fallbackIndex : -1;
}

export function parseCsvToRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const source = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((entry) => entry.some((value) => String(value || "").trim() !== ""));
}

function findValueSlabIndex(rows, threshold, fallbackColumn, maxRows = 8) {
  const amount = Number(threshold);
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  const limit = Math.min(maxRows, Array.isArray(rows) ? rows.length : 0);

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const header = normalizeHeaderCell(row[columnIndex]);
      if (!header.includes("sales value")) continue;
      const match = header.match(/(\d[\d,]*)/);
      if (!match) continue;
      if (Number(match[1].replace(/,/g, "")) !== amount) continue;
      const score = 1000 + (row.length - columnIndex);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = columnIndex;
      }
    }
  }

  if (bestIndex >= 0) return bestIndex;
  const fallbackIndex = sheetColumnIndex(fallbackColumn);
  if (fallbackIndex < 0) return -1;
  const headerLimit = Math.min(8, Array.isArray(rows) ? rows.length : 0);
  for (let rowIndex = 0; rowIndex < headerLimit; rowIndex += 1) {
    const header = normalizeHeaderCell(rows[rowIndex]?.[fallbackIndex]);
    if (!header) continue;
    if (header.includes("cash")) return -1;
    const match = header.match(/(\d[\d,]*)/);
    if (header.includes("sales value") && match && Number(match[1].replace(/,/g, "")) !== amount) return -1;
  }
  const wideEnough = (rows || []).some((row) => Array.isArray(row) && row.length > fallbackIndex);
  return (wideEnough || hasDataAtIndex(rows, fallbackIndex)) ? fallbackIndex : -1;
}

/**
 * Column index for the costing-sheet "CBM/Ctn" header (cubic metres per carton).
 * Prefers a matching header; falls back to column F (Saudi Costing Sheet).
 */
function findCbmPerCtnIndex(rows, maxRows = 8) {
  if (!Array.isArray(rows) || rows.length === 0) return -1;
  const limit = Math.min(maxRows, rows.length);
  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const header = normalizeHeaderCell(row[columnIndex]);
      if (!header || header.includes("total")) continue;
      if (!/\bcbm\b/.test(header)) continue;
      if (/(ctn|carton|\bper\b|\/)/.test(header)) return columnIndex;
    }
  }
  const fallbackIndex = sheetColumnIndex("F");
  if (fallbackIndex < 0) return -1;
  const wideEnough = (rows || []).some((row) => Array.isArray(row) && row.length > fallbackIndex);
  return (wideEnough || hasDataAtIndex(rows, fallbackIndex)) ? fallbackIndex : -1;
}

function findSchemeIndex(rows, aliases, fallbackColumn, maxRows = 5) {
  const headerIndex = findHeaderIndex(rows, aliases, maxRows);
  if (headerIndex >= 0) return headerIndex;
  const fallbackIndex = sheetColumnIndex(fallbackColumn);
  if (fallbackIndex < 0) return -1;
  const wideEnough = (rows || []).some((row) => Array.isArray(row) && row.length > fallbackIndex);
  return (wideEnough || hasDataAtIndex(rows, fallbackIndex)) ? fallbackIndex : -1;
}

function normalizeCatalogResult(
  priceMap,
  regionPriceMaps,
  cashDiscountMap,
  valueDiscountMap,
  sheetItems,
  schemes,
  retailRegionPriceMaps,
  quantityControls,
  eodStock,
  cbmPerCtnMap,
  buildingMaterialCodes = null,
) {
  // Publish only codes that carry their own positive sheet rate. Do not copy
  // PRICE_CODE_ALIASES sibling rates into the catalogue maps (e.g. stock-out
  // A003946 must not inherit A006297). Order-time lookupPositiveRate still
  // resolves family rates for existing lines / history.
  const publishedRegions = {};
  PRICING_REGIONS.forEach((region) => {
    publishedRegions[region] = regionPriceMaps?.[region] || {};
  });

  const resolvedRegions = withRegionFallbacks(publishedRegions, priceMap || {});
  const resolvedPriceMap = resolvedRegions.riyadh;
  const excludedCodes = new Set();
  const keptSheetItems = [];

  (buildingMaterialCodes instanceof Set ? buildingMaterialCodes : []).forEach((code) => {
    const normalized = normalizeCode(code);
    if (normalized) excludedCodes.add(normalized);
  });

  (Array.isArray(sheetItems) ? sheetItems : []).forEach((item) => {
    const code = normalizeCode(item?.item_code);
    if (isBuildingMaterialItem(item)) {
      if (code) excludedCodes.add(code);
      return;
    }
    keptSheetItems.push(item);
  });

  function stripExcludedCodes(target) {
    const next = { ...(target || {}) };
    Object.keys(next).forEach((rawCode) => {
      const code = normalizeCode(rawCode);
      if (excludedCodes.has(code)) {
        delete next[rawCode];
      }
    });
    return next;
  }

  const resolvedCbmPerCtnMap = {};
  Object.entries(cbmPerCtnMap && typeof cbmPerCtnMap === "object" && !Array.isArray(cbmPerCtnMap) ? cbmPerCtnMap : {})
    .forEach(([rawCode, rawCbm]) => {
      const code = normalizeCode(rawCode);
      const cbm = toNumber(rawCbm);
      if (!code || !(cbm > 0) || excludedCodes.has(code)) return;
      resolvedCbmPerCtnMap[code] = cbm;
    });

  function stripExcludedPositivePrices(target) {
    const next = {};
    Object.entries(stripExcludedCodes(target)).forEach(([rawCode, rate]) => {
      const positive = toNumber(rate);
      // Catalogue / sync publish only finite positive sheet rates.
      if (!(positive > 0)) return;
      next[rawCode] = positive;
    });
    return next;
  }

  const resolvedQuantityControls = quantityControls === undefined
    ? resolveStoredOrderQuantityControls(null)
    : resolveStoredOrderQuantityControls(
      Array.isArray(quantityControls) ? { controls: quantityControls } : quantityControls,
    );

  return {
    priceMap: stripExcludedPositivePrices(resolvedPriceMap),
    regionPriceMaps: {
      riyadh: stripExcludedPositivePrices(resolvedRegions.riyadh),
      dammam: stripExcludedPositivePrices(resolvedRegions.dammam),
      jeddah: stripExcludedPositivePrices(resolvedRegions.jeddah),
    },
    retailRegionPriceMaps: Object.fromEntries(PRICING_REGIONS.map((region) => [
      region, stripExcludedPositivePrices(retailRegionPriceMaps?.[region] || {}),
    ])),
    cashDiscountMap: stripExcludedCodes(applyDiscountCodeAliases(cashDiscountMap)),
    valueDiscountMap: stripExcludedCodes(applyValueDiscountAliases(valueDiscountMap)),
    sheetItems: keptSheetItems,
    schemes: resolveStoredOrderSchemes({ schemes }),
    quantityControls: resolvedQuantityControls,
    eodStock: normalizeEodStockAvailability(eodStock),
    cbmPerCtnMap: resolvedCbmPerCtnMap,
  };
}

function normalizeHeaderCell(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[()]/g, " ")
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ");
}

function headerCellMatches(cell, alias) {
  const normalizedCell = normalizeHeaderCell(cell);
  const normalizedAlias = normalizeHeaderCell(alias);

  if (!normalizedCell || !normalizedAlias) return false;
  if (normalizedCell === normalizedAlias) return true;
  return normalizedCell.includes(normalizedAlias) || normalizedAlias.includes(normalizedCell);
}

function findHeaderIndex(rows, aliases, maxRows = 5) {
  if (!Array.isArray(rows) || rows.length === 0) return -1;
  const limit = Math.min(maxRows, rows.length);
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;

    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const matchedAliasIndex = aliases.findIndex((alias) => headerCellMatches(row[columnIndex], alias));
      if (matchedAliasIndex < 0) continue;

      const score = (aliases.length - matchedAliasIndex) * 1000 + (row.length - columnIndex);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = columnIndex;
      }
    }
  }

  return bestIndex;
}

function sheetCell(row, index) {
  if (!Array.isArray(row) || index < 0) return "";
  return row[index] ?? "";
}

function sheetColumnIndex(columnName) {
  const name = String(columnName || "").trim().toUpperCase();
  let index = 0;

  for (let i = 0; i < name.length; i += 1) {
    const charCode = name.charCodeAt(i);
    if (charCode < 65 || charCode > 90) return -1;
    index = (index * 26) + (charCode - 64);
  }

  return index > 0 ? index - 1 : -1;
}

function isRowLike(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  return [
    "item_code",
    "itemCode",
    "code",
    "item_name",
    "itemName",
    "name",
    "category",
    "CO",
    "CP",
    "CB",
    "CM",
    "CL",
    "rate",
    "price",
    "C",
    "B",
  ].some((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function scoreSheetName(value) {
  const text = normalizeText(value);
  if (!text) return -1;
  if (looksLikeItemCode(text)) return -1;
  if (/^\d+(\.\d+)?$/.test(text)) return -1;
  return text.length;
}

function hasDataAtIndex(rows, index, maxRows = 50) {
  if (!Array.isArray(rows) || index < 0) return false;
  const limit = Math.min(rows.length, maxRows);

  for (let rowIndex = 0; rowIndex < limit; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!Array.isArray(row) || row.length <= index) continue;
    if (String(row[index] ?? "").trim() !== "") return true;
  }

  return false;
}

export function parsePricePayload(payload) {
  const priceMap = {};
  const regionPriceMaps = emptyRegionPriceMaps();
  const retailRegionPriceMaps = emptyRegionPriceMaps();
  const cashDiscountMap = {};
  const valueDiscountMap = {};
  const cbmPerCtnMap = {};
  const sheetItems = [];
  const seen = new Set();
  const buildingMaterialCodes = new Set();

  function markBuildingMaterial(rawCode) {
    const code = normalizeCode(rawCode);
    if (code) buildingMaterialCodes.add(code);
  }

  function upsertSheetItem(rawCode, rawName, rawCategory) {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const name = normalizeText(rawName);
    const category = normalizeText(rawCategory);
    if (isBuildingMaterialItem({ item_code: code, item_name: name, category })) {
      markBuildingMaterial(code);
      return;
    }
    const key = `${code}::${name}::${category}`;
    if (seen.has(key)) return;

    seen.add(key);
    sheetItems.push({
      item_code: code,
      item_name: name || code,
      category: category || "Unclassified",
      source: "PRICE_SHEET",
    });
  }

  function addMappedRate(targetMap, rawCode, rawRate) {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const nextRate = toNumber(rawRate);
    const hasCurrent = Object.prototype.hasOwnProperty.call(targetMap, code);
    const currentRate = hasCurrent ? toNumber(targetMap[code]) : 0;

    // Keep a usable rate once discovered; do not downgrade it to zero.
    if (currentRate > 0 && nextRate <= 0) return;

    if (nextRate > 0 || !hasCurrent) {
      targetMap[code] = nextRate;
    }
  }

  function addRate(rawCode, rawRate, region = DEFAULT_PRICING_REGION) {
    const resolvedRegion = PRICING_REGIONS.includes(region) ? region : DEFAULT_PRICING_REGION;
    addMappedRate(regionPriceMaps[resolvedRegion], rawCode, rawRate);
    if (resolvedRegion === DEFAULT_PRICING_REGION) {
      addMappedRate(priceMap, rawCode, rawRate);
    }
  }

  function addDiscount(targetMap, rawCode, rawDiscount) {
    const code = normalizeCode(rawCode);
    if (!code) return;

    const nextRate = parseDiscountRate(rawDiscount);
    if (nextRate > 0) {
      targetMap[code] = nextRate;
    }
  }

  function addCbmPerCtn(rawCode, rawCbm) {
    const code = normalizeCode(rawCode);
    if (!code) return;
    const cbm = toNumber(rawCbm);
    if (cbm > 0) cbmPerCtnMap[code] = cbm;
  }

  function addValueSlab(rawCode, threshold, rawDiscount) {
    const code = normalizeCode(rawCode);
    if (!code) return;
    const nextRate = parseDiscountRate(rawDiscount);
    if (!(nextRate > 0)) return;
    const current = valueDiscountMap[code] && typeof valueDiscountMap[code] === "object"
      ? valueDiscountMap[code]
      : {};
    valueDiscountMap[code] = { ...current, [String(threshold)]: nextRate };
  }

  function ingestValueDiscountMap(source) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return;
    Object.entries(source).forEach(([code, rate]) => {
      const slabs = normalizeValueDiscountSlabs(rate);
      Object.entries(slabs).forEach(([threshold, slabRate]) => addValueSlab(code, threshold, slabRate));
    });
  }

  function ingestRegionMaps(source) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return;
    PRICING_REGIONS.forEach((region) => {
      const regionMap = source[region];
      if (!regionMap || typeof regionMap !== "object" || Array.isArray(regionMap)) return;
      Object.entries(regionMap).forEach(([code, rate]) => addRate(code, rate, region));
    });
  }

  function ingestDiscountMap(targetMap, source) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return;
    Object.entries(source).forEach(([code, rate]) => addDiscount(targetMap, code, rate));
  }

  function readAny(source, keys) {
    if (!source || typeof source !== "object") return "";
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && String(value).trim() !== "") {
        return String(value).trim();
      }
    }
    return "";
  }

  function walk(value) {
    if (!value) return;

    if (Array.isArray(value)) {
      if (value.length && Array.isArray(value[0])) {
        const headerCodeIndex = findHeaderIndex(value, [
          "item code",
          "item_code",
          "item",
          "code",
          "sku",
          "product code",
        ]);
        const headerNameIndex = findHeaderIndex(value, [
          "item name",
          "item_name",
          "name",
          "description",
          "product",
          "product name",
        ]);
        const headerCategoryIndex = findProductCategoryIndex(value, 8);
        const headerRateIndex = findHeaderIndex(value, [
          "wholesale price without vat riyadh",
          "wholesale price riyadh",
          "wholesale price",
          "wholesale price riyal",
          "wholesale price rial",
          "wholesale price saudi riyal",
          "selling price",
          "approx selling price",
          "approx selling price w o vat",
          "rate",
          "price",
          "unit price",
          "mrp",
        ]);

        const codeIndex = sheetColumnIndex("B");
        const nameIndex = sheetColumnIndex("C");
        const categoryIndex = sheetColumnIndex("CP");
        const rateIndex = sheetColumnIndex("D");
        const riyadhIndex = findRegionWholesaleIndex(value, "riyadh", REGION_PRICE_COLUMNS.riyadh);
        const dammamIndex = findRegionWholesaleIndex(value, "dammam", REGION_PRICE_COLUMNS.dammam);
        const jeddahIndex = findRegionWholesaleIndex(value, "jeddah", REGION_PRICE_COLUMNS.jeddah);
        const cashDiscountIndex = findSchemeIndex(value, [
          "cash discount",
          "cash disc",
        ], SCHEME_COLUMNS.cashDiscount, 8);
        const cbmPerCtnIndex = findCbmPerCtnIndex(value, 8);
        const valueSlabIndexes = VALUE_DISCOUNT_SLABS.map((threshold) => ({
          threshold,
          index: findValueSlabIndex(value, threshold, SCHEME_COLUMNS[`valueDiscount${threshold}`]),
        }));

        const itemCodeIndex = headerCodeIndex >= 0 ? headerCodeIndex : (hasDataAtIndex(value, codeIndex) ? codeIndex : -1);
        const itemNameIndex = headerNameIndex >= 0 ? headerNameIndex : (hasDataAtIndex(value, nameIndex) ? nameIndex : -1);
        const resolvedCategoryIndex = headerCategoryIndex >= 0
          ? headerCategoryIndex
          : (hasDataAtIndex(value, categoryIndex) ? categoryIndex : -1);
        const resolvedRateIndex = riyadhIndex >= 0
          ? riyadhIndex
          : (headerRateIndex >= 0 ? headerRateIndex : (hasDataAtIndex(value, rateIndex) ? rateIndex : -1));

        value.forEach((row) => {
          if (!Array.isArray(row)) return;

          const isHeaderRow = row.some((cell) => {
            const header = normalizeHeaderCell(cell);
            return ["item code", "item name", "item", "rate", "price", "category", "item category"].includes(header);
          });
          if (isHeaderRow) return;

          const rawExplicitCode = itemCodeIndex >= 0 ? sheetCell(row, itemCodeIndex) : "";
          const explicitCode = looksLikeItemCode(rawExplicitCode) ? normalizeCode(rawExplicitCode) : "";
          const codeCandidates = row.filter((cell) => looksLikeItemCode(cell)).map((cell) => normalizeCode(cell));
          const code = explicitCode || codeCandidates.find(Boolean) || "";
          if (!code) return;

          const codeCellIndex = explicitCode
            ? itemCodeIndex
            : row.findIndex((cell) => normalizeCode(cell) === code);

          const explicitName = itemNameIndex >= 0 ? normalizeText(sheetCell(row, itemNameIndex)) : "";
          const nameCandidate = explicitName || row
            .map((cell, index) => ({ cell, index }))
            .filter(({ index }) => index !== codeCellIndex)
            .filter(({ cell }) => looksLikeItemName(cell))
            .sort((a, b) => scoreSheetName(b.cell) - scoreSheetName(a.cell))[0]?.cell || "";
          const rawName = normalizeText(nameCandidate) && normalizeCode(nameCandidate) !== code ? normalizeText(nameCandidate) : "";

          const explicitCategory = resolvedCategoryIndex >= 0 ? normalizeText(sheetCell(row, resolvedCategoryIndex)) : "";
          const categoryCandidate = explicitCategory || row.find((cell) => /electronics|fridge|freezer|air conditioner|ac|window/i.test(String(cell || ""))) || "";
          const rawCategory = normalizeText(categoryCandidate);

          const rawRate = sheetCell(row, resolvedRateIndex) || row.find((cell) => Number.isFinite(Number(String(cell).replace(/,/g, "")))) || "";
          const riyadhRate = riyadhIndex >= 0 ? sheetCell(row, riyadhIndex) : rawRate;
          const dammamRate = dammamIndex >= 0 ? sheetCell(row, dammamIndex) : "";
          const jeddahRate = jeddahIndex >= 0 ? sheetCell(row, jeddahIndex) : "";

          const itemName = rawName || code;
          const itemCategory = rawCategory || "Unclassified";
          if (isBuildingMaterialItem({ item_code: code, item_name: itemName, category: itemCategory })) {
            markBuildingMaterial(code);
            return;
          }

          upsertSheetItem(code, itemName, itemCategory);
          addRate(code, riyadhRate || rawRate, "riyadh");
          addRate(code, dammamRate, "dammam");
          addRate(code, jeddahRate, "jeddah");
          PRICING_REGIONS.forEach((region) => {
            const retailRate = sheetCell(row, sheetColumnIndex(RETAIL_PRICE_COLUMNS[region]));
            if (toNumber(retailRate) > 0) addMappedRate(retailRegionPriceMaps[region], code, retailRate);
          });
          if (cashDiscountIndex >= 0) addDiscount(cashDiscountMap, code, sheetCell(row, cashDiscountIndex));
          if (cbmPerCtnIndex >= 0) addCbmPerCtn(code, sheetCell(row, cbmPerCtnIndex));
          valueSlabIndexes.forEach(({ threshold, index }) => {
            if (index >= 0) addValueSlab(code, threshold, sheetCell(row, index));
          });
        });
        return;
      }

      value.forEach((entry) => walk(entry));
      return;
    }

    if (typeof value !== "object") return;

    if (isRowLike(value)) {
      const code = readAny(value, ["item_code", "itemCode", "code", "B", "Item Code", "ITEM CODE", "sku", "SKU"]);
      const name = readAny(value, ["item_name", "itemName", "name", "C", "Item Name", "ITEM NAME", "description", "Description"]);
      const category = readAny(value, ["product_category", "productCategory", "CP", "Product Category", "category", "item_category", "CO", "Category", "ITEM CATEGORY", "Item Category", "group", "Group", "item_group", "Item Group"]);
      const rate = readAny(value, ["rate", "price", "RATE", "Price", "CB", "CF", "D", "Selling Rate"]);
      const cashDiscount = readAny(value, ["cashDiscount", "cash_discount", "Cash Discount", "CO", "CM"]);
      const value2000 = readAny(value, ["valueDiscount2000", "Sales Value > 2000 SAR"]);
      const value5000 = readAny(value, ["valueDiscount5000", "valueDiscount", "value_discount", "Sales Value > 5000 SAR"]);
      const value10000 = readAny(value, ["valueDiscount10000", "Sales Value > 10000 SAR", "Sales Value > 10000"]);

      if (code) {
        if (isBuildingMaterialItem({ item_code: code, item_name: name, category })) {
          markBuildingMaterial(code);
        } else {
          addRate(code, rate, "riyadh");
          addRate(code, readAny(value, ["dammam", "CF"]), "dammam");
          addRate(code, readAny(value, ["jeddah", "CJ"]), "jeddah");
          addDiscount(cashDiscountMap, code, cashDiscount);
          addCbmPerCtn(code, readAny(value, ["cbmPerCtn", "cbm_per_ctn", "CBM/Ctn", "CBM / Ctn", "CBM/CTN"]));
          addValueSlab(code, 2000, value2000);
          addValueSlab(code, 5000, value5000);
          addValueSlab(code, 10000, value10000);
          upsertSheetItem(code, name, category);
        }
      }
    }

    Object.entries(value).forEach(([key, entry]) => {
      if (["priceMap", "prices"].includes(key) && entry && typeof entry === "object" && !Array.isArray(entry)) {
        Object.entries(entry).forEach(([code, rate]) => addRate(code, rate, "riyadh"));
        return;
      }

      if (["regionPriceMaps", "priceMaps", "pricesByRegion"].includes(key)) {
        ingestRegionMaps(entry);
        return;
      }

      if (key === "retailRegionPriceMaps") {
        PRICING_REGIONS.forEach((region) => {
          Object.entries(entry?.[region] || {}).forEach(([code, rate]) => {
            if (toNumber(rate) > 0) addMappedRate(retailRegionPriceMaps[region], code, rate);
          });
        });
        return;
      }

      if (["cashDiscountMap", "cashDiscounts"].includes(key)) {
        ingestDiscountMap(cashDiscountMap, entry);
        return;
      }

      if (["valueDiscountMap", "valueDiscounts"].includes(key)) {
        ingestValueDiscountMap(entry);
        return;
      }

      if (key === "cbmPerCtnMap") {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          Object.entries(entry).forEach(([code, cbm]) => addCbmPerCtn(code, cbm));
        }
        return;
      }

      if (["data", "rows", "result", "items", "sheetItems", "sheetData", "values"].includes(key)) {
        walk(entry);
        return;
      }

      if (typeof entry === "object") {
        walk(entry);
      }
    });
  }

  if (Array.isArray(payload)) {
    walk(payload);
    return normalizeCatalogResult(
      priceMap,
      regionPriceMaps,
      cashDiscountMap,
      valueDiscountMap,
      sheetItems,
      undefined,
      retailRegionPriceMaps,
      undefined,
      undefined,
      cbmPerCtnMap,
      buildingMaterialCodes,
    );
  }

  if (payload && typeof payload === "object") {
    walk(payload);

    Object.entries(payload).forEach(([key, value]) => {
      if (typeof value !== "object" || value === null) {
        addRate(key, value, "riyadh");
      }
    });

    return normalizeCatalogResult(
      priceMap,
      regionPriceMaps,
      cashDiscountMap,
      valueDiscountMap,
      sheetItems,
      payload.schemes,
      retailRegionPriceMaps,
      payload.quantityControls,
      payload.eodStock,
      cbmPerCtnMap,
      buildingMaterialCodes,
    );
  }

  return normalizeCatalogResult(
    priceMap,
    regionPriceMaps,
    cashDiscountMap,
    valueDiscountMap,
    sheetItems,
    undefined,
    retailRegionPriceMaps,
    undefined,
    undefined,
    cbmPerCtnMap,
    buildingMaterialCodes,
  );
}

function readCached(cacheKey) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed.priceMap || typeof parsed.priceMap !== "object") return null;
    return normalizeCatalogResult(
      parsed.priceMap,
      parsed.regionPriceMaps,
      parsed.cashDiscountMap,
      parsed.valueDiscountMap,
      Array.isArray(parsed.sheetItems) ? parsed.sheetItems : [],
      parsed.schemes,
      parsed.retailRegionPriceMaps,
      parsed.quantityControls,
      parsed.eodStock,
      parsed.cbmPerCtnMap,
    );
  } catch {
    return null;
  }
}

function writeCached(cacheKey, data) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(cacheKey, JSON.stringify(data));
    if (Array.isArray(data?.quantityControls)) {
      window.localStorage.setItem(ORDER_QUANTITY_CONTROLS_LOCAL_KEY, JSON.stringify({
        controls: data.quantityControls,
        savedAt: new Date().toISOString(),
      }));
    }
  } catch {
    // Ignore storage write failures.
  }
}

function clearCached(cacheKey) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(cacheKey);
  } catch {
    // Ignore storage removal failures.
  }
}

export async function loadPricePayload(apiUrl, cacheKey = DEFAULT_PRICE_CACHE_KEY) {
  const cached = readCached(cacheKey);
  clearCached(cacheKey);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(apiUrl, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Price API failed with ${response.status}`);
      }

      const data = await response.json().catch(() => null);
      if (!data) {
        throw new Error("Price API returned invalid JSON");
      }
      const parsed = data && typeof data === "object" && data.priceMap && typeof data.priceMap === "object"
        ? normalizeCatalogResult(
            data.priceMap,
            data.regionPriceMaps,
            data.cashDiscountMap,
            data.valueDiscountMap,
            Array.isArray(data.sheetItems) ? data.sheetItems : [],
            data.schemes,
            data.retailRegionPriceMaps,
            data.quantityControls,
            data.eodStock,
            data.cbmPerCtnMap,
          )
        : parsePricePayload(data || {});

      if (Object.keys(parsed.priceMap).length === 0) {
        throw new Error("Price API returned no prices");
      }

      writeCached(cacheKey, parsed);
      return parsed;
    } catch {
      // Retry once before falling back to cache.
    }
  }

  if (cached && Object.keys(cached.priceMap || {}).length > 0) {
    return cached;
  }

  throw new Error("Unable to load prices.");
}
