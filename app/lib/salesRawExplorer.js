/**
 * Slice-and-dice over the live sales batch (`active_sales` = `sales_raw`
 * for `active_sales_batch_id`). Archived batches are not included.
 * Extra uploaded columns (godown, other reference, output, margin %) live
 * in `source_data`. Cost and the other percent columns are not stored.
 */

export const SALES_RAW_LINE_LIMIT = 2000;
export const SALES_RAW_GROUP_LIMIT = 5000;

export const SALES_RAW_COLUMNS = [
  { key: "voucher_number", en: "Voucher", ar: "السند", group: true, line: true, filter: true },
  { key: "reference", en: "Reference", ar: "المرجع", group: true, line: true, filter: true },
  { key: "transaction_date", en: "Date", ar: "التاريخ", group: true, line: true, filter: true },
  { key: "voucher_type", en: "Voucher type", ar: "نوع السند", group: true, line: true, filter: true },
  { key: "customer_code", en: "Customer code", ar: "رمز العميل", group: true, line: true, filter: true },
  { key: "customer_name", en: "Customer", ar: "العميل", group: true, line: true, filter: true },
  { key: "other_reference", en: "Other reference", ar: "مرجع آخر", group: true, line: true, filter: true },
  { key: "salesman_name", en: "Salesman", ar: "المندوب", group: true, line: true, filter: true },
  { key: "salesman_code", en: "Salesman code", ar: "رمز المندوب", group: true, line: true, filter: true },
  { key: "item_code", en: "Item code", ar: "رمز الصنف", group: true, line: true, filter: true },
  { key: "item_name", en: "Item", ar: "الصنف", group: true, line: true, filter: true },
  { key: "category", en: "Category", ar: "الفئة", group: true, line: true, filter: true },
  { key: "local_import", en: "Local / Import", ar: "محلي / مستورد", group: true, line: true, filter: true },
  { key: "godown", en: "Godown", ar: "المستودع", group: true, line: true, filter: true },
  { key: "quantity", en: "Quantity", ar: "الكمية", group: false, line: true, filter: true, measure: true },
  { key: "sales_amount", en: "Sales amount", ar: "مبلغ المبيعات", group: false, line: true, filter: true, measure: true, total: true },
  { key: "rate", en: "Rate", ar: "السعر", group: true, line: true, filter: true, numeric: true },
  { key: "transaction_year", en: "Year", ar: "السنة", group: true, line: true, filter: true, derived: true },
  { key: "transaction_month", en: "Month", ar: "الشهر", group: true, line: true, filter: true, derived: true },
  { key: "profit_amount", en: "Margin", ar: "الهامش", group: false, line: true, filter: true, measure: true, optional: true },
  { key: "margin_percent", en: "Margin %", ar: "نسبة الهامش", group: true, line: true, filter: true, percent: true },
  { key: "first_purchase_date", en: "First purchase", ar: "أول شراء", group: true, line: true, filter: true },
  { key: "output_amount", en: "Output", ar: "المخرج", group: false, line: true, filter: true, measure: true },
  { key: "abc_class", en: "ABC", ar: "تصنيف ABC", group: true, line: true, filter: true },
  { key: "source_row_number", en: "Source row", ar: "سطر المصدر", group: true, line: true, filter: true },
  { key: "import_batch_id", en: "Batch", ar: "الدفعة", group: true, line: true, filter: true },
  { key: "created_at", en: "Imported at", ar: "وقت الاستيراد", group: true, line: true, filter: true },
  { key: "id", en: "Row id", ar: "رقم السطر", group: false, line: true, filter: true },
];

export const DEFAULT_SALES_RAW_GROUP_BY = ["transaction_month", "category", "salesman_name"];

const GROUPABLE = new Set(SALES_RAW_COLUMNS.filter((column) => column.group).map((column) => column.key));
const FILTERABLE = new Set(SALES_RAW_COLUMNS.filter((column) => column.filter).map((column) => column.key));

export function salesRawColumnLabel(column, language = "en") {
  if (!column) return "";
  return language === "ar" ? (column.ar || column.en) : column.en;
}

function asDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1] : "";
}

export function salesRawMonth(value) {
  const date = asDate(value);
  return date ? date.slice(0, 7) : "";
}

export function salesRawYear(value) {
  const date = asDate(value);
  return date ? date.slice(0, 4) : "";
}

/** Excel stores margin % as a ratio (0.065 = 6.50%). */
export function salesRawMarginPercent(value) {
  if (value == null || value === "") return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return `${(number * 100).toFixed(2)}%`;
}

function uploadExtra(row) {
  const extra = row?.source_data;
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return {};
  return extra;
}

