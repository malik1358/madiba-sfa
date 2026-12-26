import {
  fetchWithLocalCache,
  fetchWithLocalCacheResilient,
  readCacheEntry,
  removeCacheEntriesByPrefix,
  writeCacheEntry,
} from "./localDataStore.js";
import {
  finishDataRefreshJob,
  markDataRefreshStep,
  seedDataRefreshMeta,
  snapshotRefreshSteps,
  startDataRefreshJob,
} from "./dataRefreshStatus.js";
import { getSupabaseClient } from "./supabase.js";
import { buildScopeHash } from "./scopeHash.js";
import {
  buildPendingOrdersOrFilter,
  collectPagedRows,
  filterPendingOrdersForScope,
  PENDING_ORDER_STATUSES,
  PENDING_ORDERS_SELECT,
} from "./pendingOrdersQuery.js";

export { buildScopeHash } from "./scopeHash.js";

/** Auto-refresh device customer/item snapshot when older than this. */
export const SNAPSHOT_STALE_AFTER_MS = 60 * 60 * 1000;
export const COLLECTION_QUEUES_READY_EVENT = "madiba-collection-queues-ready";
const MOBILE_SNAPSHOT_META_KEY = "mobileSnapshot:meta:v1";
const COLLECTION_QUEUE_HYDRATE_WAIT_MS = 45000;
let snapshotHydrateInFlight = null;

export const CACHE_TTL = {
  scopeMs: 15 * 60 * 1000,
  customersBasicMs: 30 * 60 * 1000,
  customersEnrichedMs: 15 * 60 * 1000,
  customerHistoryMs: 24 * 60 * 60 * 1000,
  itemsMasterMs: 24 * 60 * 60 * 1000,
  outstandingMs: 24 * 60 * 60 * 1000,
  myDaySnapshotMs: 24 * 60 * 60 * 1000,
  collectionQueuesMs: 24 * 60 * 60 * 1000,
  pendingOrdersMs: 24 * 60 * 60 * 1000,
  mobileSnapshotMs: 7 * 24 * 60 * 60 * 1000,
};

function scopeCacheKey(userId) {
  // v6: field customer books also include the direct boss.
  return `scope:v6:${String(userId || "").trim()}`;
}

function customersCacheKey(
  scope,
  enriched = false,
  includeInactive = false,
  { includeLatestNearVisit = false, includeVisitSchedule = false, reportingTeamOnly = false } = {},
) {
  // v14: field customer lists include the direct boss's own customers.
  const prefix = enriched ? "customers:visible:enriched:v14" : "customers:visible:basic:v8";
  const inactiveSuffix = includeInactive ? ":with-inactive" : "";
  const nearVisitSuffix = includeLatestNearVisit ? ":near-visit" : "";
  const scheduleSuffix = includeVisitSchedule ? ":visit-schedule" : "";
  const teamSuffix = reportingTeamOnly ? ":reporting-team" : "";
  return `${prefix}${inactiveSuffix}${nearVisitSuffix}${scheduleSuffix}${teamSuffix}:${buildScopeHash(scope)}`;
}

function customerHistoryCacheKey(scope, customerCode, { fullHistory = false } = {}) {
  // v17: sales upload now clears server history caches; bump so devices drop
  // 24h local Settlement snapshots that still omit newly uploaded credit notes.
  // fullHistory = day-1 settlement history, not the 6-month BI window.
  const historySuffix = fullHistory ? ":full" : "";
  return `history:v17${historySuffix}:${buildScopeHash(scope)}:${String(customerCode || "").trim().toUpperCase()}`;
}

function itemsMasterCacheKey() {
  return "items:master:v1";
}

export const OUTSTANDING_CACHE_PREFIX = "outstanding:v2:";
export const OUTSTANDING_CACHE_CLEARED_EVENT = "madiba-outstanding-cache-cleared";
const OUTSTANDING_CACHE_CHANNEL = "madiba-outstanding-cache";

function outstandingCacheKey(customerCode, customerName) {
  return `${OUTSTANDING_CACHE_PREFIX}${String(customerCode || "").trim().toUpperCase()}:${String(customerName || "").trim().toUpperCase()}`;
}

function notifyOutstandingCacheCleared() {
  if (typeof window === "undefined") return;

  window.dispatchEvent(new CustomEvent(OUTSTANDING_CACHE_CLEARED_EVENT));
  try {
    const channel = new BroadcastChannel(OUTSTANDING_CACHE_CHANNEL);
    channel.postMessage({ type: "cleared" });
    channel.close();
  } catch {
    // BroadcastChannel is optional; same-tab listeners still get the window event.
  }
}

export async function invalidateOutstandingCache() {
  const removed = await removeCacheEntriesByPrefix(OUTSTANDING_CACHE_PREFIX);
  notifyOutstandingCacheCleared();
  return removed;
}

