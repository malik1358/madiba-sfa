import { findOutstandingForCustomer, OUTSTANDING_DATASET_KEY } from "./outstanding.js";
import { canonicalCustomerCode, normalizeCustomerNameKey, resolveCustomerMasterExportFields } from "./customerCode.js";
import {
  CUSTOMER_MASTER_GPS_SELECT,
  CUSTOMER_MASTER_GPS_SELECT_FALLBACK,
  isMissingGpsAuditError,
} from "./customerGpsHistory.js";
import {
  hasRealBookSalesman,
  isOwnershipSalesVoucherType,
  laterTransactionDate,
  resolveImportedBookOwner,
} from "./customerBookOwner.js";

export function normalizeCustomerMasterSearch(value) {
  const trimmed = String(value || "").trim();
  let start = 0;
  let end = trimmed.length;
  while (start < end && trimmed[start] === "*") start += 1;
  while (end > start && trimmed[end - 1] === "*") end -= 1;
  return trimmed.slice(start, end).trim();
}

export function looksLikeCustomerCodeSearch(value) {
  return /^[0-9]{3,6}[A-Za-z]?$/i.test(normalizeCustomerMasterSearch(value));
}

export function postgrestIlikeContains(value) {
  const escaped = normalizeCustomerMasterSearch(value)
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/,/g, " ")
    .replace(/[()]/g, "")
    .trim();
  if (!escaped) return "";
  return `*${escaped}*`;
}

export function customerMatchesMasterSearch(row, search) {
  const needle = normalizeCustomerMasterSearch(search).toUpperCase();
  if (!needle) return true;

  const display = resolveCustomerMasterExportFields(row);
  const code = String(display.customer_code || "").trim().toUpperCase();
  const rawCode = String(row?.customer_code || "").trim().toUpperCase();
  const name = String(display.customer_name || row?.customer_name || "").trim().toUpperCase();
  const party = `${code} ${name}`.trim();

  if (looksLikeCustomerCodeSearch(needle)) {
    return code === needle
      || rawCode === needle
      || code.startsWith(`${needle} `)
      || rawCode.startsWith(`${needle} `)
      || rawCode.startsWith(`${needle}_`)
      || name.startsWith(`${needle} `)
      || party.startsWith(`${needle} `);
  }

  return `${rawCode} ${party}`.includes(needle);
}

export function normalizeCustomerMasterGpsFilter(rawValue, legacyMissingGps = false) {
  return String(rawValue || (legacyMissingGps ? "without" : "all")).toLowerCase();
}

export function normalizeCustomerMasterActiveFilter(rawValue) {
  const value = String(rawValue || "all").toLowerCase();
  if (value === "active" || value === "inactive") return value;
  return "all";
}

export function normalizeCustomerMasterOutstandingFilter(rawValue) {
  const value = String(rawValue || "all").toLowerCase();
  if (value === "with" || value === "without") return value;
  return "all";
}

export function customerRowFromSalesRaw(row) {
  const display = resolveCustomerMasterExportFields({
    customer_code: row?.customer_code,
    customer_name: row?.customer_name,
  });
  return {
    customer_code: display.customer_code || String(row?.customer_code || "").trim(),
    customer_name: display.customer_name || String(row?.customer_name || row?.customer_code || "").trim(),
    current_salesman_code: row?.salesman_code || null,
    latest_transaction_date: row?.transaction_date || null,
    is_active: true,
  };
}

export async function backfillCustomersFromSalesRaw(admin, search) {
  const code = normalizeCustomerMasterSearch(search);
  if (!looksLikeCustomerCodeSearch(code)) return [];

  const select = "customer_code,customer_name,salesman_code,transaction_date,voucher_type";
  const [exact, prefixCode, prefixName] = await Promise.all([
    admin.from("sales_raw").select(select).eq("customer_code", code).order("transaction_date", { ascending: false }).limit(20),
    admin.from("sales_raw").select(select).ilike("customer_code", `${code} %`).order("transaction_date", { ascending: false }).limit(20),
    admin.from("sales_raw").select(select).ilike("customer_name", `${code} %`).order("transaction_date", { ascending: false }).limit(20),
  ]);

  if (exact.error) throw exact.error;
  if (prefixCode.error) throw prefixCode.error;
  if (prefixName.error) throw prefixName.error;

  const sortedRows = [...(exact.data || []), ...(prefixCode.data || []), ...(prefixName.data || [])]
    .sort((left, right) => String(right.transaction_date || "").localeCompare(String(left.transaction_date || "")));
  const latest = sortedRows[0];
  const latestOwnerRow = sortedRows.find((row) => (
    isOwnershipSalesVoucherType(row?.voucher_type) && hasRealBookSalesman(row?.salesman_code)
  )) || latest;

  if (!latest) return [];

  const payload = customerRowFromSalesRaw(latest);
  if (!payload.customer_code) return [];
  if (latestOwnerRow?.salesman_code) {
    payload.current_salesman_code = latestOwnerRow.salesman_code;
  }

  const { data: existing, error: existingError } = await admin
    .from("customers")
    .select("customer_code,current_salesman_code,previous_salesman_code,latest_transaction_date")
    .eq("customer_code", payload.customer_code)
    .maybeSingle();
  if (existingError) throw existingError;

  if (existing) {
    const transferred = String(existing.previous_salesman_code || "").trim();
    payload.customer_code = existing.customer_code || payload.customer_code;
    payload.current_salesman_code = resolveImportedBookOwner({
      existingSalesman: existing.current_salesman_code,
      existingDate: existing.latest_transaction_date,
      invoiceSalesman: latestOwnerRow?.salesman_code || payload.current_salesman_code,
      invoiceDate: latestOwnerRow?.transaction_date || payload.latest_transaction_date,
      voucherType: latestOwnerRow?.voucher_type || "",
      lockedSalesman: transferred ? existing.current_salesman_code : "",
    }) || null;
    payload.latest_transaction_date = laterTransactionDate(
      existing.latest_transaction_date,
      payload.latest_transaction_date,
    );
  }

  const { error: upsertError } = await admin
    .from("customers")
    .upsert(payload, { onConflict: "customer_code" });
  if (upsertError) throw upsertError;

  const { data, error } = await admin
    .from("customers")
    .select(CUSTOMER_MASTER_GPS_SELECT)
    .eq("customer_code", payload.customer_code)
    .maybeSingle();
  if (error && isMissingGpsAuditError(error)) {
    const fallback = await admin
      .from("customers")
      .select(CUSTOMER_MASTER_GPS_SELECT_FALLBACK)
      .eq("customer_code", payload.customer_code)
      .maybeSingle();
    if (fallback.error) throw fallback.error;
    return fallback.data ? [fallback.data] : [payload];
  }
  if (error) throw error;
  return data ? [data] : [payload];
}