function withUploadColumns(row) {
  const extra = uploadExtra(row);
  const margin = row?.margin_percent ?? extra.margin_percent;
  const output = row?.output_amount ?? extra.output_amount;
  return {
    ...row,
    other_reference: row?.other_reference ?? extra.other_reference ?? "",
    godown: row?.godown ?? extra.godown ?? "",
    margin_percent: margin == null || margin === "" ? null : Number(margin),
    output_amount: output == null || output === "" ? 0 : Number(output) || 0,
  };
}

function round4(value) {
  const number = Number(value) || 0;
  return Math.round((number + Number.EPSILON) * 10000) / 10000;
}

export function salesRawGroupValue(row, key) {
  if (key === "transaction_month") return salesRawMonth(row?.transaction_date);
  if (key === "transaction_year") return salesRawYear(row?.transaction_date);
  if (key === "margin_percent") return salesRawMarginPercent(row?.margin_percent);
  if (key === "transaction_date" || key === "first_purchase_date") return asDate(row?.[key]);
  const value = row?.[key];
  if (value == null || value === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(round4(value));
  }
  return String(value).trim();
}

/** Dropdown value. Blank cells use "-" so they can be ticked. */
export function salesRawFilterValue(row, key) {
  const value = salesRawGroupValue(row, key);
  return value === "" ? "-" : value;
}

export function salesRawAvgRate(salesAmount, quantity) {
  const quantityNumber = Number(quantity) || 0;
  if (!quantityNumber) return null;
  return (Number(salesAmount) || 0) / quantityNumber;
}

const MAX_SELECTED_VALUES = 4000;

function cleanSelected(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const selected = {};
  for (const [key, raw] of Object.entries(source)) {
    if (!FILTERABLE.has(key)) continue;
    const list = Array.isArray(raw) ? raw : [raw];
    const values = [];
    const seen = new Set();
    for (const item of list) {
      const text = String(item ?? "").trim().slice(0, 160);
      if (!text || text.toLowerCase() === "all" || seen.has(text)) continue;
      seen.add(text);
      values.push(text);
      if (values.length >= MAX_SELECTED_VALUES) break;
    }
    if (values.length) selected[key] = values;
  }
  return selected;
}

export function normalizeSalesRawQuery(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  let from = asDate(source.from);
  let to = asDate(source.to);
  if (from && to && from > to) {
    const swap = from;
    from = to;
    to = swap;
  }

  const explicitGroupBy = Object.prototype.hasOwnProperty.call(source, "groupBy");
  const rawGroupBy = explicitGroupBy ? source.groupBy : DEFAULT_SALES_RAW_GROUP_BY;
  const requested = Array.isArray(rawGroupBy)
    ? rawGroupBy
    : String(rawGroupBy ?? "").split(",");
  const groupBy = [];
  let sawToken = false;
  for (const key of requested) {
    const cleaned = String(key ?? "").trim();
    if (!cleaned) continue;
    sawToken = true;
    if (GROUPABLE.has(cleaned) && !groupBy.includes(cleaned)) groupBy.push(cleaned);
  }
  if (!groupBy.length && (!explicitGroupBy || sawToken)) {
    groupBy.push(...DEFAULT_SALES_RAW_GROUP_BY);
  }

  return {
    from,
    to,
    selected: cleanSelected(source.selected),
    groupBy,
  };
}

function dateMatches(row, filters) {
  const date = asDate(row?.transaction_date);
  if (!(filters.from || filters.to)) return true;
  if (!date) return false;
  if (filters.from && date < filters.from) return false;
  if (filters.to && date > filters.to) return false;
  return true;
}

function selectionMatches(row, selectedSets) {
  for (const [key, values] of selectedSets) {
    if (!values.has(salesRawFilterValue(row, key))) return false;
  }
  return true;
}

function sortOptionValues(values) {
  return [...values].sort((left, right) => left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: "base",
  }));
}

function blankMeasures(hasProfit) {
  const measures = { line_count: 0, quantity: 0, sales_amount: 0, output_amount: 0 };
  if (hasProfit) measures.profit_amount = 0;
  return measures;
}

function addMeasures(bucket, quantity, salesAmount, profitAmount, outputAmount, hasProfit) {
  bucket.line_count += 1;
  bucket.quantity += quantity;
  bucket.sales_amount += salesAmount;
  bucket.output_amount += outputAmount;
  if (hasProfit) bucket.profit_amount += profitAmount;
}

function finishMeasures(bucket, hasProfit) {
  bucket.quantity = round4(bucket.quantity);
  bucket.sales_amount = round4(bucket.sales_amount);
  bucket.output_amount = round4(bucket.output_amount);
  if (hasProfit) bucket.profit_amount = round4(bucket.profit_amount);
  return bucket;
}

