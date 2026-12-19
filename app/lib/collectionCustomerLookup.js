import {
  collectionLookupLooksLikeCode,
  matchesCollectionCustomerQuery,
} from "./collectionQueueSearch.js";
import { collectionCustomerAccessScope, ensureCustomerVisibleToScope } from "./customerAccess.js";
import { findCustomersForSettlementSearch } from "./customerSearch.js";
import { resolveCustomerAccountCode } from "./outstanding.js";

export {
  collectionLookupLooksLikeCode,
  shouldAutoLookupCollectionCustomer,
} from "./collectionQueueSearch.js";

export const COLLECTION_NAME_NOT_FOUND = "No customer matches that name.";
export const COLLECTION_NAME_AMBIGUOUS = "Several customers match that name. Type the customer code.";

function normalizeQuery(value) {
  return String(value || "").trim();
}

export function uniqueCollectionCustomers(rows) {
  const unique = [];
  const seen = new Set();
  for (const row of rows || []) {
    const code = String(row?.customer_code || "").trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    unique.push(row);
  }
  return unique;
}

export function collectionRowsMatchingQuery(rows, query) {
  const needle = normalizeQuery(query);
  if (!needle) return [];
  return uniqueCollectionCustomers(
    (rows || []).filter((row) => matchesCollectionCustomerQuery(row, needle)),
  );
}

function isMissingCustomerError(error) {
  return String(error?.message || "") === "Customer not found.";
}

export async function resolveCollectionLookupCustomerCode(admin, scope, query, queuedRows = [], deps = {}) {
  const requested = normalizeQuery(query);
  if (!requested) throw new Error("Customer code is required");

  const ensureVisible = deps.ensureCustomerVisibleToScope || ensureCustomerVisibleToScope;
  const searchCustomers = deps.findCustomersForSettlementSearch || findCustomersForSettlementSearch;
  const accessScope = collectionCustomerAccessScope(scope);

  const queuedMatches = collectionRowsMatchingQuery(queuedRows, requested);
  if (queuedMatches.length === 1) {
    return String(queuedMatches[0].customer_code || "").trim();
  }
  if (queuedMatches.length > 1 && !collectionLookupLooksLikeCode(requested)) {
    throw new Error(COLLECTION_NAME_AMBIGUOUS);
  }

  const codeQuery = collectionLookupLooksLikeCode(requested)
    ? resolveCustomerAccountCode(requested)
    : requested;

  try {
    const customer = await ensureVisible(admin, codeQuery, accessScope);
    const code = String(customer?.customer_code || codeQuery).trim();
    if (code) return code;
  } catch (error) {
    if (!isMissingCustomerError(error) || collectionLookupLooksLikeCode(requested)) {
      throw error;
    }
  }

  const matches = collectionRowsMatchingQuery(
    await searchCustomers(admin, accessScope, requested),
    requested,
  );
  if (matches.length === 1) {
    const customer = await ensureVisible(admin, matches[0].customer_code, accessScope);
    return String(customer?.customer_code || matches[0].customer_code).trim();
  }
  if (matches.length > 1) throw new Error(COLLECTION_NAME_AMBIGUOUS);
  throw new Error(COLLECTION_NAME_NOT_FOUND);
}
