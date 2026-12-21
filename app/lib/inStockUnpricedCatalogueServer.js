import { discontinuedItemCodeSet } from "./discontinuedItems.js";
import { loadDiscontinuedItemsMaster } from "./discontinuedItemsServer.js";
import {
  EOD_STOCK_DATASET_KEY,
  buildEodStockAvailability,
  eodStockNeedsParserUpgrade,
  readEodStockDataset,
} from "./eodStock.js";
import { repairEodStockDatasetFromCityFiles } from "./eodStockServer.js";
import { inStockUnpricedCatalogueReport } from "./inStockUnpricedCatalogue.js";
import { loadMasterUnitConvMap } from "./masterUnitQtyServer.js";

async function readAll(admin, table, columns, orderColumn = "item_code") {
  const rows = [];
  for (let start = 0; ; start += 1000) {
    let query = admin.from(table).select(columns).range(start, start + 999);
    if (orderColumn) query = query.order(orderColumn);
    const result = await query;
    if (result.error) throw result.error;
    rows.push(...(result.data || []));
    if ((result.data || []).length < 1000) return rows;
  }
}

async function loadEodDataset(admin, warnings) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", EOD_STOCK_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  let dataset = null;
  try {
    dataset = readEodStockDataset(data?.setting_value);
  } catch (parseError) {
    warnings.push(`EOD stock snapshot could not be read: ${parseError.message}`);
    return null;
  }
  if (dataset && eodStockNeedsParserUpgrade(dataset)) {
    try {
      const repaired = await repairEodStockDatasetFromCityFiles(admin, dataset);
      dataset = repaired.dataset;
      if (repaired.changed) {
        await admin.from("system_settings").upsert({
          setting_key: EOD_STOCK_DATASET_KEY,
          setting_value: JSON.stringify({
            ...dataset,
            uploadedAt: dataset.uploadedAt || new Date().toISOString(),
          }),
        }, { onConflict: "setting_key" });
      }
    } catch (repairError) {
      warnings.push(`EOD stock parser upgrade skipped: ${repairError.message}`);
    }
  }
  return dataset;
}

export async function loadInStockUnpricedCatalogueReport(admin, {
  loadDiscontinued = loadDiscontinuedItemsMaster,
  loadMasterUnits = loadMasterUnitConvMap,
} = {}) {
  const warnings = [];
  const [master, cacheResult, rulesResult, discontinued, dataset, masterUnits] = await Promise.all([
    readAll(admin, "items_master", "item_code,item_name,category,is_active"),
    admin.from("price_catalog_cache").select("sheet_items,price_map").eq("cache_key", "default").maybeSingle(),
    admin.from("price_catalog_cache").select("price_map").eq("cache_key", "pricing_rules").maybeSingle(),
    loadDiscontinued(admin).catch((error) => {
      warnings.push(`Discontinued items unavailable: ${error.message}`);
      return { master: { items: [] } };
    }),
    loadEodDataset(admin, warnings),
    loadMasterUnits(admin).catch(() => ({})),
  ]);
  if (cacheResult.error) throw cacheResult.error;
  if (rulesResult.error) throw rulesResult.error;

  const rules = rulesResult.data?.price_map && typeof rulesResult.data.price_map === "object"
    ? rulesResult.data.price_map
    : {};
  const eodStock = buildEodStockAvailability(dataset, { masterUnits });
  const report = inStockUnpricedCatalogueReport({
    master,
    sheet: Array.isArray(cacheResult.data?.sheet_items) ? cacheResult.data.sheet_items : [],
    stockRows: Array.isArray(dataset?.rows) ? dataset.rows : [],
    priceMap: cacheResult.data?.price_map || {},
    regionPriceMaps: rules.regionPriceMaps || rules.region_price_maps || {},
    retailRegionPriceMaps: rules.retailRegionPriceMaps || rules.retail_region_price_maps || {},
    discontinuedCodes: discontinuedItemCodeSet(discontinued.master),
    eodStock,
  });

  return {
    warnings,
    ...report,
  };
}
