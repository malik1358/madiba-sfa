import { currentMonthDateRange } from "./salesInvoices.js";
import { previousMonthKey } from "./categoryGrowth.js";
import {
  buyingCustomerCodesFromSales,
  buildPerformanceSnapshot,
  classifyBuyingCustomers,
  classifyRepeatCustomerSkuExpansion,
  emptyPerformanceActuals,
  emptyPerformanceTargets,
  isMissingSchemaColumn,
  latestReceiptDateInRange,
  monthStartDate,
  normalizePerformanceTargets,
  normalizeSalesmanCode,
  averageCumulativeDayShares,
  pickSalesmanPaceShares,
  collectionAccountKey,
  isKpiCollectionReceipt,
  priorCustomerItemCodesFromSales,
  splitCollectionActualsByInvoice,
  splitSalesActuals,
  withDerivedKpiActuals,
} from "./performanceKpis.js";
import { buildKpiActualDetails } from "./kpiActualDetails.js";
import {
  normalizeReportSalesmanCode,
  reportSalesmanCodeAliases,
} from "./salesmanReportIdentity.js";
import { isKpiTargetProfile } from "./kpiTargetsTable.js";
import { getKsaDateString, ksaDayBounds } from "./workdayActivity.js";
import { RECEIPT_DATASET_STAMP_KEY } from "./receiptRegister.js";
import { loadReceiptRowsByCustomer, lookupByCustomerCode } from "./collectionAvgDays.js";

const TARGET_SELECTS = [
  "id,salesman_code,target_month,sales_target,office_supplies_sales_target,local_item_sales_target,other_sales_target,collection_target,new_buying_customers_target,existing_customers_buying_target,new_skus_to_repeat_customers_target,is_approved,updated_at,updated_by",
  "id,salesman_code,target_month,sales_target,office_supplies_sales_target,local_item_sales_target,other_sales_target,collection_target,new_buying_customers_target,existing_customers_buying_target,is_approved,updated_at,updated_by",
  "id,salesman_code,target_month,sales_target,office_supplies_sales_target,local_item_sales_target,other_sales_target,new_buying_customers_target,existing_customers_buying_target,is_approved,updated_at",
  "id,salesman_code,target_month,sales_target,local_item_sales_target,new_buying_customers_target,existing_customers_buying_target,is_approved,updated_at",
  "id,salesman_code,target_month,sales_target,new_buying_customers_target,existing_customers_buying_target,is_approved,updated_at",
];

export const PERFORMANCE_KPI_CACHE_VERSION = 12;
/** v12 resolves report-alias sales and collection customers (FATIMA → SM004); older caches miss them. */
export const MIN_USABLE_PERFORMANCE_KPI_CACHE_VERSION = 12;
/** Method A: median cumulative curve over the last six complete months. */
export const SALES_PACE_HISTORY_MONTHS = 6;
const PERFORMANCE_KPI_CACHE_KEY_PREFIX = "performance_kpi_actuals_v2:";

function isMissingColumnError(error) {
  return isMissingSchemaColumn(error);
}

