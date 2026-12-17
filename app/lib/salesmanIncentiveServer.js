import { loadReceiptRowsByCustomer } from "./collectionAvgDays.js";
import { isCollectionOnlyAccess } from "./moduleAccess.js";
import { customerAccountCodesMatch, resolveCustomerAccountCode, toNumber } from "./outstanding.js";
import {
  normalizeReportSalesmanCode,
  normalizeReportSalesmanName,
  reportSalesmanCodeAliases,
} from "./salesmanReportIdentity.js";
import {
  buildSalesmanIncentiveReport,
  incentiveMonthRange,
  isExcludedIncentiveSalesman,
  parseIncentiveMonth,
  shiftIncentiveMonth,
} from "./salesmanIncentive.js";
import { DEFAULT_DATE_WINDOW_DAYS } from "./receiptsNotInTally.js";
import { addKsaCalendarDays, getKsaDateString, ksaDayBounds } from "./workdayActivity.js";

const SALES_SELECT = [
  "transaction_date",
  "voucher_number",
  "voucher_type",
  "reference",
  "customer_code",
  "customer_name",
  "salesman_code",
  "salesman_name",
  "sales_amount",
  "item_code",
  "item_name",
  "category",
  "local_import",
  "quantity",
].join(",");

const PAGE_SIZE = 1000;
// Vercel and Supabase sit in different regions, so each page is a long round
// trip; the full ledger must not be paged one request at a time.
const PAGE_CONCURRENCY = 6;
const CODE_CHUNK = 60;
const CHUNK_CONCURRENCY = 4;

function canonicalCode(value) {
  return resolveCustomerAccountCode(value);
}

function lookupByCustomerCode(map, customerCode) {
  const key = canonicalCode(customerCode);
  if (!key) return [];
  if (map.has(key)) return map.get(key) || [];
  for (const [candidate, rows] of map.entries()) {
    if (customerAccountCodesMatch(candidate, key)) return rows || [];
  }
  return [];
}

