import { canonicalCustomerCode, resolveCustomerMasterExportFields } from "./customerCode.js";
import {
  customerHasSavedGps,
  fetchAllFilteredCustomers,
  readOutstandingDataset,
} from "./customerMasterQuery.js";
import { promoteEntryGpsToCustomerIfMissing } from "./customerGpsHistory.js";
import {
  findOutstandingForCustomer,
  hydrateOutstandingInvoices,
  laterDateOnly,
  latestOutstandingInvoiceDate,
  pickOutstandingSalesmanName,
} from "./outstanding.js";
import {
  findLegalTransferForCustomer,
  isExcludedCollectionQueueSalesman,
} from "./paymentCollections.js";
import {
  applySalesmanSpellingAliasesToUpper,
  canonicalizeSalesmanDisplayText,
} from "./salesmanSpellingAliases.js";

const VISIT_REPORT_LATEST_PREFIX = "visit_report_latest:";

export function extractGpsFromVisitLocation(location) {
  if (!location || typeof location !== "object") return null;
  const latitude = Number(location.latitude ?? location.lat);
  const longitude = Number(location.longitude ?? location.lng ?? location.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 || longitude === 0) return null;
  return { latitude, longitude };
}

export function preferLaterVisitGps(current, candidate) {
  if (!candidate?.latitude || !candidate?.longitude) return current || null;
  if (!current) return candidate;
  const currentMs = Date.parse(current.visitAt || "") || Number.NEGATIVE_INFINITY;
  const candidateMs = Date.parse(candidate.visitAt || "") || Number.NEGATIVE_INFINITY;
  return candidateMs >= currentMs ? candidate : current;
}

export function dateOnly(value) {
  const input = String(value || "").trim();
  if (!input) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(input)) return input.slice(0, 10);
  const parsed = Date.parse(input);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

export function laterVisitAt(...values) {
  let latest = "";
  let latestMs = Number.NEGATIVE_INFINITY;

  (values || []).forEach((value) => {
    const raw = String(value || "").trim();
    if (!raw) return;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      if (ms >= latestMs) {
        latestMs = ms;
        latest = raw;
      }
      return;
    }
    const only = dateOnly(raw);
    if (only && only > dateOnly(latest)) {
      latest = only;
      latestMs = Date.parse(`${only}T00:00:00Z`);
    }
  });

  return latest;
}

export function formatSalesmanDisplay(code, name) {
  const salesmanCode = canonicalizeSalesmanDisplayText(String(code || "").trim());
  const salesmanName = canonicalizeSalesmanDisplayText(String(name || "").trim());
  if (salesmanName && salesmanCode && salesmanName.toUpperCase() !== salesmanCode.toUpperCase()) {
    return `${salesmanName} (${salesmanCode})`;
  }
  return salesmanName || salesmanCode || "";
}

export function normalizeSalesmanFilter(value) {
  return applySalesmanSpellingAliasesToUpper(String(value || "").trim());
}

export function customerHasExcludedOutstandingNoGpsSalesman(row) {
  return [
    row?.salesman_name,
    row?.outstanding_salesman,
    row?.salesman_display,
    row?.current_salesman_code,
    row?.salesman_code,
  ].some((value) => isExcludedCollectionQueueSalesman(value));
}

export function customerIsTransferredToLegal(row, transfers) {
  const codes = [
    row?.customer_code,
  ].filter(Boolean);

  return codes.some((code) => Boolean(findLegalTransferForCustomer(transfers, code)?.is_transferred));
}

export function shouldIncludeOutstandingNoGpsCustomer(row, { legalTransfers = [] } = {}) {
  if (customerHasExcludedOutstandingNoGpsSalesman(row)) return false;
  if (customerIsTransferredToLegal(row, legalTransfers)) return false;
  return true;
}

/** `salesmanFilter` may be one value or an array (any match passes); empty / ALL matches every row. */
export function customerMatchesSalesmanFilter(row, salesmanFilter) {
  if (Array.isArray(salesmanFilter)) {
    const needles = salesmanFilter.filter((value) => {
      const needle = normalizeSalesmanFilter(value);
      return needle && needle !== "ALL";
    });
    if (!needles.length) return true;
    return needles.some((value) => customerMatchesSalesmanFilter(row, value));
  }
  const needle = normalizeSalesmanFilter(salesmanFilter);
  if (!needle || needle === "ALL") return true;

  const haystack = [
    row?.current_salesman_code,
    row?.salesman_code,
    row?.salesman_name,
    row?.salesman_display,
    row?.outstanding_salesman,
  ]
    .map((value) => applySalesmanSpellingAliasesToUpper(String(value || "").trim()))
    .filter(Boolean)
    .join(" ");

  return haystack.includes(needle);
}

