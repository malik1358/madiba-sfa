import {
  monthKeyFromDateKey,
  normalizeCategoryName,
  salesDateKey,
} from "./categoryGrowth.js";
import { preferItemDisplayName } from "./itemReportIdentity.js";
import {
  createInvoiceDateIndex,
  indexInvoiceDatesFromRows,
  salesMixMeasuresForRow,
} from "./salesMix.js";

export const SALES_BI_CUBE_KEY = "sales_bi_cube_v1";
export const SALES_BI_CUBE_VERSION = 8;
export const SALES_BI_TABLE = "sales_bi_monthly";

const CUBE_DIMENSION_FIELDS = [
  "category",
  "salesman_code",
  "salesman_name",
  "customer_code",
  "customer_name",
  "item_code",
  "item_name",
  "voucher_type",
  "local_import",
  "abc_class",
];

function dim(value) {
  return String(value ?? "").trim();
}

export function cubeMonthFromDate(value) {
  return monthKeyFromDateKey(salesDateKey(value));
}

export function createSalesBiCube() {
  return {
    facts: new Map(),
    sourceRowCount: 0,
    invoiceDates: createInvoiceDateIndex(),
  };
}

export function cubeFactKey(fact) {
  return [
    fact.month,
    fact.category,
    fact.salesman_code,
    fact.customer_code,
    fact.item_code,
    fact.voucher_type,
    fact.local_import,
    fact.abc_class,
  ].join("\t");
}

export function ingestSalesRowsIntoCube(cube, rows = [], options = {}) {
  if (!cube.invoiceDates) cube.invoiceDates = createInvoiceDateIndex();
  const invoiceDates = options.invoiceDates || cube.invoiceDates;
  indexInvoiceDatesFromRows(invoiceDates, rows);

  (rows || []).forEach((row) => {
    const month = cubeMonthFromDate(row.transaction_date);
    if (!month) return;
    const amount = Number(row.sales_amount || 0);
    const profit = Number(row.profit_amount || 0);
    const quantity = Number(row.quantity || 0);
    if (!Number.isFinite(amount) && !Number.isFinite(profit) && !Number.isFinite(quantity)) return;

    const mixMeasures = salesMixMeasuresForRow(row, { invoiceDates });
    cube.sourceRowCount += 1;
    const fact = {
      month,
      category: normalizeCategoryName(row.category),
      salesman_code: dim(row.salesman_code),
      salesman_name: dim(row.salesman_name),
      customer_code: dim(row.customer_code),
      customer_name: dim(row.customer_name),
      item_code: dim(row.item_code),
      item_name: dim(row.item_name),
      voucher_type: dim(row.voucher_type),
      local_import: dim(row.local_import),
      abc_class: dim(row.abc_class),
      sales_amount: Number.isFinite(amount) ? amount : 0,
      ...mixMeasures,
      profit_amount: Number.isFinite(profit) ? profit : 0,
      quantity: Number.isFinite(quantity) ? quantity : 0,
    };
    const key = cubeFactKey(fact);
    const existing = cube.facts.get(key);
    if (!existing) {
      cube.facts.set(key, { ...fact, line_count: 1 });
      return;
    }
    existing.sales_amount += fact.sales_amount;
    existing.cash_sales_amount += fact.cash_sales_amount;
    existing.credit_sales_amount += fact.credit_sales_amount;
    existing.local_sales_amount += fact.local_sales_amount;
    existing.import_sales_amount += fact.import_sales_amount;
    existing.unclassified_origin_sales_amount += fact.unclassified_origin_sales_amount;
    existing.clerical_adjustments_amount = Number(existing.clerical_adjustments_amount || 0)
      + Number(fact.clerical_adjustments_amount || 0);
    existing.sales_returns_amount = Number(existing.sales_returns_amount || 0)
      + Number(fact.sales_returns_amount || 0);
    existing.sales_adjustments_amount += fact.sales_adjustments_amount;
    existing.profit_amount = Number(existing.profit_amount || 0) + fact.profit_amount;
    existing.quantity += fact.quantity;
    existing.line_count += 1;
    if (!existing.salesman_name && fact.salesman_name) existing.salesman_name = fact.salesman_name;
    if (!existing.customer_name && fact.customer_name) existing.customer_name = fact.customer_name;
    if (fact.item_name) {
      existing.item_name = preferItemDisplayName(existing.item_name, fact.item_name, fact.item_code);
    }
  });
  return cube;
}

