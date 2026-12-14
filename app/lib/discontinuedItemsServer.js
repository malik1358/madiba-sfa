import {
  DISCONTINUED_ITEMS_CACHE_KEY,
  normalizeDiscontinuedItemsMaster,
  resolveStoredDiscontinuedItems,
  upsertDiscontinuedItem,
  removeDiscontinuedItem,
} from "./discontinuedItems.js";

export async function loadDiscontinuedItemsMaster(admin) {
  const { data, error } = await admin
    .from("price_catalog_cache")
    .select("price_map,updated_at")
    .eq("cache_key", DISCONTINUED_ITEMS_CACHE_KEY)
    .maybeSingle();
  if (error) throw error;
  const configured = Boolean(data?.price_map && typeof data.price_map === "object");
  return {
    master: configured
      ? resolveStoredDiscontinuedItems(data.price_map)
      : normalizeDiscontinuedItemsMaster({}),
    configured,
    updatedAt: data?.updated_at || null,
  };
}

export async function saveDiscontinuedItemsMaster(admin, master) {
  const normalized = normalizeDiscontinuedItemsMaster(master);
  const nowIso = new Date().toISOString();
  const { error } = await admin.from("price_catalog_cache").upsert(
    {
      cache_key: DISCONTINUED_ITEMS_CACHE_KEY,
      price_map: { master: normalized },
      sheet_items: [],
      source_synced_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: "cache_key" },
  );
  if (error) throw error;
  return { master: normalized, updatedAt: nowIso };
}

export async function addDiscontinuedItem(admin, item, { now = new Date() } = {}) {
  const current = await loadDiscontinuedItemsMaster(admin);
  const master = upsertDiscontinuedItem(current.master, item, { now });
  return saveDiscontinuedItemsMaster(admin, master);
}

export async function deleteDiscontinuedItem(admin, itemCode) {
  const current = await loadDiscontinuedItemsMaster(admin);
  const master = removeDiscontinuedItem(current.master, itemCode);
  return saveDiscontinuedItemsMaster(admin, master);
}