function isMissingTableError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || message.includes("could not find the table")
    || (message.includes("relation") && message.includes("does not exist"));
}

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function fetchPagedRows(admin, table, select, applyFilters) {
  const pageSize = 1000;
  const rows = [];
  let from = 0;

  while (true) {
    let query = admin.from(table).select(select).range(from, from + pageSize - 1);
    query = applyFilters(query);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export function monthWindow(reportDate) {
  const range = currentMonthDateRange(reportDate);
  const start = ksaDayBounds(range.from);
  const end = ksaDayBounds(range.to);
  return {
    from: range.from,
    to: range.to,
    startIso: start.startIso,
    endIso: end.endIso,
  };
}

export async function loadSalesActuals(admin, { salesmanCode, reportDate }) {
  const code = normalizeSalesmanCode(salesmanCode);
  if (!code) {
    return {
      officeSupplies: 0,
      localItemSales: 0,
      otherSales: 0,
      monthCustomerCodes: [],
      priorCustomerCodes: [],
      priorCustomerItemCodes: new Map(),
      newSkusToRepeatCustomers: 0,
      repeatCustomerSkuCount: 0,
      salesRows: [],
    };
  }

  const { from, to } = monthWindow(reportDate);
  let monthRows;
  try {
    monthRows = await fetchPagedRows(
      admin,
      "active_sales",
      "transaction_date,customer_code,customer_name,sales_amount,category,item_code,item_name,local_import,voucher_type,voucher_number,reference,quantity",
      (query) => query
        .in("salesman_code", reportSalesmanCodeAliases(code))
        .gte("transaction_date", from)
        .lte("transaction_date", to),
    );
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
    monthRows = await fetchPagedRows(
      admin,
      "active_sales",
      "transaction_date,customer_code,customer_name,sales_amount,voucher_type,voucher_number,reference,quantity",
      (query) => query
        .in("salesman_code", reportSalesmanCodeAliases(code))
        .gte("transaction_date", from)
        .lte("transaction_date", to),
    );
  }

  const monthCustomerCodes = buyingCustomerCodesFromSales(monthRows);
  const uniqueMonthCodes = [...new Set(monthCustomerCodes)];
  const priorCustomerCodes = [];
  const priorCustomerItemCodes = new Map();

  for (const chunk of chunkList(uniqueMonthCodes, 200)) {
    if (!chunk.length) continue;
    let priorRows;
    try {
      priorRows = await fetchPagedRows(
        admin,
        "active_sales",
        "customer_code,sales_amount,voucher_type,voucher_number,reference,quantity,item_code",
        (query) => query
          .in("customer_code", chunk)
          .lt("transaction_date", from),
      );
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      priorRows = await fetchPagedRows(
        admin,
        "active_sales",
        "customer_code,sales_amount,voucher_type,voucher_number,reference,quantity",
        (query) => query
          .in("customer_code", chunk)
          .lt("transaction_date", from),
      );
    }
    priorCustomerCodes.push(...buyingCustomerCodesFromSales(priorRows));
    priorCustomerItemCodesFromSales(priorRows).forEach((items, customer) => {
      let bucket = priorCustomerItemCodes.get(customer);
      if (!bucket) {
        bucket = new Set();
        priorCustomerItemCodes.set(customer, bucket);
      }
      items.forEach((itemCode) => bucket.add(itemCode));
    });
  }

  const skuExpansion = classifyRepeatCustomerSkuExpansion({
    monthSalesRows: monthRows,
    priorCustomerCodes,
    priorCustomerItemCodes,
  });
  const split = splitSalesActuals(monthRows);
  return {
    officeSupplies: split.officeSupplies,
    localItemSales: split.localItemSales,
    otherSales: split.otherSales,
    monthCustomerCodes,
    priorCustomerCodes,
    priorCustomerItemCodes,
    newSkusToRepeatCustomers: skuExpansion.newSkusToRepeatCustomers,
    repeatCustomerSkuCount: skuExpansion.repeatCustomerSkuCount,
    salesRows: monthRows,
  };
}

function shiftMonthStart(iso, monthDelta) {
  const date = String(iso || "").slice(0, 10);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const shifted = new Date(Date.UTC(year, month - 1 + monthDelta, 1));
  return shifted.toISOString().slice(0, 10);
}

export async function loadSalesPaceShares(admin, { reportDate } = {}) {
  const monthStart = monthWindow(reportDate).from;
  const historyStart = shiftMonthStart(monthStart, -SALES_PACE_HISTORY_MONTHS);
  const historyLastDay = monthWindow(shiftMonthStart(monthStart, -1)).to;

  if (!(historyStart < monthStart)) {
    return { company: null, bySalesman: new Map() };
  }

  let rows = [];
  try {
    rows = await fetchPagedRows(
      admin,
      "active_sales",
      "salesman_code,transaction_date,sales_amount,voucher_type",
      (query) => query
        .gte("transaction_date", historyStart)
        .lte("transaction_date", historyLastDay),
    );
  } catch (error) {
    // Older schemas without voucher_type still support net amounts when signed.
    if (isMissingColumnError(error)) {
      try {
        rows = await fetchPagedRows(
          admin,
          "active_sales",
          "salesman_code,transaction_date,sales_amount",
          (query) => query
            .gte("transaction_date", historyStart)
            .lte("transaction_date", historyLastDay),
        );
      } catch (inner) {
        if (!isMissingColumnError(inner) && !isMissingTableError(inner)) throw inner;
        return { company: null, bySalesman: new Map() };
      }
    } else if (!isMissingTableError(error)) {
      throw error;
    } else {
      return { company: null, bySalesman: new Map() };
    }
  }

  const bySalesman = new Map();
  const grouped = new Map();
  (rows || []).forEach((row) => {
    const code = normalizeReportSalesmanCode(row.salesman_code);
    if (!code) return;
    const list = grouped.get(code) || [];
    list.push(row);
    grouped.set(code, list);
  });
  grouped.forEach((list, code) => {
    const curve = averageCumulativeDayShares(list, {
      aggregator: "median",
      maxMonths: SALES_PACE_HISTORY_MONTHS,
    });
    if (curve.monthCount >= 1) bySalesman.set(code, curve.shares);
  });

  return {
    company: null,
    bySalesman,
  };
}

export function latestSalesTransactionDate(rows = []) {
  let latest = "";
  (rows || []).forEach((row) => {
    const date = String(row?.transaction_date || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date > latest) latest = date;
  });
  return latest;
}

export async function loadCurrentMonthLastSalesDate(admin, { reportDate } = {}) {
  const { from, to } = monthWindow(reportDate);
  try {
    const rows = await fetchPagedRows(
      admin,
      "active_sales",
      "transaction_date",
      (query) => query.gte("transaction_date", from).lte("transaction_date", to),
    );
    return latestSalesTransactionDate(rows);
  } catch (error) {
    if (!isMissingColumnError(error) && !isMissingTableError(error)) throw error;
    return "";
  }
}

export async function loadCurrentMonthLastReceiptDate(admin, {
  reportDate,
  receiptsByCustomer = null,
} = {}) {
  const { from, to } = monthWindow(reportDate);
  try {
    const map = receiptsByCustomer || await loadReceiptRowsByCustomer(admin);
    return latestReceiptDateInRange(map, from, to);
  } catch (error) {
    if (!isMissingColumnError(error) && !isMissingTableError(error)) throw error;
    return "";
  }
}

export function paceSharesForSalesman(pace, salesmanCode) {
  return pickSalesmanPaceShares(pace, salesmanCode);
}

function receiptIdentity(row) {
  return [
    String(row?.receipt_date || "").slice(0, 10),
    String(row?.vch_type || "").trim().toUpperCase(),
    String(row?.vch_no || "").trim().toUpperCase(),
    String(row?.customer_code || "").trim().toUpperCase(),
    Number(row?.amount || 0).toFixed(2),
  ].join("|");
}

export async function readReceiptRegisterStamp(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_STAMP_KEY)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return "";
    throw error;
  }
  return String(data?.setting_value || "").trim();
}

