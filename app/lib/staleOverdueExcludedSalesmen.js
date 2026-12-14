import { applySalesmanSpellingAliases } from "./salesmanSpellingAliases.js";

/** Supplier / building-material books and Ahmed Hadia stay off credit follow-up digests and the Riyadh collector plan. */
export const COLLECTION_STALE_OVERDUE_EXCLUDED_SALESMAN_IDENTITIES = new Set([
  "ZIA",
  "ASRAR",
  "ASRAR AHMED",
  "ASHRAR",
  "ASHRAR AHMED",
  "AHMED HADIA",
  "AHMAD HADIYA",
  "AHMAD HADIA",
  "AHMED HADIYA",
]);

/** First-token aliases safe to treat as whole-book exclusions (never AHMED alone). */
const STALE_OVERDUE_EXCLUDED_FIRST_TOKENS = new Set(["ZIA", "ASRAR", "ASHRAR"]);

export function comparableSalesmanIdentity(value) {
  return applySalesmanSpellingAliases(
    String(value || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

/**
 * Pure identity set for exclusion checks. Callers that have a display label
 * (e.g. getCollectionSalesmanLabel) should pass it as salesman_name.
 */
export function collectSalesmanIdentities(source = {}) {
  const identities = new Set();
  [
    source?.salesman_code,
    source?.salesman_name,
    source?.current_salesman_code,
    source?.userName,
  ].forEach((value) => {
    const comparable = comparableSalesmanIdentity(value);
    if (!comparable) return;
    identities.add(comparable);
    // Keep a single-token code as-is (e.g. PARVEZ). Do not split multi-word
    // names into first-name tokens — AHMED NABIL must not match AHMED HADIA.
    const tokens = comparable.split(/\s+/).filter(Boolean);
    if (tokens.length === 1 && tokens[0].length >= 3) {
      identities.add(tokens[0]);
    }
    const parenthetical = String(value || "").match(/\(([^)]+)\)/);
    if (parenthetical) {
      const alias = comparableSalesmanIdentity(parenthetical[1]);
      if (alias) identities.add(alias);
    }
  });
  return identities;
}

export function isExcludedStaleOverdueSalesman(row = {}) {
  const rowIds = collectSalesmanIdentities({
    salesman_code: row?.salesman_code || row?.current_salesman_code,
    salesman_name: row?.salesman_name,
    current_salesman_code: row?.current_salesman_code,
    userName: row?.userName,
  });
  for (const identity of rowIds) {
    if (COLLECTION_STALE_OVERDUE_EXCLUDED_SALESMAN_IDENTITIES.has(identity)) {
      return true;
    }
    const tokens = identity.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && STALE_OVERDUE_EXCLUDED_FIRST_TOKENS.has(tokens[0])) {
      return true;
    }
  }
  return false;
}