export function sortOutstandingNoGpsRows(rows, sortKey = "outstanding") {
  const key = String(sortKey || "outstanding").toLowerCase();
  const copy = [...(rows || [])];

  copy.sort((left, right) => {
    if (key === "invoice") {
      return String(right.last_invoice_date || "").localeCompare(String(left.last_invoice_date || ""));
    }
    if (key === "visit") {
      return String(right.last_visit_date || "").localeCompare(String(left.last_visit_date || ""));
    }
    if (key === "name") {
      return String(left.customer_name || "").localeCompare(String(right.customer_name || ""));
    }
    const amountDiff = Number(right.total_outstanding || 0) - Number(left.total_outstanding || 0);
    if (amountDiff !== 0) return amountDiff;
    return String(left.customer_name || "").localeCompare(String(right.customer_name || ""));
  });

  return copy;
}

export function uniqueOutstandingNoGpsSalesmen(rows) {
  const byCode = new Map();

  (rows || []).forEach((row) => {
    const code = String(row.current_salesman_code || row.salesman_code || "").trim();
    const name = String(row.salesman_name || row.outstanding_salesman || "").trim();
    const key = code || name;
    if (!key) return;
    if (!byCode.has(key)) {
      byCode.set(key, {
        salesman_code: code,
        salesman_name: name || code,
        salesman_display: formatSalesmanDisplay(code, name || code),
      });
    }
  });

  return [...byCode.values()].sort((left, right) =>
    String(left.salesman_display || "").localeCompare(String(right.salesman_display || "")),
  );
}

export function enrichOutstandingNoGpsRow(row, {
  outstandingDataset = { rows: [], invoices: [] },
  invoices = [],
  salesmanNameByCode = new Map(),
  lastVisitByCustomer = new Map(),
  todayIso = new Date().toISOString(),
} = {}) {
  const display = resolveCustomerMasterExportFields(row);
  const customerCode = display.customer_code || String(row?.customer_code || "").trim();
  const customerName = display.customer_name || String(row?.customer_name || "").trim();
  const outstanding = findOutstandingForCustomer(outstandingDataset, customerCode, customerName);
  const outstandingInvoices = (invoices || []).length
    ? invoices
    : hydrateOutstandingInvoices(outstandingDataset);
  const lastInvoiceDate = laterDateOnly(
    row?.latest_transaction_date,
    latestOutstandingInvoiceDate(outstandingInvoices, customerCode, customerName, todayIso),
  );
  const salesmanCode = String(row?.current_salesman_code || "").trim();
  const salesmanName = String(
    salesmanNameByCode.get(salesmanCode.toUpperCase())
    || outstanding?.salesman
    || pickOutstandingSalesmanName(
      outstandingInvoices.filter((invoice) => {
        const invoiceCode = String(invoice?.customer_code || "").trim().toUpperCase();
        return invoiceCode === customerCode.toUpperCase() || invoiceCode.startsWith(`${customerCode.toUpperCase()} `);
      }),
    )
    || "",
  ).trim();
  const lookupCodes = [
    customerCode.toUpperCase(),
    String(row?.customer_code || "").trim().toUpperCase(),
  ].filter(Boolean);

  let lastVisit = "";
  lookupCodes.forEach((code) => {
    lastVisit = laterVisitAt(lastVisit, lastVisitByCustomer.get(code));
  });

  return {
    ...row,
    customer_code: customerCode,
    customer_name: customerName,
    total_outstanding: Number(row?.total_outstanding || outstanding?.total_outstanding || 0),
    last_invoice_date: lastInvoiceDate || "",
    last_visit_date: dateOnly(lastVisit) || "",
    salesman_code: salesmanCode,
    salesman_name: salesmanName,
    salesman_display: formatSalesmanDisplay(salesmanCode, salesmanName),
    outstanding_salesman: String(outstanding?.salesman || "").trim(),
    missing_gps: !customerHasSavedGps(row),
  };
}

