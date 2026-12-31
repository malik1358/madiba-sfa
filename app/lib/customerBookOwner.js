/**
 * Customer master book owner follows the salesman on the customer's latest real
 * sales voucher. Non-sale adjustment vouchers (Credit Note / Sales Return / Debit
 * Note) and placeholder salesmen (blank, NOT IN VOUCHER, etc.) never overwrite a
 * real owner, and re-uploading an older date never rolls ownership or
 * latest_transaction_date backward. An explicit Customer Master transfer lock
 * stays in effect until a strictly newer real sale arrives.
 */

const PLACEHOLDER_BOOK_SALESMEN = new Set([
  "NOT IN VOUCHER",
  "NOT ADDED IN VOUCHER",
  "N/A",
  "NA",
  "UNASSIGNED",
  "NONE",
  "-",
  "--",
]);

export function normalizeBookSalesman(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

export function isPlaceholderBookSalesman(value) {
  const normalized = normalizeBookSalesman(value);
  return !normalized || PLACEHOLDER_BOOK_SALESMEN.has(normalized);
}

export function hasRealBookSalesman(value) {
  return !isPlaceholderBookSalesman(value);
}

export function isOwnershipSalesVoucherType(voucherType) {
  const text = String(voucherType || "").trim();
  if (!text) return true;
  return !/credit\s*note|sales\s*return|debit\s*note/i.test(text);
}

function normalizeIsoDate(value) {
  const text = String(value || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

export function laterTransactionDate(existingDate, incomingDate) {
  const existing = String(existingDate || "").slice(0, 10);
  const incoming = String(incomingDate || "").slice(0, 10);
  if (!existing) return incoming || null;
  if (!incoming) return existing;
  return incoming > existing ? incoming : existing;
}

/**
 * Prefer the newest transaction_date, then the highest source_row_number on a tie.
 * Used when collapsing many sales lines into one customer-master upsert row.
 */
export function pickLatestCustomerRow(existing, candidate) {
  if (!existing) return candidate;
  if (!candidate) return existing;

  const existingDate = String(existing.transaction_date || "");
  const candidateDate = String(candidate.transaction_date || "");

  if (candidateDate && (!existingDate || candidateDate > existingDate)) {
    return candidate;
  }

  if (
    candidateDate
    && existingDate
    && candidateDate === existingDate
    && Number(candidate.source_row_number || 0) > Number(existing.source_row_number || 0)
  ) {
    return candidate;
  }

  return existing;
}

/**
 * Build the per-customer latest sales row map from in-memory import rows.
 * Prefer this over re-querying sales_raw: PostgREST silently truncates large
 * `.in(customer_code, …)` result sets, which left new parties (e.g. 1704)
 * out of the customer master after a successful sales merge.
 *
 * Also tracks the latest ownership-eligible sales row (`owner_salesman_code` /
 * `owner_transaction_date`) so a Credit Note / Debit Note / NOT IN VOUCHER row
 * in the same upload does not hide a real sales voucher's salesman.
 */
export function buildLatestCustomerMapFromRows(rows) {
  const latestByCode = new Map();
  const latestOwnerByCode = new Map();

  for (const row of rows || []) {
    const customerCode = String(row?.customer_code || "").trim();
    if (!customerCode) continue;

    latestByCode.set(
      customerCode,
      pickLatestCustomerRow(latestByCode.get(customerCode), row),
    );

    if (
      isOwnershipSalesVoucherType(row?.voucher_type)
      && hasRealBookSalesman(row?.salesman_code)
    ) {
      latestOwnerByCode.set(
        customerCode,
        pickLatestCustomerRow(latestOwnerByCode.get(customerCode), row),
      );
    }
  }

  const latestCustomer = new Map();
  for (const [customerCode, latestRow] of latestByCode) {
    const ownerRow = latestOwnerByCode.get(customerCode) || null;
    latestCustomer.set(customerCode, ownerRow
      ? {
          ...latestRow,
          owner_salesman_code: ownerRow.salesman_code,
          owner_transaction_date: ownerRow.transaction_date,
          owner_voucher_type: ownerRow.voucher_type || "",
        }
      : latestRow);
  }

  return latestCustomer;
}

/**
 * @param {object} input
 * @param {string} [input.existingSalesman] current book owner already stored
 * @param {string} [input.existingDate] stored latest_transaction_date (YYYY-MM-DD)
 * @param {string} [input.invoiceSalesman] salesman on the imported voucher
 * @param {string} [input.invoiceDate] transaction_date on the imported voucher (YYYY-MM-DD)
 * @param {string} [input.voucherType] voucher_type on the imported voucher
 * @param {string} [input.lockedSalesman] owner kept by an explicit transfer
 */
export function resolveImportedBookOwner({
  existingSalesman = "",
  existingDate = "",
  invoiceSalesman = "",
  invoiceDate = "",
  voucherType = "",
  lockedSalesman = "",
} = {}) {
  const locked = normalizeBookSalesman(lockedSalesman);
  const existing = normalizeBookSalesman(existingSalesman);
  const incoming = normalizeBookSalesman(invoiceSalesman);
  const storedDate = normalizeIsoDate(existingDate);
  const incomingDate = normalizeIsoDate(invoiceDate);
  const eligibleVoucher = isOwnershipSalesVoucherType(voucherType);
  const incomingIsReal = hasRealBookSalesman(incoming);
  const existingIsReal = hasRealBookSalesman(existing);

  if (locked) {
    if (
      eligibleVoucher
      && incomingIsReal
      && storedDate
      && incomingDate
      && incomingDate > storedDate
    ) {
      return incoming;
    }
    return locked;
  }

  if (!eligibleVoucher || !incomingIsReal) {
    return existing || incoming;
  }

  if (!existingIsReal) {
    return incoming;
  }

  if (storedDate && incomingDate && incomingDate < storedDate) {
    return existing;
  }

  return incoming;
}
