import { getKsaDateString } from "./workdayActivity.js";
import { readCacheEntry, writeCacheEntry } from "./localDataStore.js";

function visitCountCacheKey(userId, dateKey = getKsaDateString()) {
  return `collectionVisitCount:v1:${String(userId || "").trim()}:${dateKey}`;
}

export async function readLocalCollectionVisitCount(userId, dateKey = getKsaDateString()) {
  if (!userId) return 0;
  const entry = await readCacheEntry(visitCountCacheKey(userId, dateKey));
  return Number(entry?.value || 0);
}

export async function incrementLocalCollectionVisitCount(userId, dateKey = getKsaDateString()) {
  const next = (await readLocalCollectionVisitCount(userId, dateKey)) + 1;
  await writeCacheEntry(visitCountCacheKey(userId, dateKey), next, {
    ttlMs: 48 * 60 * 60 * 1000,
  });
  return next;
}

export async function resolveCollectionVisitNumberForDay(userId, options = {}) {
  const cachedCount = Number(options.cachedServerCount || 0);
  const localCount = await readLocalCollectionVisitCount(userId);
  const pendingQueued = Number(options.pendingQueuedCount || 0);
  return Math.max(cachedCount, localCount, pendingQueued) + 1;
}

export function buildOptimisticLatestCollection(row, {
  visitOutcome,
  paymentStatus,
  amountReceived,
  nextVisitAt,
  remarkArabic,
  remarkEnglish,
  summaryText,
  savedAt,
}) {
  return {
    ...(row?.latest_collection || {}),
    // A queued visit has no server id or stored attachments yet; never show the previous visit's files.
    id: null,
    receipt_attachment_id: null,
    payment_attachment_id: null,
    has_receipt_copy: false,
    has_payment_copy: false,
    saved_at: savedAt || new Date().toISOString(),
    visit_outcome: visitOutcome,
    payment_status: paymentStatus,
    amount_received: Number(amountReceived || 0),
    next_visit_at: nextVisitAt || null,
    remark_arabic: remarkArabic || "",
    remark_english: remarkEnglish || "",
    summary_text: summaryText || "",
    pending_sync: true,
    // Funds Received is not in Tally until the receipt register catches up.
    tally_posting_status: (
      Number(amountReceived || 0) > 0
      && (String(visitOutcome || "").trim() === "FUNDS_RECEIVED" || !String(visitOutcome || "").trim())
    ) ? "pending" : null,
  };
}

export function mergeOptimisticCollectionRow(row, latestCollection) {
  if (!row || !latestCollection) return row;
  return {
    ...row,
    latest_collection: latestCollection,
    collection_history: [
      latestCollection,
      ...(Array.isArray(row.collection_history) ? row.collection_history : []),
    ].slice(0, 10),
  };
}

export function patchCollectionQueuesWithOptimisticVisit(queues, customerCode, latestCollection) {
  const code = String(customerCode || "").trim().toUpperCase();
  if (!code || !latestCollection) return queues;

  const patchRows = (rows) => (Array.isArray(rows) ? rows : []).map((row) => {
    if (String(row.customer_code || "").trim().toUpperCase() !== code) return row;
    return mergeOptimisticCollectionRow(row, latestCollection);
  });

  return {
    dueCustomers: patchRows(queues.dueCustomers),
    notDueCustomers: patchRows(queues.notDueCustomers),
    legalCustomers: patchRows(queues.legalCustomers),
  };
}
