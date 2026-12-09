import { withSalesScopeMatchers } from "./customerAccess.js";
import { canonicalCustomerCode, removeDuplicateNameCodeCustomers } from "./customerCode.js";
import { customerMatchesSharedCodeSet } from "./customerShares.js";
import {
  applyCustomerSalesmanScopeFilter,
  customerAssignmentMatchesScope,
} from "./customerSalesmanAssignment.js";
import { isSoyebProfile } from "./mutualSalesmanGroups.js";
import { profileHasCompanyWideSalesScope } from "./salesScopeAccess.js";

const SEARCH_SELECT = "customer_code,customer_name,current_salesman_code,previous_salesman_code,latest_transaction_date,is_active";
const SEARCH_LIMIT = 20;

function normalizeSearchText(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

export function customerSearchOrFilter(query) {
  const needle = String(query || "").trim().replace(/[%_,()*"]/g, "");
  if (needle.length < 2) return "";
  const pattern = /[^A-Za-z0-9]/.test(needle) ? `"%${needle}%"` : `%${needle}%`;
  return `customer_code.ilike.${pattern},customer_name.ilike.${pattern}`;
}

/**
 * Numeric account codes ("1468", "1468_Name", "1468-BRANCH") are one customer.
 * Dedupe those by canonical code. Non-numeric codes keep their own raw key so
 * unrelated name-coded customers that share a first word are never merged.
 */
export function searchDedupeKey(row) {
  const code = normalizeSearchText(row?.customer_code);
  if (!code) return "";
  const canonical = normalizeSearchText(canonicalCustomerCode(code));
  return /^\d{3,6}[A-Z]?$/.test(canonical) ? canonical : code;
}

export function customerMatchesSearchScope(customer, scope) {
  if (!customer?.customer_code) return false;
  const matched = withSalesScopeMatchers(scope);
  if (matched.hasAllAccess) return true;
  if (customerAssignmentMatchesScope(customer, matched.scopeMatchers, matched.visibleSalesmanCodes)) {
    return true;
  }
  return customerMatchesSharedCodeSet(customer.customer_code, matched.sharedCustomerCodes);
}

function searchScore(customer, needle) {
  const code = normalizeSearchText(customer?.customer_code);
  const name = normalizeSearchText(customer?.customer_name);
  if (!needle) return 0;
  if (code === needle) return 100;
  if (code.startsWith(needle)) return 80;
  if (code.includes(needle)) return 60;
  if (name.startsWith(needle)) return 40;
  if (name.includes(needle)) return 20;
  return 0;
}

export function rankCustomerSearchRows(rows, query) {
  const needle = normalizeSearchText(query);
  return [...(rows || [])].sort((left, right) => {
    const scoreDelta = searchScore(right, needle) - searchScore(left, needle);
    if (scoreDelta) return scoreDelta;
    return normalizeSearchText(left?.customer_code).localeCompare(normalizeSearchText(right?.customer_code));
  });
}

async function readCustomerRows(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data || [];
}

/**
 * Typeahead lookup only needs hasAllAccess / salesman codes / shared codes.
 * Company-wide callers skip Auth listUsers + full hierarchy (the slow part of
 * resolveSalesScopeForUserId) and go straight to the customers ILIKE query.
 */
export async function resolveCustomerLookupScope(admin, user, resolveFullScope) {
  const userId = String(user?.id || "").trim();
  if (!admin || !userId) throw new Error("User not found.");
  if (typeof resolveFullScope !== "function") {
    throw new Error("Sales scope resolver is required.");
  }

  const { data: profile, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name")
    .eq("id", userId)
    .single();

  if (error || !profile) throw new Error("Profile not found.");

  const metadata = user.user_metadata || user.app_metadata || {};
  const hasAllAccess = profileHasCompanyWideSalesScope({
    role: profile.role,
    salesmanCode: profile.salesman_code,
    collectionOnlyMetadata: Boolean(metadata.collection_only),
  }) || isSoyebProfile(profile);

  if (hasAllAccess) {
    return {
      success: true,
      role: String(profile.role || "").trim().toLowerCase(),
      currentUserId: profile.id,
      currentSalesmanCode: String(profile.salesman_code || "").trim().toUpperCase().replace(/\s+/g, " "),
      hasAllAccess: true,
      mutualSalesmanCodes: [],
      visibleSalesmanCodes: [],
      sharedCustomerCodes: [],
      visibleUserIds: [profile.id].filter(Boolean),
      visibleMembers: [],
      hasSubordinates: false,
      pricingRegion: undefined,
      pricingRegions: [],
      pricingRegionBySalesmanCode: {},
    };
  }

  return resolveFullScope(admin, userId);
}

export async function findCustomersForSettlementSearch(admin, scope, query) {
  const filter = customerSearchOrFilter(query);
  if (!filter || !admin) return [];

  const matched = withSalesScopeMatchers(scope);
  const salesmanCodes = [...new Set((matched.visibleSalesmanCodes || []).map((code) => String(code || "").trim()).filter(Boolean))];
  const sharedCodes = [...new Set((matched.sharedCustomerCodes || []).map((code) => normalizeSearchText(code)).filter(Boolean))];

  let primary = null;
  if (matched.hasAllAccess || salesmanCodes.length) {
    primary = admin.from("customers").select(SEARCH_SELECT).or(filter);
    if (!matched.hasAllAccess) {
      primary = applyCustomerSalesmanScopeFilter(primary, salesmanCodes);
    }
    primary = primary.order("customer_code").limit(SEARCH_LIMIT);
  } else if (!sharedCodes.length) {
    return [];
  }

  const primaryRows = primary ? await readCustomerRows(primary) : [];
  let sharedRows = [];
  if (!matched.hasAllAccess && sharedCodes.length) {
    sharedRows = await readCustomerRows(
      admin.from("customers").select(SEARCH_SELECT).or(filter).in("customer_code", sharedCodes).limit(SEARCH_LIMIT),
    );
  }

  const byKey = new Map();
  for (const row of [...primaryRows, ...sharedRows]) {
    const code = normalizeSearchText(row?.customer_code);
    if (!code || !customerMatchesSearchScope(row, matched)) continue;
    const key = searchDedupeKey(row);
    const existing = byKey.get(key);
    // Keep the clean coded row (e.g. "1468") over messy copies ("1468_Customer Name").
    if (!existing || (code === key && normalizeSearchText(existing.customer_code) !== key)) {
      byKey.set(key, row);
    }
  }
  const merged = [...byKey.values()];

  return rankCustomerSearchRows(removeDuplicateNameCodeCustomers(merged), query).slice(0, SEARCH_LIMIT).map((row) => ({
    customer_code: row.customer_code,
    customer_name: row.customer_name || "",
    current_salesman_code: row.current_salesman_code || "",
    previous_salesman_code: row.previous_salesman_code || "",
    latest_transaction_date: row.latest_transaction_date || "",
  }));
}
