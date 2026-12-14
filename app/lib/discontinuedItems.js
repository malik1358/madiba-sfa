/**
 * Maintained discontinue master for products that should not be reordered.
 * Stored in price_catalog_cache (cache_key discontinued_items).
 */

import { normalizeReportItemCode } from "./itemReportIdentity.js";

export const DISCONTINUED_ITEMS_CACHE_KEY = "discontinued_items";
export const DISCONTINUED_ITEMS_VERSION = 1;
/** Import item master Google Sheet (Discontinue column). */
export const ITEM_MASTER_DISCONTINUE_SHEET_ID =
  process.env.ITEM_MASTER_DISCONTINUE_SHEET_ID
  || "1IFzX8MOGdw7Ksq3Bmg1UOfdx4iSDBm4jNfW4EylNenU";
export const ITEM_MASTER_DISCONTINUE_SHEET_GID =
  process.env.ITEM_MASTER_DISCONTINUE_SHEET_GID || "1392445373";
export const DISCONTINUED_SHEET_SOURCE = "item-master-sheet";
export const DISCONTINUED_SHEET_REASON = "Item master sheet Discontinue=Yes";

export function normalizeDiscontinuedItemCode(value) {
  return normalizeReportItemCode(value);
}

export function normalizeDiscontinuedItem(raw = {}) {
  const itemCode = normalizeDiscontinuedItemCode(raw.itemCode || raw.item_code || raw.code);
  if (!itemCode) return null;
  const itemName = String(raw.itemName || raw.item_name || raw.name || "").trim();
  const reason = String(raw.reason || "").trim();
  const discontinuedAt = String(raw.discontinuedAt || raw.discontinued_at || "").trim();
  const discontinuedBy = String(raw.discontinuedBy || raw.discontinued_by || "").trim();
  const active = raw.active === false ? false : true;
  return {
    itemCode,
    itemName: itemName || itemCode,
    reason,
    discontinuedAt: discontinuedAt || null,
    discontinuedBy: discontinuedBy || null,
    active,
  };
}

