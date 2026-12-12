import { isMissingRelationError } from "./schemaGuards.js";
import { missingCataloguePackingReport } from "./missingCataloguePacking.js";
import { loadCatalogueSheetPacking } from "./productCatalogueServer.js";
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

async function optionalRows(admin, table, columns, warnings, orderColumn = "item_code") {
  try {
    return await readAll(admin, table, columns, orderColumn);
  } catch (error) {
    if (!isMissingRelationError(error)) throw error;
    warnings.push(`Packing source ${table} is not installed.`);
    return [];
  }
}

export async function loadMissingCataloguePackingReport(admin, {
  loadSheetPacking = loadCatalogueSheetPacking,
  loadMasterUnits = loadMasterUnitConvMap,
} = {}) {
  const warnings = [];
  const [master, cacheResult, products, stockTakeItems, packingByCode, masterUnits] = await Promise.all([
    readAll(admin, "items_master", "item_code,item_name,category,is_active,tally_unit"),
    admin.from("price_catalog_cache").select("sheet_items,price_map").eq("cache_key", "default").maybeSingle(),
    optionalRows(admin, "products", "item_code,unit", warnings),
    optionalRows(admin, "stock_take_items", "item_code,base_uom,mid_uom,master_uom,base_uom_pack_size,mid_uom_pack_size", warnings),
    (async () => {
      try {
        return await loadSheetPacking();
      } catch (error) {
        warnings.push(`Google Sheet packing unavailable: ${error.message}`);
        return {};
      }
    })(),
    (async () => {
      try {
        return await loadMasterUnits(admin, { loadSheetPacking: async () => ({}) });
      } catch (error) {
        warnings.push(`Tally master units unavailable: ${error.message}`);
        return {};
      }
    })(),
  ]);
  if (cacheResult.error) throw cacheResult.error;

  return {
    warnings,
    ...missingCataloguePackingReport({
      master,
      sheet: Array.isArray(cacheResult.data?.sheet_items) ? cacheResult.data.sheet_items : [],
      priceMap: cacheResult.data?.price_map || {},
      packingByCode,
      stockTakeItems,
      products,
      masterUnits,
    }),
  };
}
