import { after, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  OUTSTANDING_DATASET_KEY,
  customerMatchesOutstandingCodeSet,
  resolveOutstandingCustomerOwnership,
} from "../../lib/outstanding";
import { mergeSalesSnapshots } from "../../lib/salesHistory";
import {
  missingReferencedSalesVouchers,
  pickFullMissingReferencedSales,
} from "../../lib/paymentBehavior.js";
import {
  customerHasMatchingSalesman,
  exactSalesmanCodesFromPairs,
  identitySearchPatternsFor,
  loadActiveSalesmanPairs,
} from "../../lib/salesmanIdentityMatch.js";
import {
  authSalesmanCodeCandidates,
  buildSalesmanScopeMatchers,
  expandMutualGroupScopeIdentities,
  mergeMutualGroupProfiles,
} from "../../lib/mutualSalesmanGroups.js";
import {
  customerSalesmanAssignmentMatchesScope,
  resolvePeersUnderSameHeadUserIds,
  resolveSubordinateUserIds,
} from "../../lib/salesHierarchy.js";
import { assignedSalesmanCodes } from "../../lib/customerSalesmanAssignment.js";
import { loadShareRowsForScope } from "../../lib/customerBookShares.js";
import {
  HISTORIC_PERFORMANCE_MONTHS,
  ksaMonthKey,
  nextMonthStart,
  selectMonthlyPerformanceMonths,
} from "../../lib/monthlyPerformanceMonths.js";
import {
  buildCustomerHistoryCodeCandidates,
  historyRowMatchesCodeCandidates,
  resolveCustomerHistoryName,
} from "../../lib/customerHistoryLookup.js";
import {
  RECEIPT_DATASET_KEY,
  RECEIPT_DATASET_STAMP_KEY,
  findReceiptsForCustomer,
  normalizeReceiptDataset,
} from "../../lib/receiptRegister.js";
import { profileHasCompanyWideSalesScope } from "../../lib/salesScopeAccess.js";

export const runtime = "nodejs";
export const maxDuration = 120;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const HISTORY_LIMIT = 30000;
const PEER_LIMIT = 30000;
// 24: pull full missing CN-referenced vouchers from sales_raw (1258C NFD/107).
const CACHE_VERSION = 24;
const MISSING_VOUCHER_CHUNK = 80;
const MISSING_VOUCHER_PAGE = 1000;
const RECEIPT_DATASET_MEMORY_TTL_MS = 60_000;

let receiptDatasetMemory = {
  loadedAt: 0,
  dataset: null,
  stamp: "",
};

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function isProductPromoterRole(role) {
  const normalized = normalizeRole(role);
  return normalized === "product-promoter" || normalized === "product_promoter";
}

function extractEmailLocalPart(email) {
  const raw = String(email || "").trim().toLowerCase();
  return raw.includes("@") ? raw.split("@")[0] : raw;
}