async function fetchPage(buildQuery, from, selectOptions) {
  const { data, error, count } = await buildQuery(selectOptions)
    .order("transaction_date", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  return { page: Array.isArray(data) ? data : [], count };
}

async function mapInBatches(items, size, worker) {
  const results = [];
  for (let index = 0; index < items.length; index += size) {
    // eslint-disable-next-line no-await-in-loop
    results.push(...await Promise.all(items.slice(index, index + size).map(worker)));
  }
  return results;
}

/**
 * `buildQuery(selectOptions)` must pass `selectOptions` to `.select()` so the
 * first page can return the exact row count; later pages then load in parallel.
 */
async function pageThrough(buildQuery) {
  const first = await fetchPage(buildQuery, 0, { count: "exact" });
  const all = [...first.page];
  if (first.page.length < PAGE_SIZE) return all;

  let from = PAGE_SIZE;
  const total = Number(first.count);
  if (Number.isFinite(total) && total > PAGE_SIZE) {
    const offsets = [];
    for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) offsets.push(offset);
    const pages = await mapInBatches(
      offsets,
      PAGE_CONCURRENCY,
      (offset) => fetchPage(buildQuery, offset).then(({ page }) => page),
    );
    pages.forEach((page) => all.push(...page));
    if (pages[pages.length - 1].length < PAGE_SIZE) return all;
    from = offsets[offsets.length - 1] + PAGE_SIZE;
  }

  // Rows added after the count (or no count): keep paging until a short page.
  while (true) {
    // eslint-disable-next-line no-await-in-loop
    const { page } = await fetchPage(buildQuery, from);
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return all;
}

/** Customer codes billed by the requested salesmen, across the whole ledger. */
async function loadCustomerCodesForSalesmen(admin, salesmanCodes) {
  const rows = await pageThrough((selectOptions) => admin
    .from("active_sales")
    .select("transaction_date,customer_code", selectOptions)
    .in("salesman_code", salesmanCodes.flatMap(reportSalesmanCodeAliases)));
  return [...new Set(rows.map((row) => String(row.customer_code || "").trim()).filter(Boolean))];
}

async function loadSalesRows(admin, { customerCodes = null } = {}) {
  if (!customerCodes) {
    return pageThrough((selectOptions) => admin
      .from("active_sales")
      .select(SALES_SELECT, selectOptions));
  }

  const chunks = [];
  for (let index = 0; index < customerCodes.length; index += CODE_CHUNK) {
    chunks.push(customerCodes.slice(index, index + CODE_CHUNK));
  }
  const pages = await mapInBatches(chunks, CHUNK_CONCURRENCY, (chunk) => pageThrough((selectOptions) => admin
    .from("active_sales")
    .select(SALES_SELECT, selectOptions)
    .in("customer_code", chunk)));
  return pages.flat();
}

/**
 * Build the salesman incentive report straight from Supabase.
 * Sales and receipts both load the full ledger from day 1, so a receipt in the
 * report month settles its real invoice no matter how old the bill is.
 *
 * Best-month history is derived from these same invoice rows (each row's own
 * `salesman_code`), not from `sales_bi_cube_v1`. The BI cube re-stamps every
 * past invoice with the customer master's current owner, so a reassigned
 * customer's old sales were credited to the new owner as their "best month".
 */
/** Active collector profiles (role collector, collection-only, or a CL code). */
export async function listIncentiveCollectorProfiles(admin) {
  try {
    const { data, error } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name");
    if (error) throw error;

    const seen = new Set();
    return (Array.isArray(data) ? data : [])
      .filter((row) => isCollectionOnlyAccess({
        role: row?.role,
        salesmanCode: row?.salesman_code,
      }))
      .map((row) => ({
        id: String(row.id || "").trim(),
        salesman_code: normalizeReportSalesmanCode(row.salesman_code) || String(row.id || "").trim(),
        salesman_name: normalizeReportSalesmanName(row.salesman_name)
          || normalizeReportSalesmanName(row.salesman_code),
        kind: "collector",
      }))
      .filter((row) => {
        if (!row.id || !row.salesman_code || seen.has(row.salesman_code)) return false;
        if (isExcludedIncentiveSalesman(row)) return false;
        seen.add(row.salesman_code);
        return true;
      })
      .sort((left, right) => left.salesman_code.localeCompare(right.salesman_code));
  } catch (error) {
    console.error("Unable to list incentive collectors:", error);
    return [];
  }
}

function visitCustomerCodes(visits) {
  const codes = new Set();
  (visits || []).forEach((visit) => {
    const raw = String(visit?.customer_code || "").trim();
    if (!raw) return;
    codes.add(raw);
    const canonical = canonicalCode(raw);
    if (canonical) codes.add(canonical);
  });
  return [...codes];
}

/** Collector visits in the incentive month, plus the receipt-match date window. */
async function loadCollectorVisits(admin, collectors, monthKey) {
  const ids = [...new Set((collectors || []).map((row) => String(row?.id || "").trim()).filter(Boolean))];
  if (!ids.length) return [];

  const range = incentiveMonthRange(monthKey);
  const fromDate = addKsaCalendarDays(range.from, -DEFAULT_DATE_WINDOW_DAYS);
  const toDate = addKsaCalendarDays(range.to, DEFAULT_DATE_WINDOW_DAYS);
  const { startIso } = ksaDayBounds(fromDate);
  const { endIso } = ksaDayBounds(toDate);
  const rows = [];
  let from = 0;

  while (true) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await admin
      .from("collection_visits")
      .select("id,customer_code,amount_received,visit_outcome,saved_at,created_by")
      .in("created_by", ids)
      .gte("saved_at", startIso)
      .lte("saved_at", endIso)
      .order("saved_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows
    .filter((row) => toNumber(row.amount_received) > 0)
    .map((row) => ({
      id: row.id,
      customer_code: row.customer_code,
      amount_received: row.amount_received,
      visit_outcome: row.visit_outcome || "FUNDS_RECEIVED",
      saved_at: row.saved_at,
      created_by: row.created_by,
      visit_date: getKsaDateString(new Date(row.saved_at)),
    }))
    .filter((row) => row.visit_date);
}

export async function buildSalesmanIncentiveReportFromDb(admin, {
  month,
  salesmanCodes = [],
  includeCollectors = false,
} = {}) {
  const monthKey = parseIncentiveMonth(month);
  const requested = [...new Set((salesmanCodes || []).map((code) => normalizeReportSalesmanCode(code)).filter(Boolean))];

  let collectorProfiles = [];
  if (includeCollectors) {
    collectorProfiles = await listIncentiveCollectorProfiles(admin);
  }
  const collectorCodeSet = new Set(collectorProfiles.map((row) => row.salesman_code));
  const wantsCollectors = includeCollectors && (
    !requested.length || requested.some((code) => collectorCodeSet.has(code))
  );
  const selectedCollectors = wantsCollectors
    ? collectorProfiles.filter((row) => !requested.length || requested.includes(row.salesman_code))
    : [];

  let collectorVisits = [];
  if (selectedCollectors.length) {
    try {
      collectorVisits = await loadCollectorVisits(admin, selectedCollectors, monthKey);
    } catch (error) {
      console.error("Unable to load collector visits for incentive:", error);
      collectorVisits = [];
    }
  }

  // A collector does not own the invoices. Load the customers they visited,
  // plus any selected salesman's own customers. "All" still reads the full ledger.
  let customerCodes = null;
  if (requested.length) {
    const salesmanRequested = requested.filter((code) => !collectorCodeSet.has(code));
    const fromSalesmen = salesmanRequested.length
      ? await loadCustomerCodesForSalesmen(admin, salesmanRequested)
      : [];
    customerCodes = [...new Set([...fromSalesmen, ...visitCustomerCodes(collectorVisits)])];
  }

  const [salesRows, receiptsByCustomer] = await Promise.all([
    loadSalesRows(admin, { customerCodes }),
    loadReceiptRowsByCustomer(admin),
  ]);

  const salesByCustomer = new Map();
  const customerNames = new Map();
  salesRows.forEach((row) => {
    const key = canonicalCode(row.customer_code);
    if (!key) return;
    const list = salesByCustomer.get(key) || [];
    list.push(row);
    salesByCustomer.set(key, list);
    const name = String(row.customer_name || "").trim();
    if (name && !customerNames.has(key)) customerNames.set(key, name);
  });

  const customers = [...salesByCustomer.entries()].map(([key, transactions]) => ({
    customerCode: key,
    customerName: customerNames.get(key) || "",
    transactions,
    receipts: lookupByCustomerCode(receiptsByCustomer, key),
  }));

  const report = buildSalesmanIncentiveReport({
    month: monthKey,
    customers,
    salesmanCodes: requested.length ? requested : null,
    // No monthlySalesBySalesman: history comes from the invoice rows above.
    collectorVisits,
    collectors: selectedCollectors,
    includeZeroCollectors: requested.length > 0 && selectedCollectors.length > 0,
  });

  const range = incentiveMonthRange(monthKey);
  return {
    ...report,
    monthStart: range.from,
    monthEnd: range.to,
    customerCount: customers.length,
  };
}

/** Salesman codes + names billing in the report month or the month before it. */
export async function listIncentiveSalesmen(admin, { month } = {}) {
  const monthKey = parseIncentiveMonth(month);
  const previous = incentiveMonthRange(shiftIncentiveMonth(monthKey, -1));
  const current = incentiveMonthRange(monthKey);
  const rows = await pageThrough((selectOptions) => admin
    .from("active_sales")
    .select("transaction_date,salesman_code,salesman_name", selectOptions)
    .gte("transaction_date", previous.from)
    .lte("transaction_date", current.to));

  const names = new Map();
  rows.forEach((row) => {
    const code = normalizeReportSalesmanCode(row.salesman_code);
    if (!code) return;
    const name = normalizeReportSalesmanName(row.salesman_name)
      || normalizeReportSalesmanName(row.salesman_code);
    if (!names.has(code) || (!names.get(code) && name)) names.set(code, name);
  });

  return [...names.entries()]
    .map(([code, name]) => ({ salesman_code: code, salesman_name: name }))
    .filter((row) => !isExcludedIncentiveSalesman(row))
    .sort((left, right) => left.salesman_code.localeCompare(right.salesman_code));
}