export function outstandingNoGpsExportRows(rows) {
  return (rows || []).map((row) => {
    const display = resolveCustomerMasterExportFields(row);
    return {
      "Customer Code": display.customer_code || row.customer_code || "",
      "Customer Name": display.customer_name || row.customer_name || "",
      Salesman: row.salesman_display || formatSalesmanDisplay(row.current_salesman_code, row.salesman_name),
      "Salesman Code": row.current_salesman_code || row.salesman_code || "",
      City: row.city || "",
      Area: row.area || "",
      "Outstanding Amount": Number(row.total_outstanding || 0),
      "Last Invoice Date": row.last_invoice_date || "",
      "Last Visit Date": row.last_visit_date || "",
    };
  });
}

function isMissingRelationError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || (message.includes("relation") && message.includes("does not exist"))
    || message.includes("could not find the table");
}

function chunk(values, size) {
  const items = [...values];
  const batches = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

async function loadSalesmanNameByCode(admin) {
  const { data, error } = await admin
    .from("profiles")
    .select("salesman_code,salesman_name");
  if (error) throw error;

  const map = new Map();
  (data || []).forEach((profile) => {
    const code = String(profile?.salesman_code || "").trim().toUpperCase();
    const name = String(profile?.salesman_name || "").trim();
    if (!code || !name) return;
    map.set(code, name);
  });
  return map;
}

async function loadLegalTransfers(admin) {
  const { data, error } = await admin
    .from("legal_transfers")
    .select("customer_code,is_transferred");

  if (error && isMissingRelationError(error)) return [];
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

async function loadLastVisitByCustomer(admin, customerCodes) {
  const latest = new Map();
  const codes = [...new Set(
    (customerCodes || [])
      .map((code) => String(code || "").trim().toUpperCase())
      .filter(Boolean),
  )];

  if (codes.length === 0) return latest;

  for (const batch of chunk(codes, 80)) {
    const settingKeys = batch.map((code) => `${VISIT_REPORT_LATEST_PREFIX}${code}`);
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", settingKeys);

    if (error && !isMissingRelationError(error)) throw error;

    (data || []).forEach((row) => {
      try {
        const parsed = JSON.parse(String(row?.setting_value || "null"));
        const customerCode = String(parsed?.customer_code || String(row?.setting_key || "").slice(VISIT_REPORT_LATEST_PREFIX.length))
          .trim()
          .toUpperCase();
        const visitAt = parsed?.captured_at || parsed?.saved_at || "";
        if (!customerCode || !visitAt) return;
        latest.set(customerCode, laterVisitAt(latest.get(customerCode), visitAt));
      } catch {
        // Ignore malformed visit fallback records.
      }
    });
  }

  for (const batch of chunk(codes, 80)) {
    const { data, error } = await admin
      .from("collection_visits")
      .select("customer_code,saved_at")
      .in("customer_code", batch)
      .order("saved_at", { ascending: false })
      .limit(4000);

    if (error && isMissingRelationError(error)) break;
    if (error) throw error;

    (data || []).forEach((row) => {
      const customerCode = String(row?.customer_code || "").trim().toUpperCase();
      if (!customerCode) return;
      latest.set(customerCode, laterVisitAt(latest.get(customerCode), row?.saved_at));
    });
  }

  return latest;
}

/**
 * Latest entry GPS per customer from My Day visit reports and collection visits.
 * Used to backfill customer master when older visits never promoted coordinates.
 */
export async function loadLastVisitGpsByCustomer(admin, customerCodes) {
  const latest = new Map();
  const codes = [...new Set(
    (customerCodes || [])
      .map((code) => String(code || "").trim().toUpperCase())
      .filter(Boolean),
  )];

  if (codes.length === 0) return latest;

  for (const batch of chunk(codes, 80)) {
    const settingKeys = batch.map((code) => `${VISIT_REPORT_LATEST_PREFIX}${code}`);
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", settingKeys);

    if (error && !isMissingRelationError(error)) throw error;

    (data || []).forEach((row) => {
      try {
        const parsed = JSON.parse(String(row?.setting_value || "null"));
        const customerCode = String(parsed?.customer_code || String(row?.setting_key || "").slice(VISIT_REPORT_LATEST_PREFIX.length))
          .trim()
          .toUpperCase();
        const gps = extractGpsFromVisitLocation(parsed?.location);
        if (!customerCode || !gps) return;
        latest.set(customerCode, preferLaterVisitGps(latest.get(customerCode), {
          ...gps,
          visitAt: parsed?.captured_at || parsed?.saved_at || "",
          source: "visit_report",
        }));
      } catch {
        // Ignore malformed visit fallback records.
      }
    });
  }

  for (const batch of chunk(codes, 80)) {
    const { data, error } = await admin
      .from("collection_visits")
      .select("customer_code,saved_at,latitude,longitude")
      .in("customer_code", batch)
      .order("saved_at", { ascending: false })
      .limit(4000);

    if (error && isMissingRelationError(error)) break;
    if (error && String(error.message || "").toLowerCase().includes("column")) break;
    if (error) throw error;

    (data || []).forEach((row) => {
      const customerCode = String(row?.customer_code || "").trim().toUpperCase();
      const gps = extractGpsFromVisitLocation(row);
      if (!customerCode || !gps) return;
      latest.set(customerCode, preferLaterVisitGps(latest.get(customerCode), {
        ...gps,
        visitAt: row?.saved_at || "",
        source: "collection_visit",
      }));
    });
  }

  return latest;
}

function visitGpsLookupCodes(row) {
  const stored = String(row?.stored_customer_code || "").trim();
  const display = String(row?.customer_code || "").trim();
  const canonical = canonicalCustomerCode(stored || display);
  return [...new Set(
    [stored, display, canonical]
      .map((value) => String(value || "").trim().toUpperCase())
      .filter(Boolean),
  )];
}

export async function backfillCustomerGpsFromLastVisits(admin, customers, {
  actor = { role: "system", salesman_name: "Visit GPS backfill" },
  visitGpsByCustomer = null,
} = {}) {
  const rows = Array.isArray(customers) ? customers : [];
  if (rows.length === 0) return { promoted: 0, codes: [] };

  const lookupCodes = [...new Set(rows.flatMap((row) => visitGpsLookupCodes(row)))];
  const gpsByCode = visitGpsByCustomer || await loadLastVisitGpsByCustomer(admin, lookupCodes);

  const codes = [];
  for (const row of rows) {
    if (customerHasSavedGps(row)) continue;
    const storedCode = String(row?.stored_customer_code || row?.customer_code || "").trim();
    if (!storedCode) continue;

    let visitGps = null;
    for (const key of visitGpsLookupCodes(row)) {
      visitGps = gpsByCode.get(key);
      if (visitGps) break;
    }
    if (!visitGps) continue;

    const updated = await promoteEntryGpsToCustomerIfMissing(admin, {
      // Write onto the real customers row (may be a dirty/name code), not only the display code.
      customerCode: storedCode,
      latitude: visitGps.latitude,
      longitude: visitGps.longitude,
      actor,
      customerRow: {
        ...row,
        customer_code: storedCode,
      },
    });
    if (updated) {
      codes.push(storedCode.toUpperCase());
      row.latitude = visitGps.latitude;
      row.longitude = visitGps.longitude;
    }
  }

  return { promoted: codes.length, codes };
}

export async function fetchOutstandingNoGpsCustomers(admin, {
  search = "",
  sort = "outstanding",
  activeFilter = "all",
  actor = null,
  backfillFromVisits = true,
} = {}) {
  let customers = await fetchAllFilteredCustomers(admin, {
    search,
    gpsFilter: "without",
    outstandingFilter: "with",
    activeFilter,
  });

  if (backfillFromVisits && customers.length) {
    const backfill = await backfillCustomerGpsFromLastVisits(admin, customers, {
      actor: actor || { role: "system", salesman_name: "Visit GPS backfill" },
    });
    if (backfill.promoted > 0) {
      // Re-read without-GPS set so promoted customers drop off the report.
      customers = await fetchAllFilteredCustomers(admin, {
        search,
        gpsFilter: "without",
        outstandingFilter: "with",
        activeFilter,
      });
    }
  }

  const outstandingDataset = await readOutstandingDataset(admin);
  const invoices = hydrateOutstandingInvoices(outstandingDataset);
  const [salesmanNameByCode, lastVisitByCustomer, legalTransfers] = await Promise.all([
    loadSalesmanNameByCode(admin),
    loadLastVisitByCustomer(
      admin,
      customers.map((row) => row.customer_code),
    ),
    loadLegalTransfers(admin),
  ]);

  const enriched = customers.map((row) => enrichOutstandingNoGpsRow(row, {
    outstandingDataset,
    invoices,
    salesmanNameByCode,
    lastVisitByCustomer,
  })).filter((row) => shouldIncludeOutstandingNoGpsCustomer(row, { legalTransfers }));

  return sortOutstandingNoGpsRows(enriched, sort);
}