export function subscribeOutstandingCacheCleared(handler) {
  if (typeof window === "undefined" || typeof handler !== "function") {
    return () => {};
  }

  const onEvent = () => handler();
  window.addEventListener(OUTSTANDING_CACHE_CLEARED_EVENT, onEvent);

  let channel = null;
  try {
    channel = new BroadcastChannel(OUTSTANDING_CACHE_CHANNEL);
    channel.onmessage = onEvent;
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener(OUTSTANDING_CACHE_CLEARED_EVENT, onEvent);
    try {
      channel?.close();
    } catch {
      // Ignore channel close failures.
    }
  };
}

export const CUSTOMER_HISTORY_CACHE_PREFIX = "history:v17";
export const CUSTOMER_HISTORY_CACHE_CLEARED_EVENT = "madiba-customer-history-cache-cleared";
const CUSTOMER_HISTORY_CACHE_CHANNEL = "madiba-customer-history-cache";

function notifyCustomerHistoryCacheCleared() {
  if (typeof window === "undefined") return;

  window.dispatchEvent(new CustomEvent(CUSTOMER_HISTORY_CACHE_CLEARED_EVENT));
  try {
    const channel = new BroadcastChannel(CUSTOMER_HISTORY_CACHE_CHANNEL);
    channel.postMessage({ type: "cleared" });
    channel.close();
  } catch {
    // BroadcastChannel is optional; same-tab listeners still get the window event.
  }
}

// Sales/outstanding/receipt uploads change every customer's FIFO settlement math, so the
// per-customer history cache (used by Customer Audit / Payment Settlement) must be wiped
// whenever any of those files is uploaded — otherwise a 24h-old snapshot keeps showing.
export async function invalidateCustomerHistoryCache() {
  const removed = await removeCacheEntriesByPrefix(CUSTOMER_HISTORY_CACHE_PREFIX);
  notifyCustomerHistoryCacheCleared();
  return removed;
}

export function subscribeCustomerHistoryCacheCleared(handler) {
  if (typeof window === "undefined" || typeof handler !== "function") {
    return () => {};
  }

  const onEvent = () => handler();
  window.addEventListener(CUSTOMER_HISTORY_CACHE_CLEARED_EVENT, onEvent);

  let channel = null;
  try {
    channel = new BroadcastChannel(CUSTOMER_HISTORY_CACHE_CHANNEL);
    channel.onmessage = onEvent;
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener(CUSTOMER_HISTORY_CACHE_CLEARED_EVENT, onEvent);
    try {
      channel?.close();
    } catch {
      // Ignore channel close failures.
    }
  };
}

const COLLECTION_QUEUE_CACHE_VERSION = 7;
// Keep reading older queue caches so an app update does not blank the offline list.
const LEGACY_COLLECTION_QUEUE_CACHE_VERSIONS = [6, 5, 4];

function collectionQueuesCacheKey(scope, version = COLLECTION_QUEUE_CACHE_VERSION) {
  return `collectionQueues:v${version}:${buildScopeHash(scope)}`;
}

export function collectionQueuesHaveRows(queues) {
  return Boolean(
    queues?.dueCustomers?.length
    || queues?.notDueCustomers?.length
    || queues?.legalCustomers?.length,
  );
}

async function readCollectionQueuesEntryForScope(scope) {
  const currentKey = collectionQueuesCacheKey(scope);
  const current = await readCacheEntry(currentKey);
  if (collectionQueuesHaveRows(current?.value)) {
    return { key: currentKey, entry: current, migrated: false };
  }

  for (const version of LEGACY_COLLECTION_QUEUE_CACHE_VERSIONS) {
    const legacyKey = collectionQueuesCacheKey(scope, version);
    const legacy = await readCacheEntry(legacyKey);
    if (!collectionQueuesHaveRows(legacy?.value)) continue;

    await writeCacheEntry(currentKey, legacy.value, {
      ttlMs: CACHE_TTL.collectionQueuesMs,
      savedAt: legacy.savedAt,
    });
    return {
      key: currentKey,
      entry: {
        ...legacy,
        key: currentKey,
        value: legacy.value,
      },
      migrated: true,
    };
  }

  return { key: currentKey, entry: current || null, migrated: false };
}

function isBrowserOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function collectionScopeCacheKey(userId) {
  return `collectionScope:v1:${String(userId || "").trim()}`;
}

function myDaySnapshotCacheKey(userId, dateKey) {
  // v8: My Day and Visit Without Order snapshots drop other salesmen's customers.
  return `myday:v8:${String(userId || "").trim()}:${String(dateKey || "").trim()}`;
}

function pendingOrdersCacheKey(userId, scope) {
  // v4: page the full in-scope queue; the old latest-500 window dropped chase orders.
  return `pendingOrders:v4:${String(userId || "").trim()}:${buildScopeHash(scope)}`;
}

function pendingOrdersInvoiceMetaCacheKey(userId) {
  return `pendingOrdersInvoiceMeta:v1:${String(userId || "").trim()}`;
}