export async function loadCollectionActual(admin, {
  salesmanCode,
  reportDate,
  includeDetails = false,
  receiptsByCustomer = null,
} = {}) {
  const code = normalizeSalesmanCode(salesmanCode);
  if (!code) return { collection: 0, cashCollection: 0 };

  const { from, to } = monthWindow(reportDate);
  const customers = await fetchPagedRows(
    admin,
    "customers",
    "customer_code",
    (query) => query.in("current_salesman_code", reportSalesmanCodeAliases(code)),
  );
  const customerCodes = [...new Set(
    (customers || []).map((row) => normalizeSalesmanCode(row.customer_code)).filter(Boolean),
  )];
  if (!customerCodes.length) {
    return { collection: 0, cashCollection: 0, ...(includeDetails ? { salesRows: [], collectionReceipts: [] } : {}) };
  }

  const receiptMap = receiptsByCustomer || await loadReceiptRowsByCustomer(admin);
  const receiptsByAccount = new Map();
  customerCodes.forEach((customerCode) => {
    const accountKey = collectionAccountKey(customerCode);
    if (!accountKey) return;
    const bucket = receiptsByAccount.get(accountKey) || [];
    const seen = new Set(bucket.map(receiptIdentity));
    lookupByCustomerCode(receiptMap, customerCode).forEach((row) => {
      if (!isKpiCollectionReceipt(row)) return;
      const identity = receiptIdentity(row);
      if (seen.has(identity)) return;
      seen.add(identity);
      bucket.push(row);
    });
    receiptsByAccount.set(accountKey, bucket);
  });

  const salesByAccount = new Map();
  for (const chunk of chunkList(customerCodes, 200)) {
    const rows = await fetchPagedRows(
      admin,
      "active_sales",
      "transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,sales_amount,item_code,item_name,category,quantity,rate",
      (query) => query
        .in("customer_code", chunk)
        .lte("transaction_date", to),
    );
    rows.forEach((row) => {
      const accountKey = collectionAccountKey(row.customer_code);
      if (!accountKey) return;
      const customerRows = salesByAccount.get(accountKey) || [];
      customerRows.push(row);
      salesByAccount.set(accountKey, customerRows);
    });
  }

  const accountKeys = new Set([...receiptsByAccount.keys(), ...salesByAccount.keys()]);
  const totals = [...accountKeys].reduce((result, accountKey) => {
    const split = splitCollectionActualsByInvoice(
      salesByAccount.get(accountKey) || [],
      receiptsByAccount.get(accountKey) || [],
      { fromDate: from, toDate: to, receiptRegister: true },
    );
    result.collection += split.collection;
    result.cashCollection += split.cashCollection;
    return result;
  }, { collection: 0, cashCollection: 0 });
  return {
    collection: Math.round(totals.collection * 100) / 100,
    cashCollection: Math.round(totals.cashCollection * 100) / 100,
    ...(includeDetails ? {
      salesRows: [...salesByAccount.values()].flat(),
      collectionReceipts: [...receiptsByAccount.values()].flat(),
    } : {}),
  };
}

