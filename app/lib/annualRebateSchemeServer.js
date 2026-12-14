import {
  OUTSTANDING_DATASET_KEY,
  buildOutstandingRow,
  normalizeCode,
} from "./outstanding.js";
import { buildCustomerHistoryCodeCandidates } from "./customerHistoryLookup.js";
import { simulateAnnualRebateScheme } from "./annualRebateScheme.js";
import {
  aggregateOutstandingBalances,
  buildOutstandingAnnualRebateRows,
  groupSalesRowsByCustomer,
} from "./annualRebateReport.js";

const PAGE_SIZE = 1000;

function yearBounds(year) {
  const y = Number(year);
  if (!Number.isFinite(y) || y < 2000 || y > 2100) {
    throw new Error("year must be a 4-digit calendar year.");
  }
  return {
    from: `${y}-01-01`,
    to: `${y}-12-31`,
  };
}

async function readSettingJson(admin, key) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();
  if (error) throw new Error(error.message || `Unable to read ${key}.`);
  const raw = data?.setting_value;
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

async function loadCustomerDisplay(admin, codes = []) {
  const wanted = codes.map(normalizeCode).filter(Boolean);
  if (!wanted.length) return { customerCode: "", customerName: "" };
  const { data, error } = await admin
    .from("customers")
    .select("customer_code,customer_name")
    .in("customer_code", wanted)
    .limit(20);
  if (error) throw new Error(error.message || "Unable to load customer.");
  const rows = Array.isArray(data) ? data : [];
  const preferred = rows.find((row) => normalizeCode(row?.customer_code) === wanted[0]) || rows[0];
  return {
    customerCode: String(preferred?.customer_code || wanted[0] || "").trim(),
    customerName: String(preferred?.customer_name || "").trim(),
  };
}

/**
 * Page active_sales lines for optional customer code candidates in [from, to].
 */
export async function loadAnnualRebateSalesRows(admin, {
  customerCode = "",
  year = 2026,
  customerCodes = null,
} = {}) {
  const { from, to } = yearBounds(year);
  let codeSet = null;
  if (Array.isArray(customerCodes) && customerCodes.length) {
    codeSet = [...new Set(customerCodes.map(normalizeCode).filter(Boolean))];
  } else if (String(customerCode || "").trim()) {
    const code = normalizeCode(customerCode);
    const candidates = buildCustomerHistoryCodeCandidates(code);
    codeSet = [...new Set([code, ...candidates.map(normalizeCode)].filter(Boolean))];
  }

  const rows = [];
  let fromIdx = 0;
  for (;;) {
    const toIdx = fromIdx + PAGE_SIZE - 1;
    let query = admin
      .from("active_sales")
      .select(
        "id,transaction_date,customer_code,customer_name,item_code,item_name,category,local_import,voucher_type,voucher_number,reference,sales_amount,quantity",
      )
      .gte("transaction_date", from)
      .lte("transaction_date", to)
      .order("transaction_date", { ascending: true })
      .order("id", { ascending: true })
      .range(fromIdx, toIdx);

    if (codeSet?.length === 1) {
      query = query.eq("customer_code", codeSet[0]);
    } else if (codeSet?.length) {
      query = query.in("customer_code", codeSet);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || "Unable to load active_sales.");
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    fromIdx += PAGE_SIZE;
    if (fromIdx > 500000) break;
  }

  return { rows, from, to, codeSet };
}

export async function simulateCustomerAnnualRebate(admin, {
  customerCode = "1224",
  year = 2026,
} = {}) {
  const { rows, from, to, codeSet } = await loadAnnualRebateSalesRows(admin, { customerCode, year });
  const display = await loadCustomerDisplay(admin, codeSet || [customerCode]);
  const fallbackName = String(rows[0]?.customer_name || "").trim();
  const result = simulateAnnualRebateScheme({
    rows,
    customerCode: display.customerCode || normalizeCode(customerCode),
    customerName: display.customerName || fallbackName,
    year: Number(year),
  });

  return {
    ...result,
    dateFrom: from,
    dateTo: to,
    codeCandidates: codeSet || [normalizeCode(customerCode)],
    lineCount: rows.length,
    asOf: new Date().toISOString(),
  };
}

/**
 * Outstanding customers + their annual rebate for a calendar year (credit sales only).
 * Loads sales for outstanding account codes in chunks so the report stays focused
 * on collection offers.
 */
export async function buildOutstandingAnnualRebateReport(admin, {
  year = 2026,
  onlyWithRebate = false,
} = {}) {
  const dataset = await readSettingJson(admin, OUTSTANDING_DATASET_KEY);
  const outstandingByCode = aggregateOutstandingBalances(dataset || {});
  const outstandingCodes = [...outstandingByCode.keys()];
  const { from, to } = yearBounds(year);

  const salesRows = [];
  const CHUNK = 80;
  const CONCURRENCY = 4;
  const slices = [];
  for (let index = 0; index < outstandingCodes.length; index += CHUNK) {
    slices.push(outstandingCodes.slice(index, index + CHUNK));
  }
  for (let index = 0; index < slices.length; index += CONCURRENCY) {
    const batch = slices.slice(index, index + CONCURRENCY);
    const loadedBatch = await Promise.all(
      batch.map((customerCodes) => loadAnnualRebateSalesRows(admin, {
        year,
        customerCodes,
      })),
    );
    loadedBatch.forEach((loaded) => salesRows.push(...loaded.rows));
  }

  const salesByCode = groupSalesRowsByCustomer(salesRows);
  const report = buildOutstandingAnnualRebateRows({
    outstandingByCode,
    salesByCode,
    year: Number(year),
    onlyWithOutstanding: true,
    onlyWithRebate: Boolean(onlyWithRebate),
  });

  const uploadedAt = dataset?.uploadedAt || dataset?.uploaded_at || dataset?.asOf || "";
  return {
    ...report,
    dateFrom: from,
    dateTo: to,
    outstandingUploadedAt: uploadedAt,
    outstandingCustomerCount: outstandingCodes.length,
    salesLineCount: salesRows.length,
    asOf: new Date().toISOString(),
  };
}

export { buildOutstandingRow };