function lineRecord(row, hasProfit) {
  const line = {};
  for (const column of SALES_RAW_COLUMNS) {
    if (column.optional && !hasProfit) continue;
    if (column.percent) {
      line[column.key] = salesRawGroupValue(row, column.key);
      continue;
    }
    if (column.measure || column.numeric) {
      line[column.key] = round4(row?.[column.key]);
      continue;
    }
    line[column.key] = salesRawGroupValue(row, column.key);
  }
  return line;
}

function compareLines(left, right) {
  const date = String(right.transaction_date || "").localeCompare(String(left.transaction_date || ""));
  if (date) return date;
  const voucher = String(left.voucher_number || "").localeCompare(String(right.voucher_number || ""), undefined, { numeric: true });
  if (voucher) return voucher;
  return String(right.id || "").localeCompare(String(left.id || ""), undefined, { numeric: true });
}

export function buildSalesRawExplorer(rows = [], request = {}, options = {}) {
  const hasProfit = Boolean(options.hasProfit);
  const filters = normalizeSalesRawQuery(request);
  if (!hasProfit) delete filters.selected.profit_amount;

  const lineLimit = Number.isFinite(options.lineLimit) ? options.lineLimit : SALES_RAW_LINE_LIMIT;
  const groupLimit = Number.isFinite(options.groupLimit) ? options.groupLimit : SALES_RAW_GROUP_LIMIT;
  const totals = blankMeasures(hasProfit);
  const grouped = new Map();
  const lines = [];
  const optionSets = new Map();
  for (const column of SALES_RAW_COLUMNS) {
    if (!column.filter || (column.optional && !hasProfit)) continue;
    optionSets.set(column.key, new Set());
  }
  const selectedSets = Object.entries(filters.selected).map(([key, values]) => [key, new Set(values)]);

  for (const sourceRow of rows || []) {
    const row = withUploadColumns(sourceRow);
    if (!dateMatches(row, filters)) continue;
    for (const [key, bucket] of optionSets) {
      bucket.add(salesRawFilterValue(row, key));
    }
    if (!selectionMatches(row, selectedSets)) continue;
    const quantity = Number(row?.quantity) || 0;
    const salesAmount = Number(row?.sales_amount) || 0;
    const profitAmount = hasProfit ? (Number(row?.profit_amount) || 0) : 0;
    const outputAmount = Number(row?.output_amount) || 0;
    addMeasures(totals, quantity, salesAmount, profitAmount, outputAmount, hasProfit);

    const keyParts = filters.groupBy.map((key) => salesRawGroupValue(row, key));
    const mapKey = keyParts.join("\u0001");
    let bucket = grouped.get(mapKey);
    if (!bucket) {
      bucket = blankMeasures(hasProfit);
      filters.groupBy.forEach((key, index) => {
        bucket[key] = keyParts[index];
      });
      grouped.set(mapKey, bucket);
    }
    addMeasures(bucket, quantity, salesAmount, profitAmount, outputAmount, hasProfit);
    lines.push(lineRecord(row, hasProfit));
  }

  finishMeasures(totals, hasProfit);
  const groupCount = grouped.size;
  let groups = [...grouped.values()];
  groups.sort((left, right) => {
    const byAbs = Math.abs(right.sales_amount) - Math.abs(left.sales_amount);
    if (byAbs) return byAbs;
    const bySales = right.sales_amount - left.sales_amount;
    if (bySales) return bySales;
    const firstKey = filters.groupBy[0];
    if (!firstKey) return 0;
    return String(left[firstKey] || "").localeCompare(String(right[firstKey] || ""), undefined, { numeric: true });
  });
  const groupsTruncated = groups.length > groupLimit;
  if (groupsTruncated) groups = groups.slice(0, groupLimit);
  for (const group of groups) finishMeasures(group, hasProfit);

  lines.sort(compareLines);
  const linesTruncated = lines.length > lineLimit;
  const visibleLines = linesTruncated ? lines.slice(0, lineLimit) : lines;

  return {
    batchId: String(options.batchId || ""),
    hasProfit,
    scannedRows: (rows || []).length,
    matchedLines: totals.line_count,
    groupBy: filters.groupBy,
    filters: {
      from: filters.from,
      to: filters.to,
      selected: filters.selected,
    },
    options: Object.fromEntries(
      [...optionSets].map(([key, bucket]) => [key, sortOptionValues(bucket)]),
    ),
    totals,
    groupCount,
    groupsTruncated,
    groups,
    linesTruncated,
    lineLimit,
    lines: visibleLines,
    scannedAt: options.scannedAt || null,
  };
}