export function normalizeDiscontinuedItemsMaster(source = {}) {
  const root = source && typeof source === "object" && !Array.isArray(source)
    ? (source.items || source.master || source)
    : source;
  const list = Array.isArray(root)
    ? root
    : Array.isArray(root?.items)
      ? root.items
      : [];
  const byCode = new Map();
  list.forEach((raw) => {
    const item = normalizeDiscontinuedItem(raw);
    if (!item || !item.active) return;
    byCode.set(item.itemCode, item);
  });
  const items = [...byCode.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  return {
    version: DISCONTINUED_ITEMS_VERSION,
    items,
  };
}

export function resolveStoredDiscontinuedItems(priceMap) {
  if (!priceMap || typeof priceMap !== "object") {
    return normalizeDiscontinuedItemsMaster({});
  }
  if (Array.isArray(priceMap.items) || Array.isArray(priceMap)) {
    return normalizeDiscontinuedItemsMaster(priceMap);
  }
  if (priceMap.master && typeof priceMap.master === "object") {
    return normalizeDiscontinuedItemsMaster(priceMap.master);
  }
  return normalizeDiscontinuedItemsMaster(priceMap);
}

export function discontinuedItemCodeSet(master = {}) {
  const normalized = normalizeDiscontinuedItemsMaster(master);
  return new Set(normalized.items.map((item) => item.itemCode));
}

export function isDiscontinuedItemCode(itemCode, masterOrSet = null) {
  const code = normalizeDiscontinuedItemCode(itemCode);
  if (!code) return false;
  if (masterOrSet instanceof Set) return masterOrSet.has(code);
  const set = discontinuedItemCodeSet(masterOrSet);
  return set.has(code);
}

export function upsertDiscontinuedItem(master = {}, nextItem = {}, { now = new Date() } = {}) {
  const normalized = normalizeDiscontinuedItemsMaster(master);
  const item = normalizeDiscontinuedItem({
    ...nextItem,
    discontinuedAt: nextItem.discontinuedAt || now.toISOString(),
    active: true,
  });
  if (!item) return normalized;
  const items = normalized.items.filter((row) => row.itemCode !== item.itemCode);
  items.push(item);
  items.sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  return { version: DISCONTINUED_ITEMS_VERSION, items };
}

export function removeDiscontinuedItem(master = {}, itemCode = "") {
  const code = normalizeDiscontinuedItemCode(itemCode);
  const normalized = normalizeDiscontinuedItemsMaster(master);
  if (!code) return normalized;
  return {
    version: DISCONTINUED_ITEMS_VERSION,
    items: normalized.items.filter((row) => row.itemCode !== code),
  };
}

function normalizeHeaderKey(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function isDiscontinueYes(value) {
  const raw = String(value || "").trim().toLowerCase();
  return raw === "yes" || raw === "y" || raw === "true" || raw === "1";
}

function preferItemName(candidates = [], code = "") {
  const names = [...new Set(
    (candidates || []).map((value) => String(value || "").trim()).filter(Boolean),
  )];
  if (!names.length) return code || "";
  const withoutDoNotUse = names.find((name) => !/do\s*not\s*use/i.test(name));
  return withoutDoNotUse || names[0];
}

/**
 * Parse Import Item Master CSV rows (header + body) into discontinued items.
 * Column "Discontinue" = Yes marks the Article No.
 */
export function parseDiscontinuedItemsFromItemMasterRows(rows = [], {
  now = new Date(),
  source = DISCONTINUED_SHEET_SOURCE,
  reason = DISCONTINUED_SHEET_REASON,
} = {}) {
  const matrix = Array.isArray(rows) ? rows : [];
  if (matrix.length < 2) return [];

  const header = (matrix[0] || []).map((cell) => normalizeHeaderKey(cell));
  const articleIdx = header.findIndex((cell) => (
    cell === "article no"
    || cell === "article"
    || cell === "item code"
    || cell === "item_code"
  ));
  const nameIdx = header.findIndex((cell) => (
    cell === "article name"
    || cell === "article common name"
    || cell === "item name"
    || cell === "item_name"
  ));
  const discontinueIdx = header.findIndex((cell) => (
    cell === "discontinue"
    || cell === "discontinued"
  ));
  if (articleIdx < 0 || discontinueIdx < 0) return [];

  const byCode = new Map();
  for (let index = 1; index < matrix.length; index += 1) {
    const row = matrix[index] || [];
    if (!isDiscontinueYes(row[discontinueIdx])) continue;
    const itemCode = normalizeDiscontinuedItemCode(row[articleIdx]);
    if (!itemCode) continue;
    const itemName = String(row[nameIdx] || "").trim();
    const existing = byCode.get(itemCode) || { itemCode, names: [] };
    if (itemName) existing.names.push(itemName);
    byCode.set(itemCode, existing);
  }

  const discontinuedAt = now instanceof Date ? now.toISOString() : String(now || new Date().toISOString());
  return [...byCode.values()]
    .map((entry) => normalizeDiscontinuedItem({
      itemCode: entry.itemCode,
      itemName: preferItemName(entry.names, entry.itemCode),
      reason,
      discontinuedAt,
      discontinuedBy: source,
      active: true,
    }))
    .filter(Boolean)
    .sort((a, b) => a.itemCode.localeCompare(b.itemCode));
}

/**
 * Merge sheet Yes codes into the master.
 * Sheet-sourced rows (discontinuedBy = item-master-sheet) that are no longer Yes are removed.
 * Manual discontinue rows are kept.
 */
export function mergeDiscontinuedItemsFromSheet(master = {}, sheetItems = [], {
  now = new Date(),
  source = DISCONTINUED_SHEET_SOURCE,
} = {}) {
  const current = normalizeDiscontinuedItemsMaster(master);
  const sheetList = (sheetItems || [])
    .map((row) => normalizeDiscontinuedItem(row))
    .filter(Boolean);
  const sheetCodes = new Set(sheetList.map((row) => row.itemCode));

  const keptManual = current.items.filter((row) => {
    if (row.discontinuedBy === source) return false;
    return true;
  });

  const byCode = new Map();
  keptManual.forEach((row) => byCode.set(row.itemCode, row));
  sheetList.forEach((row) => {
    const previous = byCode.get(row.itemCode);
    byCode.set(row.itemCode, normalizeDiscontinuedItem({
      ...row,
      itemName: preferItemName([row.itemName, previous?.itemName], row.itemCode),
      reason: row.reason || DISCONTINUED_SHEET_REASON,
      discontinuedBy: source,
      discontinuedAt: row.discontinuedAt
        || previous?.discontinuedAt
        || (now instanceof Date ? now.toISOString() : String(now || "")),
      active: true,
    }));
  });

  const items = [...byCode.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
  return {
    version: DISCONTINUED_ITEMS_VERSION,
    items,
    summary: {
      sheetYesCount: sheetCodes.size,
      retainedManualCount: keptManual.filter((row) => !sheetCodes.has(row.itemCode)).length,
      totalCount: items.length,
      removedSheetCount: current.items.filter(
        (row) => row.discontinuedBy === source && !sheetCodes.has(row.itemCode),
      ).length,
    },
  };
}