export function salesBiFactsFromCube(cube) {
  return [...(cube?.facts?.values() || [])];
}

export function salesBiFactToGrowthRow(fact, measure = "sales") {
  return {
    transaction_date: `${fact.month}-01`,
    category: fact.category,
    salesman_code: fact.salesman_code,
    salesman_name: fact.salesman_name,
    customer_code: fact.customer_code,
    customer_name: fact.customer_name,
    item_code: fact.item_code,
    item_name: fact.item_name,
    voucher_type: fact.voucher_type,
    local_import: fact.local_import,
    abc_class: fact.abc_class,
    sales_amount: Number(fact.sales_amount || 0),
    cash_sales_amount: Number(fact.cash_sales_amount || 0),
    credit_sales_amount: Number(fact.credit_sales_amount || 0),
    local_sales_amount: Number(fact.local_sales_amount || 0),
    import_sales_amount: Number(fact.import_sales_amount || 0),
    unclassified_origin_sales_amount: Number(fact.unclassified_origin_sales_amount || 0),
    clerical_adjustments_amount: Number(fact.clerical_adjustments_amount || 0),
    sales_returns_amount: Number(fact.sales_returns_amount || 0),
    sales_adjustments_amount: Number(fact.sales_adjustments_amount || 0),
    profit_amount: Number(fact.profit_amount || 0),
    quantity: Number(fact.quantity || 0),
    measure,
  };
}

export function serializeSalesBiCube({ facts = [], batchId = "", builtAt = "", sourceRowCount = 0 } = {}) {
  return {
    version: SALES_BI_CUBE_VERSION,
    batchId: String(batchId || ""),
    builtAt: String(builtAt || new Date().toISOString()),
    sourceRowCount: Number(sourceRowCount || 0),
    factCount: facts.length,
    facts: (facts || []).map((fact) => ({
      m: fact.month,
      c: fact.category,
      sc: fact.salesman_code,
      sn: fact.salesman_name,
      cc: fact.customer_code,
      cn: fact.customer_name,
      ic: fact.item_code,
      iname: fact.item_name,
      vt: fact.voucher_type,
      li: fact.local_import,
      abc: fact.abc_class,
      a: Number(fact.sales_amount || 0),
      csa: Number(fact.cash_sales_amount || 0),
      cra: Number(fact.credit_sales_amount || 0),
      lsa: Number(fact.local_sales_amount || 0),
      isa: Number(fact.import_sales_amount || 0),
      usa: Number(fact.unclassified_origin_sales_amount || 0),
      cla: Number(fact.clerical_adjustments_amount || 0),
      sra: Number(fact.sales_returns_amount || 0),
      sxa: Number(fact.sales_adjustments_amount || 0),
      p: Number(fact.profit_amount || 0),
      q: Number(fact.quantity || 0),
      n: Number(fact.line_count || 0),
    })),
  };
}