function normalizeLooseToken(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function normalizeName(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function flexibleNameLikePattern(value) {
  const tokens = String(value || "")
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);

  return tokens.length > 0 ? `%${tokens.join("%")}%` : "";
}

function namesLooselyMatch(left, right) {
  const leftToken = normalizeLooseToken(left);
  const rightToken = normalizeLooseToken(right);
  if (!leftToken || !rightToken) return false;
  return leftToken === rightToken || leftToken.includes(rightToken) || rightToken.includes(leftToken);
}

function normalizeRole(value) {
  return String(value || "").trim().toLowerCase();
}

function isSalesTeamRole(role) {
  const normalized = normalizeRole(role);
  return ["salesman", "manager", "admin", "report-user", "report_user", "invoice_maker", "invoice-maker"].includes(normalized);
}

function profileCodeCandidates(profile) {
  return [normalizeCode(profile?.salesman_code), normalizeCode(profile?.salesman_name)].filter(Boolean);
}

function authCodeCandidates(authUser) {
  return authSalesmanCodeCandidates(authUser);
}

function fuzzyMatchedProfileCodes(allProfiles, authUser) {
  const localPart = extractEmailLocalPart(authUser?.email);
  const localToken = normalizeLooseToken(localPart);
  if (!localToken) return [];

  return allProfiles
    .filter((profile) => {
      const nameToken = normalizeLooseToken(profile?.salesman_name);
      const codeToken = normalizeLooseToken(profile?.salesman_code);
      return (
        (nameToken && (nameToken.includes(localToken) || localToken.includes(nameToken)))
        || (codeToken && (codeToken.includes(localToken) || localToken.includes(codeToken)))
      );
    })
    .flatMap((profile) => profileCodeCandidates(profile));
}

function cacheKeyFor(customerCode, scope, { fullHistory = false } = {}) {
  const scopeIdentity = scope.hasAllAccess
    ? "ALL"
    : [...new Set(scope.visibleSalesmanCodes || [])].sort().join("|");
  let scopeHash = 0;

  for (let index = 0; index < scopeIdentity.length; index += 1) {
    scopeHash = ((scopeHash * 31) + scopeIdentity.charCodeAt(index)) >>> 0;
  }

  const historySuffix = fullHistory ? ":full" : "";
  // s26: pre-history receipts (before first sale) stay unmatched — 1620 NSTC JVs.
  return `customer_history_cache:${normalizeCode(customerCode)}:${scopeHash.toString(36)}:s26${historySuffix}`;
}

function parseJson(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

async function loadReceiptDatasetCached(admin) {
  const now = Date.now();
  const stamp = await loadReceiptDatasetStamp(admin);
  if (
    receiptDatasetMemory.dataset
    && receiptDatasetMemory.stamp === stamp
    && stamp
    && (now - receiptDatasetMemory.loadedAt) < RECEIPT_DATASET_MEMORY_TTL_MS
  ) {
    return receiptDatasetMemory.dataset;
  }

  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;

  const dataset = normalizeReceiptDataset(parseJson(data?.setting_value));
  receiptDatasetMemory = { loadedAt: now, dataset, stamp: stamp || String(dataset?.uploadedAt || "") };
  return dataset;
}

function receiptDatasetIsWarm() {
  return Boolean(
    receiptDatasetMemory.dataset
    && (Date.now() - receiptDatasetMemory.loadedAt) < RECEIPT_DATASET_MEMORY_TTL_MS
  );
}

async function loadReceiptDatasetStamp(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_STAMP_KEY)
    .maybeSingle();
  if (error) return "";
  return String(data?.setting_value || "");
}

async function loadCustomerReceiptBundle(admin, customerCode, customerName = "") {
  try {
    const dataset = await loadReceiptDatasetCached(admin);
    return {
      receipts: findReceiptsForCustomer(dataset, customerCode, customerName),
      uploadedAt: String(dataset?.uploadedAt || ""),
    };
  } catch {
    return { receipts: [], uploadedAt: "" };
  }
}

async function saveCachedReceipts(admin, cacheKey, receipts, uploadedAt) {
  let cached = await loadCached(admin, cacheKey);
  if (!cached) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    cached = await loadCached(admin, cacheKey);
  }
  if (!cached || !Array.isArray(cached.transactions)) return;
  await writeCached(admin, cacheKey, {
    ...cached,
    receipts,
    receiptDatasetUploadedAt: uploadedAt || cached.receiptDatasetUploadedAt || "",
  });
  if (uploadedAt) {
    await admin.from("system_settings").upsert({
      setting_key: RECEIPT_DATASET_STAMP_KEY,
      setting_value: uploadedAt,
    }, { onConflict: "setting_key" });
  }
}

function shouldIncludePeerTransactions({ fullHistory = false, includePeers = false } = {}) {
  // Settlement / full-ledger loads are already heavy (day-1 sales + receipt register).
  // Peer rows are only for Quick Order suggestions — skip them unless explicitly requested.
  if (includePeers) return true;
  return !fullHistory;
}

function writeCachedInBackground(admin, cacheKey, payload) {
  void writeCached(admin, cacheKey, payload).catch(() => {});
}

