import { isMissingSchemaColumn } from "./performanceKpis.js";
import { buildSalesRawExplorer } from "./salesRawExplorer.js";
import { pageActiveSales } from "./salesBiCubeServer.js";

const CACHE_MS = 10 * 60 * 1000;

const SELECT_WITH_PROFIT = [
  "id",
  "import_batch_id",
  "source_row_number",
  "reference",
  "voucher_number",
  "voucher_type",
  "transaction_date",
  "customer_code",
  "customer_name",
  "salesman_code",
  "salesman_name",
  "item_code",
  "item_name",
  "category",
  "local_import",
  "quantity",
  "rate",
  "sales_amount",
  "profit_amount",
  "first_purchase_date",
  "abc_class",
  "source_data",
  "created_at",
].join(",");

const SELECT_BASE = SELECT_WITH_PROFIT.replace(",profit_amount", "");

let cache = null;
let inflight = null;
let loadGeneration = 0;

function isMissingRelation(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || error?.code === "PGRST205"
    || message.includes("could not find the table")
    || message.includes("could not find the relation")
    || (message.includes("relation") && message.includes("does not exist"));
}

export function clearSalesRawExplorerCache() {
  cache = null;
  inflight = null;
  loadGeneration += 1;
}

async function activeSalesBatchId(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", "active_sales_batch_id")
    .maybeSingle();
  if (error) {
    if (isMissingRelation(error)) return "";
    throw error;
  }
  return String(data?.setting_value || "").trim();
}

async function readRows(admin, select) {
  const rows = [];
  await pageActiveSales(admin, select, async (page) => {
    for (const row of page || []) rows.push(row);
  });
  return rows;
}

async function loadFresh(admin, batchId, generation) {
  let hasProfit = true;
  let rows;
  try {
    rows = await readRows(admin, SELECT_WITH_PROFIT);
  } catch (error) {
    if (isMissingRelation(error)) {
      throw new Error("Active sales are not available.");
    }
    if (!isMissingSchemaColumn(error)) throw error;
    hasProfit = false;
    rows = await readRows(admin, SELECT_BASE);
  }
  const next = {
    batchId,
    hasProfit,
    rows,
    loadedAt: Date.now(),
  };
  if (generation === loadGeneration) cache = next;
  return next;
}

export async function loadSalesRawExplorerRows(admin, { refresh = false } = {}) {
  const batchId = await activeSalesBatchId(admin);
  if (
    !refresh
    && cache
    && cache.batchId === batchId
    && Date.now() - cache.loadedAt < CACHE_MS
  ) {
    return cache;
  }
  if (!refresh && inflight && inflight.batchId === batchId) {
    return inflight.promise;
  }

  const generation = ++loadGeneration;
  const promise = loadFresh(admin, batchId, generation).finally(() => {
    if (inflight?.promise === promise) inflight = null;
  });
  inflight = { batchId, promise };
  return promise;
}

export async function querySalesRawExplorer(admin, request = {}) {
  const loaded = await loadSalesRawExplorerRows(admin, { refresh: Boolean(request?.refresh) });
  return buildSalesRawExplorer(loaded.rows, request, {
    hasProfit: loaded.hasProfit,
    batchId: loaded.batchId,
    scannedAt: new Date(loaded.loadedAt).toISOString(),
  });
}