export function deserializeSalesBiCube(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (Number(payload.version || 0) !== SALES_BI_CUBE_VERSION) return null;
  const facts = Array.isArray(payload.facts) ? payload.facts : [];
  return {
    version: Number(payload.version || 0),
    batchId: String(payload.batchId || ""),
    builtAt: String(payload.builtAt || ""),
    sourceRowCount: Number(payload.sourceRowCount || 0),
    factCount: facts.length,
    facts: facts.map((fact) => ({
      month: fact.m || fact.month,
      category: fact.c || fact.category,
      salesman_code: fact.sc || fact.salesman_code,
      salesman_name: fact.sn || fact.salesman_name,
      customer_code: fact.cc || fact.customer_code,
      customer_name: fact.cn || fact.customer_name,
      item_code: fact.ic || fact.item_code,
      item_name: fact.iname || fact.in || fact.item_name,
      voucher_type: fact.vt || fact.voucher_type,
      local_import: fact.li || fact.local_import,
      abc_class: fact.abc || fact.abc_class,
      sales_amount: Number(fact.a ?? fact.sales_amount ?? 0),
      cash_sales_amount: Number(fact.csa ?? fact.cash_sales_amount ?? 0),
      credit_sales_amount: Number(fact.cra ?? fact.credit_sales_amount ?? 0),
      local_sales_amount: Number(fact.lsa ?? fact.local_sales_amount ?? 0),
      import_sales_amount: Number(fact.isa ?? fact.import_sales_amount ?? 0),
      unclassified_origin_sales_amount: Number(fact.usa ?? fact.unclassified_origin_sales_amount ?? 0),
      clerical_adjustments_amount: Number(fact.cla ?? fact.clerical_adjustments_amount ?? 0),
      sales_returns_amount: Number(fact.sra ?? fact.sales_returns_amount ?? 0),
      sales_adjustments_amount: Number(fact.sxa ?? fact.sales_adjustments_amount ?? 0),
      profit_amount: Number(fact.p ?? fact.profit_amount ?? 0),
      quantity: Number(fact.q ?? fact.quantity ?? 0),
      line_count: Number(fact.n ?? fact.line_count ?? 0),
    })),
  };
}

export function salesBiCubeFacts(cube) {
  if (!cube) return [];
  if (cube.facts instanceof Map) return [...cube.facts.values()];
  return Array.isArray(cube.facts) ? cube.facts : [];
}

export function salesBiCubeMeasureTotal(cube, measure = "sales") {
  const field = String(measure) === "profit" ? "profit_amount" : "sales_amount";
  return salesBiCubeFacts(cube).reduce((sum, fact) => sum + Number(fact[field] || 0), 0);
}

export function salesBiCubeNeedsRebuild(cube, { liveHasProfit = false, lastImportAt = "" } = {}) {
  if (!cube || !salesBiCubeFacts(cube).length) return true;
  if (salesBiCubeFacts(cube).some((fact) => (
    !Number.isFinite(Number(fact.cash_sales_amount))
    || !Number.isFinite(Number(fact.credit_sales_amount))
    || !Number.isFinite(Number(fact.local_sales_amount))
    || !Number.isFinite(Number(fact.import_sales_amount))
    || !Number.isFinite(Number(fact.unclassified_origin_sales_amount))
    || !Number.isFinite(Number(fact.clerical_adjustments_amount))
    || !Number.isFinite(Number(fact.sales_returns_amount))
    || !Number.isFinite(Number(fact.sales_adjustments_amount))
  ))) return true;
  if (liveHasProfit && salesBiCubeMeasureTotal(cube, "profit") === 0) return true;
  const builtAt = Date.parse(cube.builtAt || "");
  const importedAt = Date.parse(lastImportAt || "");
  if (Number.isFinite(builtAt) && Number.isFinite(importedAt) && builtAt < importedAt) return true;
  return false;
}

export function monthAlignGrowthFilters(filters = {}) {
  const next = { ...filters };
  if (next.dateFrom) next.dateFrom = `${String(next.dateFrom).slice(0, 7)}-01`;
  if (next.dateTo) next.dateTo = `${String(next.dateTo).slice(0, 7)}-01`;
  return next;
}

export function cubeSupportsFilters(filters = {}) {
  const voucher = filters.values?.voucher_number || [];
  const reference = filters.values?.reference || [];
  const dayOfMonth = filters.values?.day_of_month || [];
  return voucher.length === 0
    && reference.length === 0
    && dayOfMonth.length === 0
    && filters.groupBy !== "day_of_month";
}

export { CUBE_DIMENSION_FIELDS };