export async function loadKpiTargetsBySalesman(admin, { salesmanCodes, reportDate }) {
  const codes = [...new Set((salesmanCodes || []).map(normalizeSalesmanCode).filter(Boolean))];
  const empty = new Map();
  if (!codes.length) return empty;

  const targetMonth = monthWindow(reportDate).from;
  let result = { data: [], error: null };

  for (const select of TARGET_SELECTS) {
    result = await admin
      .from("kpi_targets")
      .select(select)
      .eq("target_month", targetMonth)
      .in("salesman_code", codes.flatMap(reportSalesmanCodeAliases));

    if (!result.error) break;
    if (isMissingTableError(result.error)) return empty;
    if (!isMissingColumnError(result.error)) throw result.error;
  }

  if (result.error) throw result.error;

  const updaterIds = [...new Set(
    (result.data || []).map((row) => String(row.updated_by || "").trim()).filter(Boolean),
  )];
  const updaterNames = new Map();
  if (updaterIds.length) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id,salesman_name")
      .in("id", updaterIds);
    (profiles || []).forEach((profile) => {
      updaterNames.set(profile.id, String(profile.salesman_name || "").trim());
    });
  }

  const byCode = new Map();
  const targetPriorityByCode = new Map();
  (result.data || []).forEach((row) => {
    const code = normalizeSalesmanCode(row.salesman_code);
    const reportCode = normalizeReportSalesmanCode(code);
    if (!reportCode) return;
    const isCanonicalCode = code === reportCode;
    const updatedAt = Date.parse(row.updated_at || "") || 0;
    const previousPriority = targetPriorityByCode.get(reportCode);
    if (previousPriority) {
      if (previousPriority.updatedAt > updatedAt) return;
      if (
        previousPriority.updatedAt === updatedAt
        && previousPriority.isCanonical
        && !isCanonicalCode
      ) return;
    }
    targetPriorityByCode.set(reportCode, { isCanonical: isCanonicalCode, updatedAt });
    byCode.set(reportCode, {
      targets: normalizePerformanceTargets(row),
      updatedAt: row.updated_at || null,
      updatedByName: updaterNames.get(String(row.updated_by || "").trim()) || "",
    });
  });
  return byCode;
}

