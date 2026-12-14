function asText(value) {
  return String(value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
}

export function normalizeImportHeader(value) {
  return asText(value)
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[%％]/g, " pct")
    .replace(/[\s_\-./\\()[\]:#*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function compactImportHeader(value) {
  return normalizeImportHeader(value).replace(/\s+/g, "");
}

export function parseImportNumber(value) {
  if (value === undefined || value === null || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return 0;

  const text = asText(value);
  if (!text) return 0;

  const wrappedNegative = /^\(.*\)$/.test(text);
  const stripped = text
    .replace(/[()]/g, "")
    .replace(/,/g, "")
    .replace(/[%％]/g, "")
    .replace(/[^\d.\-]/g, "")
    .trim();

  if (!stripped || stripped === "-" || stripped === ".") return 0;

  const parsed = Number(stripped);
  if (!Number.isFinite(parsed)) return 0;
  return wrappedNegative && parsed > 0 ? -parsed : parsed;
}

export function findImportValue(row, possibilities = []) {
  const keys = Object.keys(row || {});
  const wanted = possibilities.map((name) => normalizeImportHeader(name)).filter(Boolean);

  for (const key of keys) {
    if (wanted.includes(normalizeImportHeader(key))) return row[key];
  }

  const wantedCompact = possibilities.map((name) => compactImportHeader(name)).filter(Boolean);
  for (const key of keys) {
    if (wantedCompact.includes(compactImportHeader(key))) return row[key];
  }

  return null;
}

const PROFIT_HEADERS = [
  "gp",
  "g p",
  "g.p",
  "g.p.",
  "gp amount",
  "gp amt",
  "gp value",
  "gp amt.",
  "gross profit",
  "gross profit amount",
  "gross profit amt",
  "gross profit value",
  "gross profit amt.",
  "gross p l",
  "gross pl",
  "profit",
  "profit amount",
  "profit amt",
  "profit value",
  "profit loss",
  "p l",
  "pnl",
  "contribution",
  "contribution amount",
  "مجمل الربح",
  "الربح الإجمالي",
  "قيمة الربح",
  "ربح",
];

const PROFIT_COMPACT = new Set(PROFIT_HEADERS.map((name) => compactImportHeader(name)));
const MARGIN_COMPACT = new Set(["margin", "marginamount", "marginamt", "marginvalue"]);

function isPercentHeader(key) {
  const compact = compactImportHeader(key);
  return compact.includes("pct") || compact.endsWith("percent") || compact.endsWith("percentage");
}

function isProfitHeader(key) {
  if (isPercentHeader(key)) return false;
  const compact = compactImportHeader(key);
  if (PROFIT_COMPACT.has(compact)) return true;
  if (compact.includes("grossprofit")) return true;
  if (compact.includes("gpamount") || compact.includes("gpamt") || compact.includes("gpvalue")) return true;
  if (compact.includes("profitamount") || compact.includes("profitamt") || compact.includes("profitvalue")) {
    return true;
  }
  return false;
}

function isMarginAmountHeader(key) {
  if (isPercentHeader(key)) return false;
  return MARGIN_COMPACT.has(compactImportHeader(key));
}

export function detectProfitColumn(row = {}) {
  const keys = Object.keys(row || {});
  const profitKey = keys.find((key) => isProfitHeader(key));
  if (profitKey) return profitKey;
  return keys.find((key) => isMarginAmountHeader(key)) || null;
}

export function findProfitAmount(row = {}) {
  const key = detectProfitColumn(row);
  return key ? row[key] : null;
}

function hasImportCell(value) {
  return !(value === undefined || value === null || asText(value) === "");
}

/**
 * Uploaded columns that are not already their own sales_raw fields.
 * Cost, cost price, purchase cost, landed cost, COGS, GP %, and Profit %
 * stay out. Margin amount is profit_amount, not this object.
 */
export function salesUploadExtraData(row = {}) {
  const extra = {};
  const otherReference = asText(findImportValue(row, ["Other Reference"]));
  const godown = asText(findImportValue(row, ["Godown"]));
  const marginPercent = findImportValue(row, ["Margin %", "Margin Percent", "Margin Percentage"]);
  const output = findImportValue(row, ["Output"]);

  if (otherReference) extra.other_reference = otherReference;
  if (godown) extra.godown = godown;
  if (hasImportCell(marginPercent)) extra.margin_percent = parseImportNumber(marginPercent);
  if (hasImportCell(output)) extra.output_amount = parseImportNumber(output);

  return Object.keys(extra).length ? extra : null;
}

export function summarizeProfitImport(sourceRows = [], mappedRows = []) {
  const first = sourceRows[0] || {};
  const profitColumn = detectProfitColumn(first);
  const profitRows = (mappedRows || []).filter((row) => Number(row?.profit_amount || 0) !== 0).length;
  const profitSum = (mappedRows || []).reduce((sum, row) => sum + Number(row?.profit_amount || 0), 0);

  return {
    profitColumn,
    excelHeaders: Object.keys(first),
    profitRows,
    profitSum,
  };
}

/**
 * Power BI / Excel exports often append a Total footer, a Grand Total, or an
 * "Applied filters: …" note. Those are not sales lines. If they are inserted
 * into sales_raw, merge_sales_batch_by_dates moves them onto the live batch
 * (null transaction_date) and they accumulate forever.
 */
export function isSalesImportNoiseText(value) {
  const text = asText(value);
  if (!text) return false;

  const compact = compactImportHeader(text);
  if (
    compact === "total"
    || compact === "grandtotal"
    || compact === "subtotal"
    || compact === "overalltotal"
  ) {
    return true;
  }

  const lower = text.toLowerCase();
  if (lower.startsWith("applied filters")) return true;
  if (lower.startsWith("filters applied")) return true;
  return false;
}

/** Keep only real dated sales lines after Excel → mapped row conversion. */
export function isImportableMappedSalesRow(row = {}) {
  if (!row || typeof row !== "object") return false;
  if (isSalesImportNoiseText(row.voucher_number)) return false;
  if (isSalesImportNoiseText(row.customer_code)) return false;
  if (isSalesImportNoiseText(row.customer_name)) return false;
  if (isSalesImportNoiseText(row.item_code)) return false;
  if (!asText(row.transaction_date)) return false;
  if (!asText(row.customer_code)) return false;
  if (!asText(row.item_code)) return false;
  return true;
}