async function fetchMobileSnapshotNetwork(accessToken) {
  const response = await fetch("/api/mobile-snapshot", {
    cache: "no-store",
    priority: "low",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load mobile snapshot.");
  }
  return payload.snapshot;
}

async function fetchSalesScopeNetwork(accessToken) {
  const response = await fetch("/api/user/sales-scope", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.error || "Unable to load access scope.");
  }
  return data;
}

async function fetchVisibleCustomersNetwork(accessToken, {
  enriched = false,
  includeInactive = false,
  includeLatestNearVisit = false,
  includeVisitSchedule = false,
  reportingTeamOnly = false,
} = {}) {
  const params = new URLSearchParams();
  if (enriched) {
    params.set("includeRecentSales", "1");
    params.set("includeOutstanding", "1");
  }
  if (includeInactive) {
    params.set("includeInactive", "1");
  }
  if (includeLatestNearVisit) {
    params.set("includeLatestNearVisit", "1");
  }
  if (includeVisitSchedule) {
    params.set("includeVisitSchedule", "1");
  }
  if (reportingTeamOnly) {
    params.set("reportingTeamOnly", "1");
  }
  const query = params.toString() ? `?${params.toString()}` : "";
  const response = await fetch(`/api/customers/visible${query}`, {
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load visible customers.");
  }

  if (enriched) {
    return {
      customers: payload.customers || [],
      inactiveCustomers: payload.inactiveCustomers || [],
    };
  }

  return payload.customers || [];
}

async function fetchItemsMasterNetwork() {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const { data, error } = await supabase.from("items_master").select("*");
  if (error) throw error;

  return {
    rows: data || [],
    status: `SUCCESS: ${data?.length || 0} rows`,
  };
}

async function fetchOutstandingNetwork(accessToken, customerCode, customerName) {
  const response = await fetch(
    `/api/outstanding?customerCode=${encodeURIComponent(customerCode || "")}&customerName=${encodeURIComponent(customerName || "")}`,
    {
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load outstanding data.");
  }

  return {
    bucketLabels: payload.bucketLabels || [],
    customer: payload.customer || null,
    customerInvoices: payload.customerInvoices || [],
    uploadedAt: payload.uploadedAt || null,
    fileName: payload.fileName || "",
    needsInvoiceRowsReupload: Boolean(payload.needsInvoiceRowsReupload),
  };
}

export async function invalidateSalesScopeCache(userId) {
  const { removeCacheEntry } = await import("./localDataStore.js");
  await removeCacheEntry(scopeCacheKey(userId));
}

export async function fetchSalesScopeCached(options = {}) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  let accessToken = String(options.accessToken || "").trim();
  let userId = String(options.userId || "").trim();
  if (!accessToken || !userId) {
    const { data: { session } } = await supabase.auth.getSession();
    accessToken = String(session?.access_token || "").trim();
    userId = String(session?.user?.id || "").trim();
  }
  if (!accessToken || !userId) {
    throw new Error("Please login again.");
  }

  if (options.forceRefresh) {
    await invalidateSalesScopeCache(userId);
  }

  const result = await fetchWithLocalCache(
    scopeCacheKey(userId),
    CACHE_TTL.scopeMs,
    () => fetchSalesScopeNetwork(accessToken),
    { onUpdate: options.onUpdate },
  );

  return {
    scope: result.data,
    fromCache: result.fromCache,
    stale: result.stale,
  };
}

export async function upsertLocalVisibleCustomer(scope, customer) {
  if (!scope || !customer?.customer_code) return false;

  const code = String(customer.customer_code || "").trim().toUpperCase();
  const nextCustomer = { ...customer, customer_code: customer.customer_code };

  async function merge(enriched) {
    const key = customersCacheKey(scope, enriched);
    const entry = await readCacheEntry(key);
    if (enriched) {
      const current = entry?.value && typeof entry.value === "object" ? entry.value : { customers: [], inactiveCustomers: [] };
      const customers = [
        nextCustomer,
        ...(Array.isArray(current.customers) ? current.customers : []).filter((row) => (
          String(row?.customer_code || "").trim().toUpperCase() !== code
        )),
      ];
      await writeCacheEntry(key, { ...current, customers }, {
        ttlMs: enriched ? CACHE_TTL.customersEnrichedMs : CACHE_TTL.customersBasicMs,
      });
      return;
    }

    const current = Array.isArray(entry?.value) ? entry.value : [];
    await writeCacheEntry(
      key,
      [nextCustomer, ...current.filter((row) => String(row?.customer_code || "").trim().toUpperCase() !== code)],
      { ttlMs: CACHE_TTL.customersBasicMs },
    );
  }

  await Promise.all([merge(false), merge(true)]);
  return true;
}

export async function findCachedVisibleCustomerByCode(scope, customerCode) {
  const code = String(customerCode || "").trim().toUpperCase();
  if (!scope || !code) return null;

  const basicEntry = await readCacheEntry(customersCacheKey(scope, false));
  const basicRows = Array.isArray(basicEntry?.value) ? basicEntry.value : [];
  const basicMatch = basicRows.find((row) => String(row?.customer_code || "").trim().toUpperCase() === code);
  if (basicMatch) return basicMatch;

  const enrichedEntry = await readCacheEntry(customersCacheKey(scope, true));
  const enrichedValue = enrichedEntry?.value && typeof enrichedEntry.value === "object"
    ? enrichedEntry.value
    : null;
  const enrichedRows = [
    ...(Array.isArray(enrichedValue?.customers) ? enrichedValue.customers : []),
    ...(Array.isArray(enrichedValue?.inactiveCustomers) ? enrichedValue.inactiveCustomers : []),
  ];
  return enrichedRows.find((row) => String(row?.customer_code || "").trim().toUpperCase() === code) || null;
}

function visibleCustomerRowsFromCacheValue(value, enriched) {
  if (enriched) {
    return Array.isArray(value?.customers) ? value.customers : [];
  }
  return Array.isArray(value) ? value : [];
}

export async function fetchVisibleCustomersCached(accessToken, scope, options = {}) {
  const enriched = Boolean(options.enriched);
  const includeInactive = Boolean(options.includeInactive);
  const includeLatestNearVisit = Boolean(options.includeLatestNearVisit);
  const includeVisitSchedule = Boolean(options.includeVisitSchedule);
  const reportingTeamOnly = Boolean(options.reportingTeamOnly);
  const ttlMs = enriched ? CACHE_TTL.customersEnrichedMs : CACHE_TTL.customersBasicMs;
  const cacheKey = customersCacheKey(scope, enriched, includeInactive, {
    includeLatestNearVisit,
    includeVisitSchedule,
    reportingTeamOnly,
  });
  const prior = await readCacheEntry(cacheKey);
  const priorRows = visibleCustomerRowsFromCacheValue(prior?.value, enriched);

  const result = await fetchWithLocalCache(
    cacheKey,
    ttlMs,
    () => fetchVisibleCustomersNetwork(accessToken, {
      enriched,
      includeInactive,
      includeLatestNearVisit,
      includeVisitSchedule,
      reportingTeamOnly,
    }),
    {
      onUpdate: options.onUpdate,
      forceRefresh: Boolean(options.forceRefresh),
      revalidate: Boolean(options.revalidate),
    },
  );

  const freshRows = visibleCustomerRowsFromCacheValue(result?.data, enriched);
  // Never persist an empty book over a known non-empty device cache.
  if (freshRows.length === 0 && priorRows.length > 0) {
    await writeCacheEntry(cacheKey, prior.value, { ttlMs });
    return {
      data: prior.value,
      fromCache: true,
      stale: true,
      emptyRefreshIgnored: true,
    };
  }

  return result;
}

function historyPayloadFromResponse(payload) {
  return {
    transactions: Array.isArray(payload.transactions) ? payload.transactions : [],
    peerTransactions: Array.isArray(payload.peerTransactions) ? payload.peerTransactions : [],
    receipts: Array.isArray(payload.receipts) ? payload.receipts : [],
    fromDate: payload.fromDate || "",
    fullHistory: Boolean(payload.fullHistory),
    receiptsPending: Boolean(payload.receiptsPending),
  };
}

async function fetchCustomerHistoryNetwork(
  accessToken,
  customerCode,
  customerName = "",
  { fullHistory = false, waitReceipts = false } = {},
) {
  const params = new URLSearchParams({
    customerCode: String(customerCode || ""),
  });
  if (String(customerName || "").trim()) {
    params.set("customerName", String(customerName).trim());
  }
  if (fullHistory) {
    params.set("fullHistory", "1");
    params.set("scope", "settlement");
  }
  if (waitReceipts) params.set("waitReceipts", "1");

  const response = await fetch(
    `/api/customer-history?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load customer history.");
  }

  return historyPayloadFromResponse(payload);
}

function fillPendingReceipts({
  accessToken,
  customerCode,
  customerName,
  fullHistory,
  cacheKey,
  onUpdate,
}) {
  // The first history response can return sales before the receipt register.
  // Ask again with waitReceipts so Paid / Machine Open are not painted from sales alone.
  const delays = [0, 2500];
  void (async () => {
    for (const delay of delays) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const fresh = await fetchCustomerHistoryNetwork(
          accessToken,
          customerCode,
          customerName,
          { fullHistory, waitReceipts: true },
        );
        if (!fresh.transactions.length) continue;
        if (fresh.receiptsPending) continue;
        await writeCacheEntry(cacheKey, fresh, { ttlMs: CACHE_TTL.customerHistoryMs });
        onUpdate?.(fresh);
        return;
      } catch {
        // Keep the settlement section on "Loading receipts" until a later try.
      }
    }
  })();
}

export async function fetchCustomerHistoryCached(accessToken, scope, customerCode, options = {}) {
  const customerName = options.customerName || "";
  // Settlement / unpaid math needs every sales month (day 1 → now), not the 6-month BI window.
  const fullHistory = options.fullHistory !== false;
  const cacheKey = customerHistoryCacheKey(scope, customerCode, { fullHistory });
  const result = await fetchWithLocalCacheResilient(
    cacheKey,
    CACHE_TTL.customerHistoryMs,
    () => fetchCustomerHistoryNetwork(accessToken, customerCode, customerName, { fullHistory }),
    {
      onUpdate: options.onUpdate,
      // Empty history was often a failed code-only lookup; always revalidate those.
      forceRefresh: Boolean(options.forceRefresh),
      revalidate: Boolean(options.revalidate),
    },
  );

  if (result?.data?.receiptsPending && Array.isArray(result.data.transactions) && result.data.transactions.length > 0) {
    fillPendingReceipts({
      accessToken,
      customerCode,
      customerName,
      fullHistory,
      cacheKey,
      onUpdate: options.onUpdate,
    });
  }

  return result;
}

export async function fetchItemsMasterCached(options = {}) {
  return fetchWithLocalCache(
    itemsMasterCacheKey(),
    CACHE_TTL.itemsMasterMs,
    fetchItemsMasterNetwork,
    { onUpdate: options.onUpdate },
  );
}

export async function fetchOutstandingCached(accessToken, customerCode, customerName, options = {}) {
  return fetchWithLocalCache(
    outstandingCacheKey(customerCode, customerName),
    CACHE_TTL.outstandingMs,
    () => fetchOutstandingNetwork(accessToken, customerCode, customerName),
    {
      onUpdate: options.onUpdate,
      forceRefresh: Boolean(options.forceRefresh),
    },
  );
}

export async function readMyDaySnapshot(userId, dateKey) {
  const entry = await readCacheEntry(myDaySnapshotCacheKey(userId, dateKey));
  return entry?.value || null;
}

export async function writeMyDaySnapshot(userId, dateKey, snapshot) {
  return writeCacheEntry(
    myDaySnapshotCacheKey(userId, dateKey),
    snapshot,
    { ttlMs: CACHE_TTL.myDaySnapshotMs },
  );
}

export async function readMobileSnapshotMeta() {
  const entry = await readCacheEntry(MOBILE_SNAPSHOT_META_KEY);
  return entry?.value && typeof entry.value === "object" ? entry.value : null;
}

export async function writeMobileSnapshotMeta(meta) {
  if (!meta || typeof meta !== "object") return false;
  return writeCacheEntry(MOBILE_SNAPSHOT_META_KEY, meta, { ttlMs: CACHE_TTL.mobileSnapshotMs });
}

export async function hydrateFoundationFromCache(userId) {
  const scopeEntry = await readCacheEntry(scopeCacheKey(userId));
  if (!scopeEntry?.value) return null;

  const scope = scopeEntry.value;
  const [customersEntry, itemsEntry] = await Promise.all([
    readCacheEntry(customersCacheKey(scope, false)),
    readCacheEntry(itemsMasterCacheKey()),
  ]);

  return {
    scope,
    customers: customersEntry?.value || [],
    itemsMaster: itemsEntry?.value?.rows || [],
    itemMasterStatus: itemsEntry?.value?.status || "Not loaded",
  };
}

export async function invalidateVisibleCustomersCache(scope) {
  const { removeCacheEntry } = await import("./localDataStore.js");
  await Promise.all([
    removeCacheEntry(customersCacheKey(scope, false)),
    removeCacheEntry(customersCacheKey(scope, true)),
  ]);
}

function toCollectionScope(scope) {
  const customerCodes = Array.isArray(scope?.customerVisibleSalesmanCodes)
    ? scope.customerVisibleSalesmanCodes
    : null;
  return {
    hasAllAccess: Boolean(scope?.hasAllAccess),
    visibleSalesmanCodes: customerCodes
      || (Array.isArray(scope?.visibleSalesmanCodes) ? scope.visibleSalesmanCodes : []),
  };
}

export async function invalidateCollectionQueuesForUser(userId) {
  const { removeCacheEntry } = await import("./localDataStore.js");
  // Clear every collection-queue cache key across current and legacy versions.
  // Scope hashes can drift between the provisional sales-scope and the API
  // scope, and a single-key delete leaves stale legal/due rows that
  // "Remove From Legal" then reloads from disk.
  await removeCacheEntriesByPrefix("collectionQueues:v");
  if (!userId) return;
  await removeCacheEntry(collectionScopeCacheKey(userId));
}

export async function readCollectionQueuesForUser(userId) {
  const scopeEntry = await readCacheEntry(collectionScopeCacheKey(userId));
  let scope = scopeEntry?.value || null;
  if (!scope) {
    const salesScopeEntry = await readCacheEntry(scopeCacheKey(userId));
    if (salesScopeEntry?.value) {
      scope = toCollectionScope(salesScopeEntry.value);
    }
  }
  if (!scope) return null;
  const { entry } = await readCollectionQueuesEntryForScope(toCollectionScope(scope));
  return entry?.value || null;
}

function emitCollectionQueuesReady() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COLLECTION_QUEUES_READY_EVENT));
}

export async function waitForHydratedCollectionQueues(userId, maxMs = COLLECTION_QUEUE_HYDRATE_WAIT_MS) {
  const existing = await readCollectionQueuesForUser(userId);
  // An empty queue is not "ready" — a partial hydrate can write {} before the
  // live API has customers. Keep waiting for rows or the full snapshot finish.
  if (collectionQueuesHaveRows(existing)) return existing;
  if (typeof window === "undefined" || !userId) return existing || null;

  return new Promise((resolve) => {
    let settled = false;

    const finish = async (acceptEmpty = false) => {
      if (settled) return;
      const next = await readCollectionQueuesForUser(userId);
      if (!acceptEmpty && !collectionQueuesHaveRows(next)) return;
      settled = true;
      window.removeEventListener(COLLECTION_QUEUES_READY_EVENT, onQueuesReady);
      window.removeEventListener("madiba-mobile-snapshot-hydrated", onSnapshotHydrated);
      window.clearTimeout(timer);
      resolve(next);
    };

    const onQueuesReady = () => {
      void finish(false);
    };

    const onSnapshotHydrated = () => {
      void finish(true);
    };

    const timer = window.setTimeout(() => {
      void finish(true);
    }, Math.max(0, Number(maxMs) || COLLECTION_QUEUE_HYDRATE_WAIT_MS));

    window.addEventListener(COLLECTION_QUEUES_READY_EVENT, onQueuesReady);
    window.addEventListener("madiba-mobile-snapshot-hydrated", onSnapshotHydrated);
  });
}

async function fetchCollectionQueuesNetwork(accessToken) {
  const response = await fetch("/api/payment-collections", {
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load payment collection queue.");
  }
  return {
    dueCustomers: payload.dueCustomers || [],
    notDueCustomers: payload.notDueCustomers || [],
    legalCustomers: payload.legalCustomers || [],
    salesScope: payload.salesScope || null,
    schedulerScope: payload.schedulerScope || null,
  };
}

export async function writeCollectionQueuesForUser(userId, scope, queues) {
  if (!userId || !scope || !queues) return false;

  const collectionScope = {
    hasAllAccess: Boolean(scope?.hasAllAccess),
    visibleSalesmanCodes: Array.isArray(scope?.visibleSalesmanCodes) ? scope.visibleSalesmanCodes : [],
  };

  const cachePayload = {
    dueCustomers: queues.dueCustomers || [],
    notDueCustomers: queues.notDueCustomers || [],
    legalCustomers: queues.legalCustomers || [],
    salesScope: queues.salesScope || null,
    schedulerScope: queues.schedulerScope || null,
  };

  await Promise.all([
    writeCacheEntry(collectionScopeCacheKey(userId), collectionScope, { ttlMs: CACHE_TTL.scopeMs }),
    writeCacheEntry(collectionQueuesCacheKey(collectionScope), cachePayload, { ttlMs: CACHE_TTL.collectionQueuesMs }),
  ]);

  return true;
}

async function resolveCollectionScopeForUser(accessToken, userId, preferredScope = null) {
  if (preferredScope) {
    return toCollectionScope(preferredScope);
  }

  const cachedScope = await readCacheEntry(collectionScopeCacheKey(userId));
  if (cachedScope?.value) return toCollectionScope(cachedScope.value);

  const salesScopeCached = await readCacheEntry(scopeCacheKey(userId));
  if (salesScopeCached?.value) {
    return toCollectionScope(salesScopeCached.value);
  }

  if (!isBrowserOnline()) {
    throw new Error("Collection queue is not available offline yet. Open Collections once while online.");
  }

  const salesScope = await fetchSalesScopeNetwork(accessToken);
  return toCollectionScope(salesScope);
}

export async function fetchCollectionQueuesCached(accessToken, userId, options = {}) {
  if (!accessToken || !userId) {
    throw new Error("Please login again.");
  }

  const scope = await resolveCollectionScopeForUser(accessToken, userId, options.scope);
  const { key: cacheKey, entry: cached } = await readCollectionQueuesEntryForScope(scope);
  const emptyCached = !collectionQueuesHaveRows(cached?.value);
  // Empty queues must not stick for the full TTL — refetch while online.
  const forceRefresh = Boolean(options.forceRefresh)
    || (emptyCached && isBrowserOnline());

  if (!forceRefresh && !isBrowserOnline() && !emptyCached) {
    return {
      queues: cached.value,
      fromCache: true,
      stale: true,
      offline: true,
    };
  }

  const result = await fetchWithLocalCacheResilient(
    cacheKey,
    CACHE_TTL.collectionQueuesMs,
    async () => {
      const queues = await fetchCollectionQueuesNetwork(accessToken);
      const writeScope = queues.salesScope || scope;
      await writeCollectionQueuesForUser(userId, writeScope, queues);
      // Keep the lookup key in sync when the API scope hash differs from the
      // provisional sales-scope used to start this fetch.
      if (buildScopeHash(writeScope) !== buildScopeHash(scope)) {
        await writeCacheEntry(cacheKey, {
          dueCustomers: queues.dueCustomers || [],
          notDueCustomers: queues.notDueCustomers || [],
          legalCustomers: queues.legalCustomers || [],
          salesScope: queues.salesScope || null,
          schedulerScope: queues.schedulerScope || null,
        }, { ttlMs: CACHE_TTL.collectionQueuesMs });
      }
      return queues;
    },
    {
      onUpdate: options.onUpdate,
      forceRefresh,
      revalidate: Boolean(options.revalidate),
    },
  );

  return {
    queues: result.data,
    fromCache: result.fromCache,
    stale: result.stale,
    offline: Boolean(result.offline),
  };
}

export async function hydrateFromMobileSnapshot(snapshot, userId) {
  if (!snapshot || !userId) return false;

  markDataRefreshStep("download", "done");
  markDataRefreshStep("collections", "running");
  const collectionWrites = [];
  const collectionScope = snapshot.collectionScope || snapshot.salesScope;
  if (collectionScope) {
    collectionWrites.push(writeCacheEntry(collectionScopeCacheKey(userId), collectionScope, { ttlMs: CACHE_TTL.scopeMs }));
    if (snapshot.collectionQueues) {
      collectionWrites.push(writeCacheEntry(
        collectionQueuesCacheKey(collectionScope),
        snapshot.collectionQueues,
        { ttlMs: CACHE_TTL.collectionQueuesMs },
      ));
    }
  }
  await Promise.all(collectionWrites);
  markDataRefreshStep("collections", "done");
  emitCollectionQueuesReady();

  markDataRefreshStep("customers", "running");
  const customerWrites = [];

  if (snapshot.salesScope) {
    customerWrites.push(writeCacheEntry(scopeCacheKey(userId), snapshot.salesScope, { ttlMs: CACHE_TTL.scopeMs }));
  }

  const customerScope = snapshot.customerScope || snapshot.salesScope;
  if (customerScope) {
    if (Array.isArray(snapshot.customersBasic)) {
      customerWrites.push(writeCacheEntry(
        customersCacheKey(customerScope, false),
        snapshot.customersBasic,
        { ttlMs: CACHE_TTL.customersBasicMs },
      ));
    }
    if (snapshot.customersEnriched) {
      customerWrites.push(writeCacheEntry(
        customersCacheKey(customerScope, true),
        snapshot.customersEnriched,
        { ttlMs: CACHE_TTL.customersEnrichedMs },
      ));
    }
  }
  await Promise.all(customerWrites);
  markDataRefreshStep("customers", "done");

  markDataRefreshStep("items", "running");
  if (snapshot.itemsMaster) {
    await writeCacheEntry(itemsMasterCacheKey(), snapshot.itemsMaster, { ttlMs: CACHE_TTL.itemsMasterMs });
  }
  markDataRefreshStep("items", "done");

  markDataRefreshStep("orders", "running");
  if (Array.isArray(snapshot.pendingOrders) && snapshot.salesScope) {
    await writeCacheEntry(
      pendingOrdersCacheKey(userId, snapshot.salesScope),
      snapshot.pendingOrders,
      { ttlMs: CACHE_TTL.pendingOrdersMs },
    );
  }
  markDataRefreshStep("orders", "done");

  const savedAt = Date.now();
  const builtAt = snapshot.builtAt || new Date(savedAt).toISOString();
  await writeMobileSnapshotMeta({
    builtAt,
    savedAt,
    snapshotKey: snapshot.snapshotKey || "",
  });
  seedDataRefreshMeta({ lastBuiltAt: builtAt, lastSavedAt: savedAt });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("madiba-mobile-snapshot-hydrated"));
  }

  return true;
}

export async function fetchAndHydrateMobileSnapshot(options = {}) {
  if (snapshotHydrateInFlight) return snapshotHydrateInFlight;

  snapshotHydrateInFlight = (async () => {
    const manageJob = options.manageJob !== false;
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("Supabase is not configured.");

    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token || !session?.user?.id) {
      throw new Error("Please login again.");
    }

    if (manageJob) {
      startDataRefreshJob("device-data", snapshotRefreshSteps(false));
    }

    try {
      markDataRefreshStep("download", "running");
      const snapshot = await fetchMobileSnapshotNetwork(session.access_token);
      await hydrateFromMobileSnapshot(snapshot, session.user.id);
      if (manageJob) {
        finishDataRefreshJob({
          lastBuiltAt: snapshot.builtAt,
          lastSavedAt: Date.now(),
        });
      }
      return { snapshot, userId: session.user.id };
    } catch (error) {
      if (manageJob) {
        finishDataRefreshJob({ error: error.message || "Unable to refresh device data." });
      }
      throw error;
    }
  })().finally(() => {
    snapshotHydrateInFlight = null;
  });

  return snapshotHydrateInFlight;
}

export async function ensureMobileSnapshotFresh(options = {}) {
  if (typeof navigator !== "undefined" && !navigator.onLine && !options.forceRefresh) {
    const meta = await readMobileSnapshotMeta();
    if (meta) seedDataRefreshMeta({ lastBuiltAt: meta.builtAt, lastSavedAt: meta.savedAt });
    return { skipped: true, offline: true, meta };
  }

  const supabase = getSupabaseClient();
  if (!supabase) return { skipped: true };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id) return { skipped: true };

  const [foundation, meta] = await Promise.all([
    hydrateFoundationFromCache(session.user.id),
    readMobileSnapshotMeta(),
  ]);
  if (meta) {
    seedDataRefreshMeta({ lastBuiltAt: meta.builtAt, lastSavedAt: meta.savedAt });
  }

  const hasCustomers = Array.isArray(foundation?.customers) && foundation.customers.length > 0;
  const savedAt = Number(meta?.savedAt || 0);
  const ageMs = savedAt > 0 ? Date.now() - savedAt : Number.POSITIVE_INFINITY;
  const stale = !hasCustomers || ageMs > SNAPSHOT_STALE_AFTER_MS;
  if (!options.forceRefresh && !stale) {
    return { skipped: true, meta };
  }

  return fetchAndHydrateMobileSnapshot(options);
}

async function fetchPendingOrdersNetwork(scope) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const orFilter = buildPendingOrdersOrFilter(scope);
  // Empty string means scoped user with no team identities — return nothing.
  if (orFilter === "") return [];

  const rows = await collectPagedRows(async (from, to) => {
    let query = supabase
      .from("sales_orders")
      .select(PENDING_ORDERS_SELECT)
      .in("status", PENDING_ORDER_STATUSES)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (orFilter) {
      query = query.or(orFilter);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  });

  return filterPendingOrdersForScope(rows, scope);
}

export async function invalidatePendingOrdersCache(userId, scope) {
  const { removeCacheEntry } = await import("./localDataStore.js");
  await removeCacheEntry(pendingOrdersCacheKey(userId, scope));
}

export async function upsertLocalPendingOrder(userId, scope, order) {
  if (!userId || !scope || !order?.id) return false;
  const current = await readPendingOrdersCache(userId, scope);
  const rows = Array.isArray(current) ? current : [];
  const next = [
    order,
    ...rows.filter((row) => String(row?.id) !== String(order.id)),
  ];
  return writeCacheEntry(
    pendingOrdersCacheKey(userId, scope),
    next,
    { ttlMs: CACHE_TTL.pendingOrdersMs },
  );
}

export async function removeLocalPendingOrder(userId, scope, orderId) {
  if (!userId || !scope || !orderId) return false;
  const current = await readPendingOrdersCache(userId, scope);
  if (!Array.isArray(current) || current.length === 0) return false;
  const next = current.filter((row) => String(row?.id) !== String(orderId));
  if (next.length === current.length) return false;
  return writeCacheEntry(
    pendingOrdersCacheKey(userId, scope),
    next,
    { ttlMs: CACHE_TTL.pendingOrdersMs },
  );
}

export async function fetchPendingOrdersCached(userId, scope, options = {}) {
  if (!userId) throw new Error("Please login again.");

  return fetchWithLocalCacheResilient(
    pendingOrdersCacheKey(userId, scope),
    CACHE_TTL.pendingOrdersMs,
    () => fetchPendingOrdersNetwork(scope),
    {
      onUpdate: options.onUpdate,
      revalidate: Boolean(options.revalidate),
      forceRefresh: Boolean(options.forceRefresh),
    },
  );
}

export async function readPendingOrdersCache(userId, scope) {
  const entry = await readCacheEntry(pendingOrdersCacheKey(userId, scope));
  return Array.isArray(entry?.value) ? entry.value : null;
}

export async function waitForPendingOrdersHydration(userId, scope, maxMs = 2500) {
  const cached = await readPendingOrdersCache(userId, scope);
  if (cached && cached.length > 0) return true;

  if (typeof window === "undefined") return false;

  return new Promise((resolve) => {
    let settled = false;

    const finish = async () => {
      if (settled) return;
      settled = true;
      window.removeEventListener("madiba-mobile-snapshot-hydrated", onHydrated);
      clearTimeout(timer);
      const next = await readPendingOrdersCache(userId, scope);
      resolve(Boolean(next && next.length > 0));
    };

    const onHydrated = () => {
      finish();
    };

    const timer = window.setTimeout(() => {
      finish();
    }, maxMs);

    window.addEventListener("madiba-mobile-snapshot-hydrated", onHydrated);
  });
}

export async function readPendingOrdersInvoiceMeta(userId) {
  const entry = await readCacheEntry(pendingOrdersInvoiceMetaCacheKey(userId));
  return entry?.value && typeof entry.value === "object" ? entry.value : {};
}

export async function writePendingOrdersInvoiceMeta(userId, items) {
  if (!userId || !items || typeof items !== "object") return false;
  return writeCacheEntry(
    pendingOrdersInvoiceMetaCacheKey(userId),
    items,
    { ttlMs: CACHE_TTL.pendingOrdersMs },
  );
}