export async function loadPerformanceSnapshot(admin, {
  salesmanCode,
  salesmanName = "",
  reportDate,
  targetRow = null,
  todayIso = getKsaDateString(),
  paceShares = null,
} = {}) {
  const code = normalizeSalesmanCode(salesmanCode);
  const [salesActuals, collectionActuals, loadedPace, salesAsOfDate, receiptAsOfDate] = await Promise.all([
    loadSalesActuals(admin, { salesmanCode: code, reportDate }),
    loadCollectionActual(admin, { salesmanCode: code, reportDate }),
    paceShares ? Promise.resolve(null) : loadSalesPaceShares(admin, { reportDate }),
    loadCurrentMonthLastSalesDate(admin, { reportDate }),
    loadCurrentMonthLastReceiptDate(admin, { reportDate }),
  ]);
  const classified = classifyBuyingCustomers(
    salesActuals.monthCustomerCodes,
    salesActuals.priorCustomerCodes,
  );
  const actuals = {
    ...emptyPerformanceActuals(),
    officeSupplies: salesActuals.officeSupplies,
    localItemSales: salesActuals.localItemSales,
    otherSales: salesActuals.otherSales,
    collection: collectionActuals.collection,
    cashCollection: collectionActuals.cashCollection,
    newCustomers: classified.newCustomers,
    repeatCustomers: classified.repeatCustomers,
    newSkusToRepeatCustomers: salesActuals.newSkusToRepeatCustomers || 0,
    repeatCustomerSkuCount: salesActuals.repeatCustomerSkuCount || 0,
  };

  let resolvedTarget = targetRow;
  if (!resolvedTarget && code) {
    const targets = await loadKpiTargetsBySalesman(admin, { salesmanCodes: [code], reportDate });
    resolvedTarget = targets.get(code) || null;
  }

  const resolvedPace = paceShares || loadedPace;
  return buildPerformanceSnapshot({
    reportDate,
    salesmanCode: code,
    salesmanName,
    actuals,
    targets: resolvedTarget?.targets || emptyPerformanceTargets(),
    updatedAt: resolvedTarget?.updatedAt || null,
    updatedByName: resolvedTarget?.updatedByName || "",
    todayIso,
    paceShares: paceSharesForSalesman(resolvedPace, code),
    salesAsOfDate,
    receiptAsOfDate,
  });
}

function performanceKpiCacheKey(reportDate) {
  return `${PERFORMANCE_KPI_CACHE_KEY_PREFIX}${monthWindow(reportDate).from}`;
}

async function activeSalesBatchId(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", "active_sales_batch_id")
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return "";
    throw error;
  }
  return String(data?.setting_value || "").trim();
}

function isUsablePerformanceKpiCacheShape(cache) {
  const version = Number(cache?.version);
  return Boolean(
    cache
    && Number.isFinite(version)
    && version >= MIN_USABLE_PERFORMANCE_KPI_CACHE_VERSION
    && version <= PERFORMANCE_KPI_CACHE_VERSION
    && cache.actualsBySalesman
    && typeof cache.actualsBySalesman === "object"
    && Object.prototype.hasOwnProperty.call(cache, "salesAsOfDate")
    && Object.prototype.hasOwnProperty.call(cache, "receiptAsOfDate"),
  );
}

/**
 * Read a saved monthly KPI actuals cache without batch/stamp checks or rebuild.
 * Returns null for missing or incompatible versions (v8–v9 Method A incompatible).
 */
export async function readStoredPerformanceKpiCache(admin, reportDate) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", performanceKpiCacheKey(reportDate))
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return null;
    throw error;
  }
  if (!data?.setting_value) return null;
  try {
    const cache = JSON.parse(String(data.setting_value));
    if (!isUsablePerformanceKpiCacheShape(cache)) return null;
    return cache;
  } catch {
    return null;
  }
}

/**
 * Flat prior-month (or any month) actuals from the stored cache only — never rebuilds.
 */