export function applyCustomerMasterFilters(query, { gpsFilter = "all", activeFilter = "all" } = {}) {
  let nextQuery = query;

  if (activeFilter === "active") {
    nextQuery = nextQuery.eq("is_active", true);
  } else if (activeFilter === "inactive") {
    nextQuery = nextQuery.eq("is_active", false);
  }

  if (gpsFilter === "without" || gpsFilter === "missing") {
    nextQuery = nextQuery.or("latitude.is.null,longitude.is.null,latitude.eq.0,longitude.eq.0");
  } else if (gpsFilter === "with" || gpsFilter === "has") {
    nextQuery = nextQuery
      .not("latitude", "is", null)
      .not("longitude", "is", null)
      .gt("latitude", 0)
      .gt("longitude", 0);
  }

  return nextQuery;
}

export function customerHasSavedGps(row) {
  const lat = Number(row?.latitude);
  const lng = Number(row?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
}

export function customerMasterCanonicalCode(row) {
  const display = resolveCustomerMasterExportFields(row);
  return (
    canonicalCustomerCode(display.customer_code || row?.customer_code)
    || String(display.customer_code || row?.customer_code || "").trim().toUpperCase()
  );
}

function chunkValues(values, size) {
  const items = [...values];
  const batches = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

/**
 * Without-GPS SQL filter can still return dirty codes like `1428_Name…`
 * while the clean `1428` row already has GPS. Drop those so Outstanding
 * Without GPS / Customer Master do not keep showing a false missing pin.
 */
export async function excludeRowsWithCanonicalGpsSibling(admin, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const missing = list.filter((row) => !customerHasSavedGps(row));
  if (!missing.length) return list;

  const canonicalCodes = [...new Set(
    missing
      .map((row) => customerMasterCanonicalCode(row))
      .filter(Boolean)
      .map((code) => String(code).trim().toUpperCase()),
  )];
  if (!canonicalCodes.length) return list;

  const codesWithGps = new Set();
  for (const batch of chunkValues(canonicalCodes, 40)) {
    // Case-insensitive: clean row may be `Zahrat` while canonical is `ZAHRAT`.
    const orFilter = batch
      .map((code) => `customer_code.ilike.${String(code).replace(/[,()]/g, "")}`)
      .filter(Boolean)
      .join(",");
    if (!orFilter) continue;

    const { data, error } = await admin
      .from("customers")
      .select("customer_code,latitude,longitude")
      .or(orFilter);
    if (error) throw error;
    (data || []).forEach((row) => {
      if (!customerHasSavedGps(row)) return;
      const code = String(customerMasterCanonicalCode(row) || "").trim().toUpperCase();
      if (code) codesWithGps.add(code);
    });
  }

  if (!codesWithGps.size) return list;
  return list.filter((row) => {
    if (customerHasSavedGps(row)) return true;
    const code = String(customerMasterCanonicalCode(row) || "").trim().toUpperCase();
    return !code || !codesWithGps.has(code);
  });
}

function customerMasterRowScore(row) {
  let score = 0;
  if (customerHasSavedGps(row)) score += 100;
  const date = Date.parse(row?.latest_transaction_date || "");
  if (Number.isFinite(date)) score += date / 1e12;
  const code = String(row?.customer_code || "").trim();
  if (code && !code.includes(" ")) score += 10;
  return score;
}

export function customerMasterDedupeKey(row) {
  const display = resolveCustomerMasterExportFields(row);
  return (
    canonicalCustomerCode(display.customer_code || row?.customer_code) ||
    display.customer_code ||
    normalizeCustomerNameKey(display.customer_name || row?.customer_name)
  );
}

export function dedupeCustomerMasterRows(rows) {
  const byKey = new Map();

  for (const row of rows || []) {
    const key = customerMasterDedupeKey(row);
    if (!key) continue;

    const display = resolveCustomerMasterExportFields(row);
    const storedCode = String(row?.stored_customer_code || row?.customer_code || "").trim();
    const normalized = {
      ...row,
      stored_customer_code: storedCode,
      customer_code: display.customer_code || row.customer_code || "",
      customer_name: display.customer_name || row.customer_name || "",
    };

    const existing = byKey.get(key);
    if (!existing || customerMasterRowScore(normalized) > customerMasterRowScore(existing)) {
      byKey.set(key, normalized);
    }
  }

  return [...byKey.values()].sort((left, right) =>
    String(left.customer_name || "").localeCompare(String(right.customer_name || "")),
  );
}

function parseOutstandingDataset(rawValue) {
  try {
    const parsed = JSON.parse(rawValue || "null");
    if (!parsed || typeof parsed !== "object") {
      return { rows: [] };
    }
    return {
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
      invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
    };
  } catch {
    return { rows: [], invoices: [] };
  }
}

export async function readOutstandingDataset(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", OUTSTANDING_DATASET_KEY)
    .maybeSingle();

  if (error) throw error;
  return parseOutstandingDataset(data?.setting_value);
}

export function enrichCustomerMasterOutstanding(rows, outstandingDataset) {
  return (rows || []).map((row) => {
    const outstanding = findOutstandingForCustomer(outstandingDataset, row.customer_code, row.customer_name);
    return {
      ...row,
      total_outstanding: Number(outstanding?.total_outstanding || 0),
    };
  });
}

export function applyCustomerMasterOutstandingFilter(rows, outstandingFilter = "all") {
  if (outstandingFilter === "with") {
    return (rows || []).filter((row) => Number(row.total_outstanding || 0) > 0);
  }
  if (outstandingFilter === "without") {
    return (rows || []).filter((row) => Number(row.total_outstanding || 0) <= 0);
  }
  return rows || [];
}

export async function fetchAllFilteredCustomers(admin, filters) {
  const pageSize = 1000;
  let from = 0;
  const rows = [];
  let selectColumns = CUSTOMER_MASTER_GPS_SELECT;

  while (true) {
    let query = admin
      .from("customers")
      .select(selectColumns)
      .order("customer_name", { ascending: true });

    query = applyCustomerMasterFilters(query, filters);

    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error && isMissingGpsAuditError(error) && selectColumns === CUSTOMER_MASTER_GPS_SELECT) {
      selectColumns = CUSTOMER_MASTER_GPS_SELECT_FALLBACK;
      from = 0;
      rows.length = 0;
      continue;
    }
    if (error) throw error;
    if (!Array.isArray(data) || data.length === 0) break;

    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  const deduped = dedupeCustomerMasterRows(rows);
  let searched = (deduped || []).filter((row) => customerMatchesMasterSearch(row, filters.search));

  if (looksLikeCustomerCodeSearch(filters.search) && searched.length === 0) {
    try {
      const created = await backfillCustomersFromSalesRaw(admin, filters.search);
      searched = dedupeCustomerMasterRows([...(deduped || []), ...created])
        .filter((row) => customerMatchesMasterSearch(row, filters.search));
    } catch {
      // Keep the empty search result if sales_raw cannot be read.
    }
  }

  const outstandingDataset = await readOutstandingDataset(admin);
  const enriched = enrichCustomerMasterOutstanding(searched, outstandingDataset);
  const outstandingFiltered = applyCustomerMasterOutstandingFilter(enriched, filters.outstandingFilter);
  const gpsFilter = String(filters.gpsFilter || "all").toLowerCase();
  if (gpsFilter === "without" || gpsFilter === "missing") {
    return excludeRowsWithCanonicalGpsSibling(admin, outstandingFiltered);
  }
  return outstandingFiltered;
}

export function customerMasterExportRows(customers) {
  return (customers || []).map((row) => {
    const display = resolveCustomerMasterExportFields(row);
    return {
      "Party Name": display.partyName,
      "Customer Code": display.customer_code,
      "Customer Name": display.customer_name,
      "Salesman Code": row.current_salesman_code || "",
      "Previous Salesman": row.previous_salesman_code || "",
      City: row.city || "",
      Area: row.area || "",
      Lattitude: row.latitude ?? "",
      Longitutde: row.longitude ?? "",
      "GPS Status": customerHasSavedGps(row) ? "With GPS" : "Missing GPS",
      "GPS Updated At": row.gps_updated_at || "",
      "GPS Updated By": row.gps_updated_by_name || "",
      "GPS Update Source": row.gps_update_source || "",
      Active: row.is_active ? "Yes" : "No",
      "Total Outstanding": Number(row.total_outstanding || 0),
      "Latest Transaction Date": row.latest_transaction_date || "",
    };
  });
}
