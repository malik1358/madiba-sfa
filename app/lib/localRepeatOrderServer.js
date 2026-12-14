import { discontinuedItemCodeSet } from "./discontinuedItems.js";
import { loadDiscontinuedItemsMaster } from "./discontinuedItemsServer.js";
import { EOD_STOCK_DATASET_KEY, readEodStockDataset } from "./eodStock.js";
import {
  LOCAL_REPEAT_ORDER_SALES_SELECT,
  buildLocalRepeatOrderReport,
  normalizeLocalRepeatItemCode,
  resolveLocalRepeatOrderWindows,
} from "./localRepeatOrder.js";

const PAGE_SIZE = 1000;
const CODE_CHUNK = 200;

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function fetchPagedRows(admin, table, select, applyFilters) {
  const rows = [];
  let from = 0;
  while (true) {
    let query = admin.from(table).select(select).range(from, from + PAGE_SIZE - 1);
    query = applyFilters(query);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

async function loadEodStockDataset(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", EOD_STOCK_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  try {
    return readEodStockDataset(data?.setting_value) || {};
  } catch {
    return {};
  }
}

async function loadSalesForWindow(admin, { fromDate, toDate }) {
  return fetchPagedRows(
    admin,
    "active_sales",
    LOCAL_REPEAT_ORDER_SALES_SELECT,
    (query) => query
      .gte("transaction_date", fromDate)
      .lte("transaction_date", toDate)
      .order("transaction_date", { ascending: true }),
  );
}

async function loadMasterCategoriesForItems(admin, itemCodes = []) {
  const codes = [...new Set(
    (itemCodes || [])
      .map((value) => normalizeLocalRepeatItemCode(value))
      .filter(Boolean),
  )];
  if (!codes.length) return new Map();

  const byCode = new Map();
  for (const chunk of chunkList(codes, CODE_CHUNK)) {
    const page = await fetchPagedRows(
      admin,
      "items_master",
      "item_code,category",
      (query) => query.in("item_code", chunk).order("item_code", { ascending: true }),
    );
    (page || []).forEach((row) => {
      const code = normalizeLocalRepeatItemCode(row?.item_code);
      const category = String(row?.category || "").trim();
      if (!code || !category || byCode.has(code)) return;
      byCode.set(code, category);
    });
  }
  return byCode;
}

export async function loadLocalRepeatOrderReport(admin, {
  now = new Date(),
  includeOk = false,
} = {}) {
  const dataset = await loadEodStockDataset(admin);
  const stockRows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  const windows = resolveLocalRepeatOrderWindows({ now });
  const saleRows = await loadSalesForWindow(admin, {
    fromDate: windows.from12m,
    toDate: windows.toDate,
  });

  // Category fallback for BM exclusion when sales/EOD have no category.
  const stockCodes = stockRows
    .map((row) => normalizeLocalRepeatItemCode(row?.itemCode || row?.item_code))
    .filter(Boolean);
  const saleCodes = (saleRows || [])
    .map((row) => normalizeLocalRepeatItemCode(row?.item_code))
    .filter(Boolean);
  const [categoryByCode, discontinuedPayload] = await Promise.all([
    loadMasterCategoriesForItems(
      admin,
      [...new Set([...stockCodes, ...saleCodes])],
    ),
    loadDiscontinuedItemsMaster(admin).catch(() => ({
      master: { items: [] },
    })),
  ]);
  const discontinuedCodes = discontinuedItemCodeSet(discontinuedPayload?.master);

  return buildLocalRepeatOrderReport({
    stockRows,
    saleRows,
    categoryByCode,
    discontinuedCodes,
    now,
    stockDate: dataset?.stockDate || "",
    fileName: dataset?.fileName || "",
    includeOk,
  });
}