/**
 * Prefer the stronger of two derived actual rows when collapsing report aliases
 * (e.g. SM002 / THAMER) so vs-last-month does not under- or over-count.
 */
function preferKpiActualsRow(current, candidate) {
  if (!current) return candidate;
  if (!candidate) return current;
  const score = (row) => (
    Math.abs(Number(row?.totalSales || 0) || 0)
    + Math.abs(Number(row?.collection || 0) || 0)
    + Math.abs(Number(row?.cashCollection || 0) || 0)
  );
  return score(candidate) > score(current) ? candidate : current;
}

/**
 * Soft-read monthly KPI actuals without stamp/batch rebuild checks.
 * Keys are canonical report salesman codes; totalSales / totalCashCollected are derived.
 */
function stripUnsetSkuExpansionFields(derived, sourceActuals = {}) {
  const row = { ...derived };
  if (!Object.prototype.hasOwnProperty.call(sourceActuals, "newSkusToRepeatCustomers")) {
    delete row.newSkusToRepeatCustomers;
  }
  if (!Object.prototype.hasOwnProperty.call(sourceActuals, "repeatCustomerSkuCount")) {
    delete row.repeatCustomerSkuCount;
    if (!Object.prototype.hasOwnProperty.call(sourceActuals, "avgSkusPerRepeatCustomer")) {
      delete row.avgSkusPerRepeatCustomer;
    }
  }
  return row;
}

export async function loadStoredKpiActualsByCode(admin, reportDate) {
  const cache = await ensureCurrentPerformanceKpiCache(admin, reportDate);
  const source = cache?.actualsBySalesman;
  if (!source || typeof source !== "object") return {};
  const byCode = {};
  Object.entries(source).forEach(([code, actuals]) => {
    if (!actuals || typeof actuals !== "object") return;
    const raw = normalizeSalesmanCode(code);
    const key = normalizeReportSalesmanCode(raw) || raw;
    if (!key) return;
    const derived = stripUnsetSkuExpansionFields(
      withDerivedKpiActuals({
        ...emptyPerformanceActuals(),
        ...actuals,
      }),
      actuals,
    );
    byCode[key] = preferKpiActualsRow(byCode[key], derived);
  });
  return byCode;
}

async function readPerformanceKpiCache(admin, reportDate, batchId, receiptStamp = "") {
  const cache = await readStoredPerformanceKpiCache(admin, reportDate);
  if (!cache) return null;
  if (
    String(cache.batchId || "") !== batchId
    || String(cache.receiptStamp || "") !== String(receiptStamp || "")
  ) return null;
  return cache;
}

async function writePerformanceKpiCache(admin, reportDate, cache) {
  const { error } = await admin.from("system_settings").upsert({
    setting_key: performanceKpiCacheKey(reportDate),
    setting_value: JSON.stringify(cache),
  }, { onConflict: "setting_key" });
  if (error && !isMissingTableError(error) && !isMissingColumnError(error)) throw error;
}

function cacheActualsForSalesman(salesActuals, collectionActuals) {
  const classified = classifyBuyingCustomers(
    salesActuals.monthCustomerCodes,
    salesActuals.priorCustomerCodes,
  );
  return {
    ...emptyPerformanceActuals(),
    officeSupplies: salesActuals.officeSupplies,
    localItemSales: salesActuals.localItemSales,
    otherSales: salesActuals.otherSales,
    collection: collectionActuals.collection,
    cashCollection: collectionActuals.cashCollection,
    newCustomers: classified.newCustomers,
    repeatCustomers: classified.repeatCustomers,
    newSkusToRepeatCustomers: salesActuals.newSkusToRepeatCustomers || 0,
    repeatCustomerSkuCount: salesActuals.repeatCustomerSkuCount || 0,
  };
}