function monthKey(value) {
  const date = parseDateValue(value);
  if (!date || Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function parseDateValue(value) {
  if (!value) return null;

  const text = String(value).trim();
  if (!text) return null;

  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const isoDate = new Date(`${text.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(isoDate.getTime()) ? null : isoDate;
  }

  // Handles formats like 30/04/2025 or 30-04-2025.
  const dmyMatch = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const utc = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(utc.getTime())) return utc;
  }

  // Handles formats like "Wednesday, April 30, 2025".
  const longMonthMatch = text.match(/(?:^|,\s*)([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (longMonthMatch) {
    const candidate = new Date(`${longMonthMatch[1]} ${longMonthMatch[2]}, ${longMonthMatch[3]} UTC`);
    if (!Number.isNaN(candidate.getTime())) return candidate;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function monthStartFromKey(key) {
  const match = String(key || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  return `${match[1]}-${match[2]}-01`;
}

const HISTORY_ROW_SELECT = "id,import_batch_id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,salesman_code,salesman_name,item_code,item_name,category,quantity,sales_amount,rate,first_purchase_date,abc_class";

async function fetchCurrentMonthRows(admin, customerCode, fromDate, untilDate, customerName = "") {
  const codeCandidates = buildCustomerHistoryCodeCandidates(customerCode);
  const resolvedName = resolveCustomerHistoryName(customerCode, customerName);

  for (const codeCandidate of codeCandidates) {
    const { data, error } = await admin
      .from("active_sales")
      .select(HISTORY_ROW_SELECT)
      .eq("customer_code", codeCandidate)
      .gte("transaction_date", fromDate)
      .lt("transaction_date", untilDate)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(5000);

    if (error) throw error;
    if (Array.isArray(data) && data.length) return data;
  }

  const primaryTarget = codeCandidates.find((code) => /\d/.test(code)) || codeCandidates[0] || "";
  if (primaryTarget) {
    const targetNoZeros = primaryTarget.replace(/^0+/, "");
    const { data, error } = await admin
      .from("active_sales")
      .select(HISTORY_ROW_SELECT)
      .ilike("customer_code", `%${targetNoZeros || primaryTarget}%`)
      .gte("transaction_date", fromDate)
      .lt("transaction_date", untilDate)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(5000);

    if (error) throw error;
    const matched = (Array.isArray(data) ? data : []).filter((row) => (
      historyRowMatchesCodeCandidates(row.customer_code, codeCandidates)
    ));
    if (matched.length) return matched;
  }

  if (resolvedName) {
    const looseNameLike = flexibleNameLikePattern(resolvedName);
    if (looseNameLike) {
      const { data, error } = await admin
        .from("active_sales")
        .select(HISTORY_ROW_SELECT)
        .ilike("customer_name", looseNameLike)
        .gte("transaction_date", fromDate)
        .lt("transaction_date", untilDate)
        .order("transaction_date", { ascending: false })
        .order("id", { ascending: false })
        .limit(5000);

      if (error) throw error;
      const matched = (Array.isArray(data) ? data : []).filter((row) => (
        namesLooselyMatch(row.customer_name, resolvedName)
        || namesLooselyMatch(row.customer_code, resolvedName)
      ));
      if (matched.length) return matched;
    }
  }

  return [];
}

async function overlayCurrentMonthTransactions(admin, customerCode, transactions, customerName = "") {
  const currentKey = ksaMonthKey();
  const fromDate = monthStartFromKey(currentKey);
  const untilDate = nextMonthStart(currentKey);
  if (!fromDate || !untilDate) return Array.isArray(transactions) ? transactions : [];

  try {
    const live = await fetchCurrentMonthRows(admin, customerCode, fromDate, untilDate, customerName);
    if (!live.length) return Array.isArray(transactions) ? transactions : [];
    const others = (transactions || []).filter((row) => monthKey(row.transaction_date) !== currentKey);
    return mergeSalesSnapshots([...others, ...live]);
  } catch {
    return Array.isArray(transactions) ? transactions : [];
  }
}

function isStaleCache(updatedAt) {
  if (!updatedAt) return true;
  const stamp = new Date(updatedAt);
  if (Number.isNaN(stamp.getTime())) return true;

  const now = new Date();
  return (
    stamp.getUTCFullYear() !== now.getUTCFullYear()
    || stamp.getUTCMonth() !== now.getUTCMonth()
    || stamp.getUTCDate() !== now.getUTCDate()
  );
}

async function hasOutstandingCustomerAccess(admin, customerCode, scope) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", OUTSTANDING_DATASET_KEY)
    .maybeSingle();

  if (error) throw error;

  try {
    const dataset = JSON.parse(data?.setting_value || "null");
    const ownership = resolveOutstandingCustomerOwnership(
      dataset,
      scope.visibleSalesmanCodes,
      scope.scopeMatchers || null,
    );
    return customerMatchesOutstandingCodeSet(customerCode, ownership.ownedCustomerCodes);
  } catch {
    return false;
  }
}

async function resolveScope(admin, token) {
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    throw new Error("Invalid login session");
  }

  const { data: currentProfile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name")
    .eq("id", user.id)
    .single();

  if (profileError || !currentProfile) {
    throw new Error("Profile not found.");
  }

  const role = normalizeRole(currentProfile.role);
  const currentSalesmanCode = normalizeCode(currentProfile.salesman_code);

  const [profilesRes, usersRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name")
      .order("salesman_name"),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  const allProfiles = profilesRes.data || [];
  const scopedProfiles = allProfiles.filter((profile) => isSalesTeamRole(profile.role));
  const authUsers = usersRes.data?.users || [];
  const authMap = new Map(authUsers.map((entry) => [entry.id, entry]));
  const currentAuthUser = authMap.get(currentProfile.id) || user;
  const currentMetadata = currentAuthUser?.user_metadata || currentAuthUser?.app_metadata || {};
  const inheritedHeadCode = normalizeCode(currentMetadata.head_salesman_code);

  let members = [];
  if (["admin", "report-user", "report_user", "manager"].includes(role)) {
    members = scopedProfiles;
  } else if (isProductPromoterRole(role) && inheritedHeadCode) {
    const headProfile = {
      salesman_code: inheritedHeadCode,
      salesman_name: currentMetadata.head_salesman_name || inheritedHeadCode,
    };
    const peerIds = resolvePeersUnderSameHeadUserIds(authUsers, headProfile);

    members = scopedProfiles.filter((profile) => {
      const profileCode = normalizeCode(profile.salesman_code);
      return profileCode === inheritedHeadCode || peerIds.has(profile.id);
    });
  } else {
    const subordinateIds = resolveSubordinateUserIds(authUsers, currentProfile, allProfiles);

    members = scopedProfiles.filter((profile) => profile.id === currentProfile.id || subordinateIds.has(profile.id));

    // Keep self-scope even when profile role text is dirty (case/spacing mismatch).
    if (!members.some((profile) => profile.id === currentProfile.id)) {
      members = [currentProfile, ...members];
    }
  }

  const shareRows = await loadShareRowsForScope(admin, allProfiles);
  const shareOptions = shareRows == null ? {} : { shareRows };
  members = mergeMutualGroupProfiles(members, allProfiles, currentProfile, shareOptions);
  const mutualGroupCodes = expandMutualGroupScopeIdentities(allProfiles, currentProfile, shareOptions);
  const scopeMatchers = buildSalesmanScopeMatchers(members);
  const visibleSalesmanCodes = [...new Set([
    ...members.flatMap((member) => profileCodeCandidates(member)),
    ...authCodeCandidates(currentAuthUser),
    ...fuzzyMatchedProfileCodes(scopedProfiles, currentAuthUser),
    ...mutualGroupCodes,
  ])];
  const identitySearchPatterns = [...new Set(
    visibleSalesmanCodes.flatMap((code) => identitySearchPatternsFor(code)),
  )];

  return {
    hasAllAccess: profileHasCompanyWideSalesScope({
      role: currentProfile.role,
      salesmanCode: currentProfile.salesman_code,
      collectionOnlyMetadata: Boolean(currentMetadata.collection_only),
    }),
    visibleSalesmanCodes,
    mutualSalesmanCodes: mutualGroupCodes,
    identitySearchPatterns,
    scopeMatchers,
  };
}

async function ensureCustomerVisible(admin, customerCode, customerName, scope) {
  const { data: customer, error } = await admin
    .from("customers")
    .select("customer_code,current_salesman_code,previous_salesman_code")
    .eq("customer_code", customerCode)
    .maybeSingle();

  if (error) throw error;
  if (!customer) {
    // Some customer codes can be present in uploaded datasets but missing in customers master.
    // Allow request to continue; downstream sales query will return empty transactions if no history exists.
    return {
      customer_code: customerCode,
      current_salesman_code: "",
    };
  }

  async function hasHistoricalSalesAccess(codeCandidate) {
    const scopedSalesmanCodes = scope.visibleSalesmanCodes || [];
    const baseQuery = () => admin
      .from("sales_raw")
      .select("id")
      .eq("customer_code", codeCandidate)
      .limit(1);

    if (scopedSalesmanCodes.length > 0) {
      const { data: scopedRows, error: scopedError } = await baseQuery().in("salesman_code", scopedSalesmanCodes);
      if (scopedError) throw scopedError;
      if (Array.isArray(scopedRows) && scopedRows[0]?.id) return true;
    }

    if (scope.identitySearchPatterns.length > 0) {
      const matched = await customerHasMatchingSalesman(
        admin,
        "sales_raw",
        codeCandidate,
        scope.identitySearchPatterns,
      );
      if (matched) return true;
    }

    const { data: rawRows, error: rawError } = await baseQuery();
    if (rawError) throw rawError;
    return Boolean(Array.isArray(rawRows) && rawRows[0]?.id);
  }

  async function hasHistoricalNameAccess(nameCandidate) {
    const normalizedName = normalizeName(nameCandidate);
    if (!normalizedName) return false;
    const looseLike = flexibleNameLikePattern(normalizedName);
    if (!looseLike) return false;

    const scopedSalesmanCodes = scope.visibleSalesmanCodes || [];
    const baseQuery = () => admin
      .from("sales_raw")
      .select("id")
      .ilike("customer_name", looseLike)
      .limit(1);

    if (scopedSalesmanCodes.length > 0) {
      const { data: scopedRows, error: scopedError } = await baseQuery().in("salesman_code", scopedSalesmanCodes);
      if (scopedError) throw scopedError;
      if (Array.isArray(scopedRows) && scopedRows[0]?.id) return true;
    }

    const { data: rawRows, error: rawError } = await baseQuery();
    if (rawError) throw rawError;
    return Boolean(Array.isArray(rawRows) && rawRows[0]?.id);
  }

  if (!scope.hasAllAccess && !assignedSalesmanCodes(customer).some((code) => customerSalesmanAssignmentMatchesScope(code, scope))) {
    const normalizedInput = normalizeCode(customerCode);
    const leadingCodeMatch = normalizedInput.match(/^([A-Z0-9]+)/);
    const leadingCode = normalizeCode(leadingCodeMatch?.[1] || "");
    const codeCandidates = [...new Set([normalizedInput, leadingCode].filter(Boolean))];

    let hasHistoryAccess = false;
    for (const codeCandidate of codeCandidates) {
      const { data: historyRow, error: historyError } = await admin
        .from("active_sales")
        .select("id")
        .eq("customer_code", codeCandidate)
        .in("salesman_code", scope.visibleSalesmanCodes || [])
        .limit(1);

      if (historyError) throw historyError;
      if (Array.isArray(historyRow) && historyRow[0]?.id) {
        hasHistoryAccess = true;
        break;
      }

      if (!hasHistoryAccess) {
        hasHistoryAccess = await hasHistoricalSalesAccess(codeCandidate);
      }

      if (!hasHistoryAccess) {
        hasHistoryAccess = await hasHistoricalNameAccess(customerName);
      }

      if (!hasHistoryAccess && scope.identitySearchPatterns.length > 0) {
        hasHistoryAccess = await customerHasMatchingSalesman(
          admin,
          "active_sales",
          codeCandidate,
          scope.identitySearchPatterns,
        );
        if (hasHistoryAccess) break;
      }
    }

    if (!hasHistoryAccess) {
      hasHistoryAccess = await hasOutstandingCustomerAccess(admin, customerCode, scope);
    }

    if (!hasHistoryAccess) {
      throw new Error("You do not have access to this customer.");
    }
  }

  return customer;
}

async function loadCached(admin, cacheKey) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", cacheKey)
    .maybeSingle();

  if (error) throw error;
  if (!data?.setting_value) return null;

  try {
    const parsed = JSON.parse(String(data.setting_value));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCached(admin, cacheKey, payload) {
  const { error } = await admin
    .from("system_settings")
    .upsert(
      {
        setting_key: cacheKey,
        setting_value: JSON.stringify(payload),
      },
      { onConflict: "setting_key" }
    );

  if (error) throw error;
}

async function loadMasterCustomerName(admin, customerCode) {
  const codeCandidates = buildCustomerHistoryCodeCandidates(customerCode);
  for (const codeCandidate of codeCandidates) {
    const { data, error } = await admin
      .from("customers")
      .select("customer_code,customer_name")
      .eq("customer_code", codeCandidate)
      .maybeSingle();
    if (error) throw error;
    if (data?.customer_name) return data.customer_name;
  }

  // Dirty masters sometimes store the party name as customer_code.
  const normalized = normalizeCode(customerCode);
  if (!normalized) return "";
  const { data, error } = await admin
    .from("customers")
    .select("customer_code,customer_name")
    .eq("customer_code", normalized)
    .maybeSingle();
  if (error) throw error;
  return data?.customer_name || "";
}

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * When active_sales dropped a voucher that a credit note still names, pull the
 * full historic invoice from sales_raw (newest batch) so settlement Sales excl
 * VAT matches Tally (1258C NFD/107 = 456,823, not the CN+residual estimate).
 */
async function fetchMissingReferencedSalesFromRaw(admin, customerCode, voucherNumbers) {
  const vouchers = (Array.isArray(voucherNumbers) ? voucherNumbers : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  if (!vouchers.length) return [];

  const codeCandidates = buildCustomerHistoryCodeCandidates(customerCode);
  const rows = [];

  async function fetchChunk(chunk, { filterCustomer }) {
    let from = 0;
    const out = [];
    while (true) {
      let query = admin
        .from("sales_raw")
        .select(HISTORY_ROW_SELECT)
        .in("voucher_number", chunk)
        .order("id", { ascending: true })
        .range(from, from + MISSING_VOUCHER_PAGE - 1);
      if (filterCustomer) {
        if (codeCandidates.length === 1) {
          query = query.eq("customer_code", codeCandidates[0]);
        } else if (codeCandidates.length > 1) {
          query = query.in("customer_code", codeCandidates);
        }
      }
      const { data, error } = await query;
      if (error) throw error;
      out.push(...(data || []));
      if (!data || data.length < MISSING_VOUCHER_PAGE) break;
      from += MISSING_VOUCHER_PAGE;
    }
    return out;
  }

  for (const chunk of chunkList(vouchers, MISSING_VOUCHER_CHUNK)) {
    const scoped = await fetchChunk(chunk, { filterCustomer: true });
    rows.push(...scoped);
    const found = new Set(
      scoped
        .map((row) => String(row?.voucher_number || "").trim().toUpperCase())
        .filter(Boolean),
    );
    const stillMissing = chunk.filter((voucher) => !found.has(String(voucher || "").trim().toUpperCase()));
    // Jeddah JNFD sales sometimes land under a wrong code (Saleem) while the CN
    // is on 1691 — pull by voucher only so pickFull can remap the customer.
    if (stillMissing.length) {
      rows.push(...await fetchChunk(stillMissing, { filterCustomer: false }));
    }
  }
  return rows;
}

async function attachMissingReferencedSalesFromRaw(admin, customerCode, transactions) {
  const source = Array.isArray(transactions) ? transactions : [];
  const missing = missingReferencedSalesVouchers(source);
  if (!missing.length) return source;
  try {
    const historyRows = await fetchMissingReferencedSalesFromRaw(admin, customerCode, missing);
    const extra = pickFullMissingReferencedSales(source, historyRows);
    if (!extra.length) return source;
    return mergeSalesSnapshots([...source, ...extra]);
  } catch {
    // sales_raw may be unavailable; CN-mirror fallback in paymentBehavior still runs.
    return source;
  }
}

async function fetchCustomerTransactions(admin, customerCode, customerName, scope, { fullHistory = false } = {}) {
  const codeCandidates = buildCustomerHistoryCodeCandidates(customerCode);
  const masterCustomerName = await loadMasterCustomerName(admin, customerCode);
  const normalizedCustomerName = resolveCustomerHistoryName(
    customerCode,
    customerName,
    masterCustomerName,
  );
  const digitTargets = codeCandidates.filter((code) => /\d/.test(code));
  const primaryTarget = digitTargets[0] || codeCandidates[0] || normalizeCode(customerCode);
  const targetNoZeros = String(primaryTarget || "").replace(/^0+/, "");

  async function fetchHistoryPages(buildQuery) {
    const pageSize = 1000;
    const result = [];

    while (result.length < HISTORY_LIMIT) {
      const from = result.length;
      const { data, error } = await buildQuery()
        .range(from, Math.min(from + pageSize, HISTORY_LIMIT) - 1);

      if (error) throw error;
      const page = data || [];
      result.push(...page);
      if (page.length < pageSize) break;
    }

    return result;
  }

  function customerQuery(matchValue) {
    return admin
      .from("active_sales")
      .select(HISTORY_ROW_SELECT)
      .eq("customer_code", matchValue)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false });
  }

  let rows = [];
  for (const codeCandidate of codeCandidates) {
    rows = await fetchHistoryPages(() => customerQuery(codeCandidate));
    if (rows.length > 0) break;
  }

  if (rows.length === 0 && primaryTarget && /\d/.test(primaryTarget)) {
    // Fallback for dirty imported codes (different case/spacing/leading zeros or code+suffix text).
    const looseLike = `%${targetNoZeros || primaryTarget}%`;
    const fallbackData = await fetchHistoryPages(() => admin
      .from("active_sales")
      .select(HISTORY_ROW_SELECT)
      .ilike("customer_code", looseLike)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: false }));

    rows = (Array.isArray(fallbackData) ? fallbackData : []).filter((row) => (
      historyRowMatchesCodeCandidates(row.customer_code, codeCandidates)
    ));
  }

  if (rows.length === 0 && normalizedCustomerName) {
    const looseNameLike = flexibleNameLikePattern(normalizedCustomerName);
    if (looseNameLike) {
      const fallbackData = await fetchHistoryPages(() => admin
        .from("active_sales")
        .select(HISTORY_ROW_SELECT)
        .ilike("customer_name", looseNameLike)
        .order("transaction_date", { ascending: false })
        .order("id", { ascending: false }));

      rows = (Array.isArray(fallbackData) ? fallbackData : []).filter((row) => (
        namesLooselyMatch(row.customer_name, normalizedCustomerName)
        || namesLooselyMatch(row.customer_code, normalizedCustomerName)
      ));
    }
  }

  // Merge overlapping replacement snapshots before selecting historical months.
  const sortedRows = mergeSalesSnapshots(rows)
    .map((row) => {
      const parsed = parseDateValue(row.transaction_date);
      return {
        ...row,
        __stamp: parsed ? parsed.getTime() : 0,
      };
    })
    .sort((a, b) => {
      if (b.__stamp !== a.__stamp) return b.__stamp - a.__stamp;
      return Number(b.id || 0) - Number(a.id || 0);
    });

  const currentKey = ksaMonthKey();

  // Settlement / full ledger: keep every sales month for this customer (day 1 → now).
  // Customer Audit performance window still uses the last 6 historic months + current.
  let baseTransactions;
  let monthKeys;
  let fromDate;

  if (fullHistory) {
    const allMonthKeys = [];
    const seenAll = new Set();
    for (const row of sortedRows) {
      const key = monthKey(row.transaction_date);
      if (!key || seenAll.has(key)) continue;
      seenAll.add(key);
      allMonthKeys.push(key);
    }
    allMonthKeys.sort();
    monthKeys = allMonthKeys;
    fromDate = monthStartFromKey(allMonthKeys[0] || "");
    baseTransactions = sortedRows.map(({ __stamp, ...row }) => row);
  } else {
    const uniqueNewestFirst = [];
    const seenMonths = new Set();
    let historicCount = 0;

    for (const row of sortedRows) {
      const key = monthKey(row.transaction_date);
      if (!key || seenMonths.has(key)) continue;

      seenMonths.add(key);
      uniqueNewestFirst.push(key);
      if (key !== currentKey && key < currentKey) historicCount += 1;
      if (historicCount >= HISTORIC_PERFORMANCE_MONTHS) break;
    }

    const selectedMonthKeys = selectMonthlyPerformanceMonths([...uniqueNewestFirst].reverse(), currentKey);
    const selectedMonthSet = new Set(selectedMonthKeys);

    monthKeys = selectedMonthKeys;
    fromDate = monthStartFromKey(selectedMonthKeys[0] || "");
    baseTransactions = sortedRows
      .filter((row) => selectedMonthSet.has(monthKey(row.transaction_date)))
      .map(({ __stamp, ...row }) => row);
  }

  const transactions = await attachMissingReferencedSalesFromRaw(
    admin,
    customerCode,
    baseTransactions,
  );

  if (fullHistory && transactions !== baseTransactions) {
    const allMonthKeys = [];
    const seenAll = new Set();
    for (const row of transactions) {
      const key = monthKey(row.transaction_date);
      if (!key || seenAll.has(key)) continue;
      seenAll.add(key);
      allMonthKeys.push(key);
    }
    allMonthKeys.sort();
    return {
      fromDate: monthStartFromKey(allMonthKeys[0] || ""),
      monthKeys: allMonthKeys,
      transactions,
    };
  }

  return {
    fromDate,
    monthKeys,
    transactions,
  };
}

async function fetchPeerTransactions(admin, scope, selectedMonthKeys, customerCode) {
  const monthSet = new Set((selectedMonthKeys || []).filter(Boolean));
  if (monthSet.size === 0) return [];

  let query = admin
    .from("active_sales")
    .select("id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,salesman_code,salesman_name,item_code,item_name,category,quantity,sales_amount,rate,first_purchase_date,abc_class")
    .neq("customer_code", customerCode)
    .order("transaction_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(PEER_LIMIT);

  if (!scope.hasAllAccess) {
    if (!Array.isArray(scope.identitySearchPatterns) || scope.identitySearchPatterns.length === 0) {
      return [];
    }

    const resolved = await loadActiveSalesmanPairs(admin);
    if (resolved.missing) {
      const identityFilters = scope.identitySearchPatterns.flatMap((pattern) => [
        `salesman_code.ilike.%${pattern}%`,
        `salesman_name.ilike.%${pattern}%`,
      ]);
      query = query.or(identityFilters.join(","));
    } else {
      const matchedCodes = exactSalesmanCodesFromPairs(resolved.pairs, scope.identitySearchPatterns);
      if (matchedCodes.length === 0) return [];
      query = query.in("salesman_code", matchedCodes);
    }
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = Array.isArray(data) ? data : [];

  return rows
    .filter((row) => monthSet.has(monthKey(row.transaction_date)))
    .map((row) => {
      const parsed = parseDateValue(row.transaction_date);
      return {
        ...row,
        __stamp: parsed ? parsed.getTime() : 0,
      };
    })
    .sort((a, b) => {
      if (b.__stamp !== a.__stamp) return b.__stamp - a.__stamp;
      return Number(b.id || 0) - Number(a.id || 0);
    })
    .map(({ __stamp, ...row }) => row);
}

async function refreshCustomerCache(
  admin,
  customerCode,
  cacheKey,
  scope,
  customerName = "",
  { fullHistory = false, includePeers = false } = {},
) {
  const fresh = await fetchCustomerTransactions(admin, customerCode, customerName, scope, { fullHistory });
  const peerTransactions = shouldIncludePeerTransactions({ fullHistory, includePeers })
    ? await fetchPeerTransactions(admin, scope, fresh.monthKeys, customerCode)
    : [];
  const payload = {
    version: CACHE_VERSION,
    updatedAt: new Date().toISOString(),
    fromDate: fresh.fromDate,
    fullHistory: Boolean(fullHistory),
    transactions: fresh.transactions,
    peerTransactions,
  };

  writeCachedInBackground(admin, cacheKey, payload);
  return payload;
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const url = new URL(request.url);
    const customerCode = normalizeCode(url.searchParams.get("customerCode"));
    const customerName = normalizeName(url.searchParams.get("customerName"));
    const forceRefresh = String(url.searchParams.get("refresh") || "").trim() === "1";
    const scopeParam = String(url.searchParams.get("scope") || "").trim().toLowerCase();
    const fullHistory = String(url.searchParams.get("fullHistory") || "").trim() === "1"
      || scopeParam === "settlement";
    // Bulk reconciliation scans: skip peer rows and cache writes.
    const lite = String(url.searchParams.get("lite") || "").trim() === "1";
    const includePeers = String(url.searchParams.get("includePeers") || "").trim() === "1";
    const wantPeers = shouldIncludePeerTransactions({ fullHistory, includePeers });
    const waitReceipts = ["1", "true", "yes"].includes(
      String(url.searchParams.get("waitReceipts") || "").trim().toLowerCase(),
    );

    if (!customerCode) {
      return NextResponse.json({ success: false, error: "Customer code is required." }, { status: 400 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.replace("Bearer ", "");
    const scope = await resolveScope(admin, token);
    await ensureCustomerVisible(admin, customerCode, customerName, scope);

    const key = cacheKeyFor(customerCode, scope, { fullHistory });
    const [cached, receiptStamp] = await Promise.all([
      loadCached(admin, key),
      loadReceiptDatasetStamp(admin),
    ]);
    const cachedReceipts = Array.isArray(cached?.receipts) ? cached.receipts : null;
    const receiptsAreCurrent = Boolean(
      receiptStamp
      && cached?.receiptDatasetUploadedAt === receiptStamp
      && cachedReceipts
    );
    let receipts = receiptsAreCurrent ? cachedReceipts : [];
    let receiptsPending = false;
    if (!receiptsAreCurrent) {
      // Audit can paint sales first. Settlement PDF / New Order pass waitReceipts
      // because an empty receipt list marks every invoice Open.
      if (waitReceipts || receiptDatasetIsWarm()) {
        const bundle = await loadCustomerReceiptBundle(admin, customerCode, customerName);
        receipts = bundle.receipts;
        void saveCachedReceipts(admin, key, bundle.receipts, bundle.uploadedAt).catch(() => {});
      } else {
        // The receipt register is several MB. Waiting for it here drops the sales
        // response, and the audit screen then shows only the outstanding bill.
        receiptsPending = true;
        after(async () => {
          try {
            const bundle = await loadCustomerReceiptBundle(admin, customerCode, customerName);
            await saveCachedReceipts(admin, key, bundle.receipts, bundle.uploadedAt);
          } catch {
            // Sales invoices were already returned. Receipts stay empty until the next open.
          }
        });
      }
    }

    const isCurrentCacheVersion = Number(cached?.version || 0) === CACHE_VERSION;

    if (lite) {
      const cachedTransactions = cached && isCurrentCacheVersion && !forceRefresh && Array.isArray(cached.transactions)
        ? cached.transactions
        : [];
      const useCache = cachedTransactions.length > 0;
      const transactions = useCache
        ? await overlayCurrentMonthTransactions(admin, customerCode, cachedTransactions, customerName)
        : (await fetchCustomerTransactions(admin, customerCode, customerName, scope, { fullHistory })).transactions;

      return NextResponse.json({
        success: true,
        customerCode,
        fromDate: useCache ? cached.fromDate || "" : "",
        fullHistory: Boolean(fullHistory),
        source: useCache ? "cache" : "fresh",
        transactions,
        peerTransactions: [],
        receipts,
        receiptsPending,
      });
    }

    if (cached && isCurrentCacheVersion && !forceRefresh) {
      const stale = isStaleCache(cached.updatedAt);
      const cachedTransactions = Array.isArray(cached.transactions) ? cached.transactions : [];

      if (cachedTransactions.length === 0) {
        const fresh = await fetchCustomerTransactions(admin, customerCode, customerName, scope, { fullHistory });
        const peerTransactions = wantPeers
          ? await fetchPeerTransactions(admin, scope, fresh.monthKeys, customerCode)
          : [];
        const payload = {
          version: CACHE_VERSION,
          updatedAt: new Date().toISOString(),
          fromDate: fresh.fromDate,
          fullHistory: Boolean(fullHistory),
          transactions: fresh.transactions,
          peerTransactions,
        };
        writeCachedInBackground(admin, key, payload);

        return NextResponse.json({
          success: true,
          customerCode,
          fromDate: payload.fromDate,
          fullHistory: Boolean(fullHistory),
          updatedAt: payload.updatedAt,
          isStale: false,
          isRefreshing: false,
          source: "fresh",
          transactions: payload.transactions,
          peerTransactions: payload.peerTransactions,
          receipts,
          receiptsPending,
        });
      }

      if (stale) {
        // Return previous data immediately, refresh snapshot in background.
        void refreshCustomerCache(admin, customerCode, key, scope, customerName, {
          fullHistory,
          includePeers: wantPeers,
        }).catch(() => {});
      }

      const transactions = await overlayCurrentMonthTransactions(admin, customerCode, cachedTransactions, customerName);

      return NextResponse.json({
        success: true,
        customerCode,
        fromDate: cached.fromDate || "",
        fullHistory: Boolean(fullHistory),
        updatedAt: cached.updatedAt || "",
        isStale: stale,
        isRefreshing: stale,
        source: "cache",
        transactions,
        peerTransactions: wantPeers && Array.isArray(cached.peerTransactions) ? cached.peerTransactions : [],
        receipts,
        receiptsPending,
      });
    }

    const fresh = await fetchCustomerTransactions(admin, customerCode, customerName, scope, { fullHistory });
    const peerTransactions = wantPeers
      ? await fetchPeerTransactions(admin, scope, fresh.monthKeys, customerCode)
      : [];
    const payload = {
      version: CACHE_VERSION,
      updatedAt: new Date().toISOString(),
      fromDate: fresh.fromDate,
      fullHistory: Boolean(fullHistory),
      transactions: fresh.transactions,
      peerTransactions,
    };
    writeCachedInBackground(admin, key, payload);

    return NextResponse.json({
      success: true,
      customerCode,
      fromDate: payload.fromDate,
      fullHistory: Boolean(fullHistory),
      updatedAt: payload.updatedAt,
      isStale: false,
      isRefreshing: false,
      source: "fresh",
      transactions: payload.transactions,
      peerTransactions: payload.peerTransactions,
      receipts,
      receiptsPending,
    });
  } catch (error) {
    const message = error.message || "Unable to load customer history.";
    const status = /not authenticated|login|profile|access|customer not found/i.test(message) ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
