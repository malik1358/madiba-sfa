import { buildCustomerHistoryCodeCandidates } from "./customerHistoryLookup.js";
import { simulateAnnualRebateScheme } from "./annualRebateScheme.js";

const PAGE_SIZE = 1000;

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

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
 * Page all active_sales lines for the customer code candidates in [from, to].
 */
export async function loadAnnualRebateSalesRows(admin, {
  customerCode = "",
  year = 2026,
} = {}) {
  const code = normalizeCode(customerCode);
  if (!code) throw new Error("customerCode is required.");
  const { from, to } = yearBounds(year);
  const candidates = buildCustomerHistoryCodeCandidates(code);
  const codeSet = [...new Set([code, ...candidates.map(normalizeCode)].filter(Boolean))];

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

    if (codeSet.length === 1) {
      query = query.eq("customer_code", codeSet[0]);
    } else {
      query = query.in("customer_code", codeSet);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || "Unable to load active_sales.");
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    fromIdx += PAGE_SIZE;
    if (fromIdx > 200000) break;
  }

  return { rows, from, to, codeSet };
}

export async function simulateCustomerAnnualRebate(admin, {
  customerCode = "1224",
  year = 2026,
} = {}) {
  const { rows, from, to, codeSet } = await loadAnnualRebateSalesRows(admin, { customerCode, year });
  const display = await loadCustomerDisplay(admin, codeSet);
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
    codeCandidates: codeSet,
    lineCount: rows.length,
    asOf: new Date().toISOString(),
  };
}
