/**
 * Maintained discontinue master for products that should not be reordered.
 * Stored in price_catalog_cache (cache_key discontinued_items).
 */

import { normalizeReportItemCode } from "./itemReportIdentity.js";

export const DISCONTINUED_ITEMS_CACHE_KEY = "discontinued_items";
export const DISCONTINUED_ITEMS_VERSION = 1;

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
