import { resolveUploadContentType } from "./collectionUploadFile.js";

const SYNC_DB_NAME = "madiba-sfa-sync";
const SYNC_DB_VERSION = 1;
const QUEUE_STORE = "sync_queue";
const BLOB_STORE = "sync_blobs";
const FILE_READ_TIMEOUT_MS = 20000;

let syncDbPromise = null;

function hasIndexedDb() {
  return typeof indexedDB !== "undefined";
}

function openSyncDb() {
  if (!hasIndexedDb()) {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }

  if (!syncDbPromise) {
    syncDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(SYNC_DB_NAME, SYNC_DB_VERSION);
      request.onerror = () => reject(request.error || new Error("Unable to open sync IndexedDB"));
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
          const store = db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
          store.createIndex("createdAt", "createdAt", { unique: false });
          store.createIndex("status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.createObjectStore(BLOB_STORE, { keyPath: "id" });
        }
      };
    });
  }

  return syncDbPromise;
}

function runTransaction(storeName, mode, handler) {
  return openSyncDb().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    handler(store, resolve, reject);
    transaction.onerror = () => reject(transaction.error);
  }));
}

function createQueueId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `sync-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isOfflineLikeError(error) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("failed to fetch")
    || message.includes("network")
    || message.includes("load failed")
    || message.includes("networkerror")
    || message.includes("timed out")
    || message.includes("timeout")
    || message.includes("abort");
}

async function storeBlobParts(files = []) {
  const storedFiles = [];

  for (const file of files) {
    const blobId = createQueueId();
    await runTransaction(BLOB_STORE, "readwrite", (store, resolve, reject) => {
      const request = store.put({
        id: blobId,
        buffer: file.buffer,
        mimeType: file.mimeType,
        fileName: file.fileName,
      });
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });

    storedFiles.push({
      name: file.name,
      blobId,
      fileName: file.fileName,
      mimeType: file.mimeType,
    });
  }

  return storedFiles;
}

async function readBlobPart(blobId) {
  return runTransaction(BLOB_STORE, "readonly", (store, resolve, reject) => {
    const request = store.get(blobId);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function deleteBlobParts(blobIds = []) {
  for (const blobId of blobIds) {
    await runTransaction(BLOB_STORE, "readwrite", (store, resolve, reject) => {
      const request = store.delete(blobId);
      request.onsuccess = () => resolve(true);
      request.onerror = () => reject(request.error);
    });
  }
}

export async function enqueueOfflineRequest(entry) {
  const id = entry.id || createQueueId();
  const storedFiles = await storeBlobParts(entry.files || []);
  const queueItem = {
    id,
    url: entry.url,
    method: entry.method || "POST",
    headers: entry.headers || {},
    bodyType: entry.bodyType || "form",
    fields: entry.fields || {},
    jsonBody: entry.jsonBody || null,
    files: storedFiles,
    metadata: entry.metadata || {},
    status: "pending",
    attempts: 0,
    lastError: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await runTransaction(QUEUE_STORE, "readwrite", (store, resolve, reject) => {
    const request = store.put(queueItem);
    request.onsuccess = () => resolve(queueItem);
    request.onerror = () => reject(request.error);
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("madiba-offline-queue-changed"));
  }

  return queueItem;
}

export async function listOfflineQueue(status = "pending") {
  return runTransaction(QUEUE_STORE, "readonly", (store, resolve, reject) => {
    const request = store.index("status").getAll(status);
    request.onsuccess = () => {
      const rows = Array.isArray(request.result) ? request.result : [];
      resolve(rows.sort((left, right) => left.createdAt - right.createdAt));
    };
    request.onerror = () => reject(request.error);
  });
}

export async function countPendingOfflineQueue() {
  const rows = await listOfflineQueue("pending");
  return rows.length;
}

export function isCollectionVisitQueueItem(item) {
  const type = String(item?.metadata?.type || "").trim().toLowerCase();
  if (type === "collection_visit") return true;
  return String(item?.url || "").includes("/api/payment-collections");
}

export function isSalesOrderQueueItem(item) {
  const type = String(item?.metadata?.type || "").trim().toLowerCase();
  if (type === "sales_order") return true;
  return String(item?.url || "").includes("/api/sales-orders");
}

/** CR/VAT photos from New Customer. The phone may hold the only copy. */
export function isProspectDocumentQueueItem(item) {
  return String(item?.url || "").includes("/api/prospect-documents");
}

/** Collection visits, sales orders and customer documents stay pending until the phone uploads them. */
export function shouldKeepRetryingQueueItem(item) {
  return isCollectionVisitQueueItem(item) || isSalesOrderQueueItem(item) || isProspectDocumentQueueItem(item);
}

/** Pending + failed — used so abandoned collection syncs stay visible. */
export async function countUnresolvedOfflineQueue() {
  const [pending, failed] = await Promise.all([
    listOfflineQueue("pending"),
    listOfflineQueue("failed"),
  ]);
  return pending.length + failed.length;
}

export async function listUnresolvedOfflineQueue() {
  const [pending, failed] = await Promise.all([
    listOfflineQueue("pending"),
    listOfflineQueue("failed"),
  ]);
  return [...pending, ...failed];
}

/**
 * Move failed queue rows back to pending so money-critical collection visits
 * keep retrying after a deploy or reconnect. Optional predicate filters rows.
 */
export async function requeueFailedOfflineItems(predicate = null) {
  const failed = await listOfflineQueue("failed");
  let count = 0;
  for (const item of failed) {
    if (typeof predicate === "function" && !predicate(item)) continue;
    await markQueueItem(item, {
      status: "pending",
      lastError: String(item.lastError || "").trim(),
    });
    count += 1;
  }
  if (count > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("madiba-offline-queue-changed"));
  }
  return count;
}

export async function getOfflineQueueItem(queueId) {
  const id = String(queueId || "").trim();
  if (!id) return null;
  return runTransaction(QUEUE_STORE, "readonly", (store, resolve, reject) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

export async function removeOfflineQueueItemById(queueId) {
  const item = await getOfflineQueueItem(queueId);
  if (!item) return false;
  await removeQueueItem(item);
  return true;
}

async function markQueueItem(item, patch) {
  const next = {
    ...item,
    ...patch,
    updatedAt: Date.now(),
  };

  await runTransaction(QUEUE_STORE, "readwrite", (store, resolve, reject) => {
    const request = store.put(next);
    request.onsuccess = () => resolve(next);
    request.onerror = () => reject(request.error);
  });

  return next;
}

async function removeQueueItem(item) {
  await deleteBlobParts((item.files || []).map((file) => file.blobId));
  await runTransaction(QUEUE_STORE, "readwrite", (store, resolve, reject) => {
    const request = store.delete(item.id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => reject(request.error);
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("madiba-offline-queue-changed"));
  }
}

async function rebuildFormData(item) {
  const formData = new FormData();
  Object.entries(item.fields || {}).forEach(([key, value]) => {
    formData.append(key, String(value ?? ""));
  });

  const missingFileNames = [];
  for (const file of item.files || []) {
    const stored = await readBlobPart(file.blobId);
    if (!stored?.buffer) {
      missingFileNames.push(String(file.name || file.fileName || "attachment"));
      continue;
    }
    const fileName = stored.fileName || file.fileName || `${file.name}.bin`;
    const mimeType = resolveUploadContentType(
      {
        name: fileName,
        type: stored.mimeType || file.mimeType,
      },
      stored.buffer,
    );
    const blob = new Blob([stored.buffer], { type: mimeType });
    formData.append(file.name, blob, fileName);
  }

  // Prefer saving the money/visit fields over abandoning the whole sync when
  // IndexedDB lost a receipt blob (Funds Received still posts without the file).
  if (missingFileNames.length > 0 && isCollectionVisitQueueItem(item)) {
    formData.append("offlineAttachmentMissing", missingFileNames.join(","));
  }

  return formData;
}

import { SYNC_UPLOAD_TIMEOUT_MS } from "./offlineSyncQueueConstants.js";

async function fetchWithSyncTimeout(url, options = {}, timeoutMs = SYNC_UPLOAD_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sync fresh items (FIFO) ahead of previously failing retries so an older
 * stuck item (e.g. validation error) cannot delay newer visits/orders when the
 * browser/app only stays open for a few seconds. Retries run fewest-attempts-first.
 */
export function orderOfflineQueueForSync(items = []) {
  return [...items].sort((left, right) => {
    const leftAttempts = Number(left?.attempts || 0);
    const rightAttempts = Number(right?.attempts || 0);
    const leftStuck = leftAttempts > 0 || Boolean(String(left?.lastError || "").trim());
    const rightStuck = rightAttempts > 0 || Boolean(String(right?.lastError || "").trim());
    if (leftStuck !== rightStuck) return leftStuck ? 1 : -1;
    if (leftStuck && leftAttempts !== rightAttempts) return leftAttempts - rightAttempts;
    return Number(left?.createdAt || 0) - Number(right?.createdAt || 0);
  });
}

let activeQueueRun = null;
let waitingQueueRun = null;

/**
 * One run at a time. Every save starts a run, and overlapping runs would post the
 * same queued item twice and send a photo before the customer it belongs to.
 */
export function processOfflineQueue(getAccessToken, options = {}) {
  // A run that has not started yet will read the newest queue, so it covers this call too.
  if (waitingQueueRun && !options.onSynced) return waitingQueueRun;

  const run = (activeQueueRun || Promise.resolve())
    .catch(() => undefined)
    .then(() => {
      if (waitingQueueRun === run) waitingQueueRun = null;
      return runOfflineQueue(getAccessToken, options);
    });
  if (activeQueueRun) waitingQueueRun = run;
  activeQueueRun = run;
  const settle = () => {
    if (activeQueueRun === run) activeQueueRun = null;
  };
  run.then(settle, settle);
  return run;
}

async function runOfflineQueue(getAccessToken, options = {}) {
  await requeueFailedOfflineItems(shouldKeepRetryingQueueItem);

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { processed: 0, failed: 0, pending: await countPendingOfflineQueue() };
  }

  const accessToken = await getAccessToken?.();
  if (!accessToken) {
    return { processed: 0, failed: 0, pending: await countPendingOfflineQueue(), skipped: true };
  }

  const pending = orderOfflineQueueForSync(await listOfflineQueue("pending"));
  let processed = 0;
  let failed = 0;

  for (const item of pending) {
    try {
      const headers = {
        ...(item.headers || {}),
        Authorization: `Bearer ${accessToken}`,
      };

      let response;
      if (item.bodyType === "json") {
        response = await fetchWithSyncTimeout(item.url, {
          method: item.method || "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(item.jsonBody || {}),
        });
      } else {
        const body = await rebuildFormData(item);
        response = await fetchWithSyncTimeout(item.url, {
          method: item.method || "POST",
          headers,
          body,
        });
      }

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success === false) {
        const err = new Error(payload.error || `Sync failed (${response.status})`);
        err.code = String(payload.code || "");
        throw err;
      }

      await removeQueueItem(item);
      options.onSynced?.(item, payload);
      if (typeof window !== "undefined") {
        const urlStr = String(item.url || "");
        if (urlStr.includes("/api/payment-collections") || urlStr.includes("/api/visit-reports")) {
          window.dispatchEvent(new CustomEvent("madiba-stale-order-block-refresh"));
        }
      }
      if (typeof window !== "undefined" && (item.metadata?.type === "sales_order" || String(item.url || "").includes("/api/sales-orders"))) {
        try {
          const body = item.jsonBody && typeof item.jsonBody === "object" ? item.jsonBody : {};
          const action = String(body.action || item.metadata?.action || "").trim().toLowerCase();
          if (action === "submit" || action === "save_draft" || action === "save_quotation") {
            const { recordConfirmedOrderQuantityUsage } = await import("./orderQuantityControlsClient.js");
            recordConfirmedOrderQuantityUsage({
              customerCode: body.customerCode || item.metadata?.customerCode || "",
              lines: Array.isArray(body.lines) ? body.lines : [],
              orderId: payload.orderId || body.orderId || item.metadata?.orderId || null,
            });
          } else if (action === "delete_draft") {
            const { releaseConfirmedOrderQuantityUsage } = await import("./orderQuantityControlsClient.js");
            releaseConfirmedOrderQuantityUsage({
              customerCode: body.customerCode || item.metadata?.customerCode || "",
              orderId: payload.orderId || body.orderId || item.metadata?.orderId || null,
            });
          }
        } catch {
          // Ignore local usage ledger failures after a successful sync.
        }
        window.dispatchEvent(new CustomEvent("madiba-offline-queue-changed"));
        window.dispatchEvent(new CustomEvent("madiba-pending-orders-changed"));
      }
      processed += 1;
    } catch (error) {
      failed += 1;
      const attempts = Number(item.attempts || 0) + 1;
      // Never abandon collection visits or sales orders. The PDF/WhatsApp can
      // already show the save while the upload is still only on the phone.
      // Marking "failed" stopped retries, and salesmen have no other copy.
      const nonRetryableBusinessBlock = String(error?.code || "") === "STALE_CUSTOMERS_SUBMIT_BLOCKED";
      const keepRetrying = !nonRetryableBusinessBlock && shouldKeepRetryingQueueItem(item);
      await markQueueItem(item, {
        attempts,
        lastError: String(error?.message || error || "Sync failed"),
        status: !nonRetryableBusinessBlock && (keepRetrying || attempts < 5) ? "pending" : "failed",
      });
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("madiba-offline-queue-changed"));
  }

  return {
    processed,
    failed,
    pending: await countPendingOfflineQueue(),
  };
}

async function readBlobBufferWithTimeout(blob, timeoutMs = FILE_READ_TIMEOUT_MS) {
  return Promise.race([
    blob.arrayBuffer(),
    new Promise((_, reject) => {
      setTimeout(() => {
        reject(new Error("Reading the attached file timed out. Try a smaller PDF/photo or retake the receipt."));
      }, timeoutMs);
    }),
  ]);
}

export async function formDataToOfflinePayload(formData) {
  const fields = {};
  const files = [];

  for (const [key, value] of formData.entries()) {
    if (value instanceof Blob && "name" in value && value.name) {
      const buffer = await readBlobBufferWithTimeout(value);
      const fileName = String(value.name || `${key}.bin`);
      const mimeType = resolveUploadContentType(
        { name: fileName, type: value.type },
        buffer,
      );
      files.push({
        name: key,
        fileName,
        mimeType,
        buffer,
      });
    } else {
      fields[key] = String(value ?? "");
    }
  }

  return { fields, files };
}