async function buildPerformanceKpiSourceCache(admin, { salesmen, reportDate, batchId }) {
  const [pace, salesAsOfDate, receiptsByCustomer, receiptStamp] = await Promise.all([
    loadSalesPaceShares(admin, { reportDate }),
    loadCurrentMonthLastSalesDate(admin, { reportDate }),
    loadReceiptRowsByCustomer(admin),
    readReceiptRegisterStamp(admin),
  ]);
  const receiptAsOfDate = await loadCurrentMonthLastReceiptDate(admin, {
    reportDate,
    receiptsByCustomer,
  });
  const entries = await Promise.all((salesmen || []).map(async (salesman) => {
    const code = normalizeSalesmanCode(salesman.salesmanCode || salesman.salesman_code);
    if (!code) return null;
    const [salesActuals, collectionActuals] = await Promise.all([
      loadSalesActuals(admin, { salesmanCode: code, reportDate }),
      loadCollectionActual(admin, { salesmanCode: code, reportDate, receiptsByCustomer }),
    ]);
    return [code, cacheActualsForSalesman(salesActuals, collectionActuals)];
  }));
  return {
    version: PERFORMANCE_KPI_CACHE_VERSION,
    reportMonth: monthWindow(reportDate).from,
    batchId,
    receiptStamp,
    builtAt: new Date().toISOString(),
    actualsBySalesman: Object.fromEntries(entries.filter(Boolean)),
    paceBySalesman: Object.fromEntries([...pace.bySalesman.entries()]),
    salesAsOfDate,
    receiptAsOfDate,
  };
}

export async function rebuildPerformanceKpiCache(admin, {
  salesmen = null,
  reportDate = getKsaDateString(),
} = {}) {
  let roster = salesmen;
  if (!roster) {
    const { data, error } = await admin
      .from("profiles")
      .select("salesman_code,salesman_name,role,is_active");
    if (error) throw error;
    roster = (data || []).filter(isKpiTargetProfile).map((profile) => ({
      salesmanCode: normalizeSalesmanCode(profile.salesman_code),
      salesmanName: String(profile.salesman_name || "").trim(),
    }));
  }
  const batchId = await activeSalesBatchId(admin);
  const cache = await buildPerformanceKpiSourceCache(admin, { salesmen: roster, reportDate, batchId });
  await writePerformanceKpiCache(admin, reportDate, cache);
  return cache;
}

/**
 * Soft-read Method A cache, rebuilding automatically when missing or older than v10.
 * Does not wait for a sales/receipt upload — screen and email loads migrate in place.
 */
export async function ensureCurrentPerformanceKpiCache(admin, reportDate) {
  const existing = await readStoredPerformanceKpiCache(admin, reportDate);
  if (existing) return existing;
  return rebuildPerformanceKpiCache(admin, { reportDate });
}

/**
 * Rebuild current-month KPI actuals after a sales or receipt upload.
 * Also builds the prior month when that frozen cache is missing or older than
 * the current cache version (so new KPI fields appear in vs-last-month).
 */
export async function warmPerformanceKpiCachesAfterUpload(admin, {
  reportDate = getKsaDateString(),
} = {}) {
  const cache = await rebuildPerformanceKpiCache(admin, { reportDate });
  const priorMonth = previousMonthKey(String(monthStartDate(reportDate) || reportDate).slice(0, 7));
  if (priorMonth) {
    const priorReportDate = `${priorMonth}-01`;
    const priorCache = await readStoredPerformanceKpiCache(admin, priorReportDate);
    const priorVersion = Number(priorCache?.version || 0);
    if (!priorCache || priorVersion < PERFORMANCE_KPI_CACHE_VERSION) {
      await rebuildPerformanceKpiCache(admin, { reportDate: priorReportDate });
    }
  }
  return cache;
}

