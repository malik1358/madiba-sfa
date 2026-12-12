import { isBuildingMaterialItem } from "./pricePayload.js";
import {
  cataloguePacking,
  hasCataloguePacking,
  isCatalogueProductCode,
  normalizeCatalogueCode,
} from "./productCatalogue.js";
import { catalogueCategoryLabel } from "./missingCataloguePhotos.js";

function doNotUse(name) {
  return /do\s*not\s*use+/i.test(String(name || ""));
}

function isBuildingCategory(category) {
  const compact = String(category || "").toLowerCase().replace(/[^a-z]/g, "");
  return compact.includes("buildingmaterial") || compact.includes("buidingmaterial");
}

function positivePriceCodes(priceMap) {
  const codes = new Set();
  for (const [key, value] of Object.entries(priceMap || {})) {
    const amount = Number(String(value ?? "").replace(/,/g, ""));
    if (Number.isFinite(amount) && amount > 0) codes.add(normalizeCatalogueCode(key));
  }
  return codes;
}

function rememberItem(byCode, row, { fromSheet = false } = {}) {
  const code = normalizeCatalogueCode(row?.item_code || row?.code);
  if (!code) return;
  const name = String(row?.item_name || row?.name || "").trim();
  const category = String(row?.category || "").trim();
  const existing = byCode.get(code);
  if (!existing) {
    byCode.set(code, {
      code,
      name,
      category,
      active: fromSheet || (row?.is_active !== false && row?.active !== false),
    });
    return;
  }
  if (name) existing.name = name;
  if (category) existing.category = category;
  if (fromSheet) existing.active = true;
}

/**
 * Resolve packing text the same way as Product Catalogue details:
 * sheet AM Unit description wins; otherwise stock-take pack sizes.
 */
export function resolveCataloguePackingText({
  itemCode,
  packingByCode = {},
  itemsMasterByCode = {},
  productsByCode = {},
  stockTakeByCode = {},
} = {}) {
  const code = normalizeCatalogueCode(itemCode);
  const sheetPacking = String(packingByCode?.[code] || packingByCode?.[itemCode] || "").trim();
  if (sheetPacking) return sheetPacking;
  const fromStock = cataloguePacking(
    itemsMasterByCode?.[code] || itemsMasterByCode?.[itemCode] || {},
    productsByCode?.[code] || productsByCode?.[itemCode] || {},
    stockTakeByCode?.[code] || stockTakeByCode?.[itemCode] || {},
  );
  return String(fromStock.packing || "").trim();
}

/**
 * Priced catalogue products that show "Pack size not available" on the card.
 * Same universe filters as Missing Catalogue Photos (codes, price, BM, do-not-use).
 */
export function missingCataloguePackingReport({
  master = [],
  sheet = [],
  priceMap = {},
  packingByCode = {},
  stockTakeItems = [],
  products = [],
  masterUnits = {},
} = {}) {
  const priced = positivePriceCodes(priceMap);
  const byCode = new Map();
  for (const row of master) rememberItem(byCode, row);
  for (const row of sheet) rememberItem(byCode, row, { fromSheet: true });

  const itemsMasterByCode = Object.fromEntries(
    (master || []).map((row) => [normalizeCatalogueCode(row?.item_code), row]).filter(([code]) => code),
  );
  const productsByCode = Object.fromEntries(
    (products || []).map((row) => [normalizeCatalogueCode(row?.item_code), row]).filter(([code]) => code),
  );
  const stockTakeByCode = Object.fromEntries(
    (stockTakeItems || []).map((row) => [normalizeCatalogueCode(row?.item_code), row]).filter(([code]) => code),
  );
  const packingMap = {};
  for (const [rawCode, packing] of Object.entries(packingByCode || {})) {
    const code = normalizeCatalogueCode(rawCode);
    if (code && String(packing || "").trim()) packingMap[code] = String(packing).trim();
  }

  const rows = [];
  let withPacking = 0;
  let excludedBuilding = 0;
  for (const item of byCode.values()) {
    if (!isCatalogueProductCode(item.code) || !priced.has(item.code)) continue;
    if (doNotUse(item.name)) continue;
    if (isBuildingCategory(item.category) || isBuildingMaterialItem({
      item_code: item.code,
      item_name: item.name,
      category: item.category,
    })) {
      excludedBuilding += 1;
      continue;
    }
    const packing = resolveCataloguePackingText({
      itemCode: item.code,
      packingByCode: packingMap,
      itemsMasterByCode,
      productsByCode,
      stockTakeByCode,
    });
    if (hasCataloguePacking(packing)) {
      withPacking += 1;
      continue;
    }
    const tally = masterUnits?.[item.code] || masterUnits?.[normalizeCatalogueCode(item.code)] || null;
    const tallyMaster = tally && typeof tally === "object"
      ? String(tally.masterUom || tally.tally_alt_uom || "").trim()
      : "";
    const tallyConv = tally && typeof tally === "object"
      ? Number(tally.conv ?? tally.tally_master_unit_conv)
      : null;
    rows.push({
      code: item.code,
      name: item.name || item.code,
      category: catalogueCategoryLabel(item.category),
      tallyMasterUnit: tallyMaster,
      tallyConv: Number.isFinite(tallyConv) && tallyConv > 1 ? tallyConv : null,
    });
  }
  rows.sort((a, b) => a.category.localeCompare(b.category) || a.code.localeCompare(b.code));
  return {
    rows,
    summary: {
      missing: rows.length,
      withPacking,
      excludedBuilding,
    },
  };
}