export async function loadPerformanceKpiActualDetails(admin, {
  salesmanCode,
  reportDate,
  kpiKey,
  receiptsByCustomer = null,
} = {}) {
  const code = normalizeSalesmanCode(salesmanCode);
  if (!code) return { rows: [], actual: 0 };
  const { from, to } = monthWindow(reportDate);
  if (["collection", "cashCollection", "totalCashCollected"].includes(kpiKey)) {
    const collectionData = await loadCollectionActual(admin, {
      salesmanCode: code,
      reportDate,
      includeDetails: true,
      receiptsByCustomer,
    });
    return buildKpiActualDetails({
      kpiKey,
      salesmanCode: code,
      collectionReceipts: collectionData.collectionReceipts,
      collectionSalesRows: collectionData.salesRows,
      receiptRegister: true,
      fromDate: from,
      toDate: to,
    });
  }
  const salesData = await loadSalesActuals(admin, { salesmanCode: code, reportDate });
  return buildKpiActualDetails({
    kpiKey,
    salesmanCode: code,
    salesRows: salesData.salesRows,
    priorCustomerCodes: salesData.priorCustomerCodes,
    priorCustomerItemCodes: salesData.priorCustomerItemCodes,
  });
}

export async function loadPerformanceSnapshotsForSalesmen(admin, {
  salesmen = [],
  reportDate,
  allowRebuild = true,
} = {}) {
  const codes = [...new Set(
    (salesmen || []).map((row) => normalizeSalesmanCode(row.salesmanCode || row.salesman_code)).filter(Boolean),
  )];
  const todayIso = getKsaDateString();
  const targetsByCode = await loadKpiTargetsBySalesman(admin, { salesmanCodes: codes, reportDate });

  let sourceCache = null;
  if (allowRebuild) {
    const [batchId, receiptStamp] = await Promise.all([
      activeSalesBatchId(admin),
      readReceiptRegisterStamp(admin),
    ]);
    sourceCache = await readPerformanceKpiCache(admin, reportDate, batchId, receiptStamp);
    const missingSalesmen = !sourceCache
      ? salesmen
      : salesmen.filter((salesman) => {
        const code = normalizeSalesmanCode(salesman.salesmanCode || salesman.salesman_code);
        return code && !Object.prototype.hasOwnProperty.call(sourceCache.actualsBySalesman, code);
      });
    if (missingSalesmen.length) {
      const refreshed = await buildPerformanceKpiSourceCache(admin, {
        salesmen: missingSalesmen,
        reportDate,
        batchId,
      });
      sourceCache = {
        ...refreshed,
        actualsBySalesman: {
          ...(sourceCache?.actualsBySalesman || {}),
          ...refreshed.actualsBySalesman,
        },
        paceBySalesman: {
          ...(sourceCache?.paceBySalesman || {}),
          ...refreshed.paceBySalesman,
        },
        salesAsOfDate: refreshed.salesAsOfDate ?? sourceCache?.salesAsOfDate ?? "",
        receiptAsOfDate: refreshed.receiptAsOfDate ?? sourceCache?.receiptAsOfDate ?? "",
        receiptStamp,
      };
      await writePerformanceKpiCache(admin, reportDate, sourceCache);
    }
  } else {
    // Screen / email reads: use stored Method A cache, or rebuild when missing /
    // incompatible (v8–v9). Do not serve outdated three-month pace curves.
    sourceCache = await ensureCurrentPerformanceKpiCache(admin, reportDate);
  }

  if (!sourceCache) {
    sourceCache = {
      actualsBySalesman: {},
      paceBySalesman: {},
      salesAsOfDate: "",
      receiptAsOfDate: "",
    };
  }

  return Promise.all((salesmen || []).map((salesman) => {
    const code = normalizeSalesmanCode(salesman.salesmanCode || salesman.salesman_code);
    const actuals = sourceCache.actualsBySalesman?.[code];
    const pace = { bySalesman: sourceCache.paceBySalesman || {} };
    return buildPerformanceSnapshot({
      salesmanCode: code,
      salesmanName: salesman.salesmanName || salesman.salesman_name || "",
      reportDate,
      actuals: actuals || emptyPerformanceActuals(),
      targets: targetsByCode.get(code)?.targets || emptyPerformanceTargets(),
      updatedAt: targetsByCode.get(code)?.updatedAt || null,
      updatedByName: targetsByCode.get(code)?.updatedByName || "",
      todayIso,
      paceShares: paceSharesForSalesman(pace, code),
      salesAsOfDate: sourceCache.salesAsOfDate ?? "",
      receiptAsOfDate: sourceCache.receiptAsOfDate ?? "",
    });
  }));
}
