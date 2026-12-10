import { listOfflineQueue } from "./offlineSyncQueue.js";
import { readCacheEntry, writeCacheEntry } from "./localDataStore.js";
import {
  formatSalesmanOrderNumber,
  isSalesmanOrderNumberForCode,
  maxSequenceFromOrderNumbers,
  nextSalesmanOrderSequence,
  normalizeSalesmanLetters,
  parseSalesmanOrderNumber,
  resolveSalesmanOrderPrefix,
} from "./salesmanOrderNumber.js";
import { isPlaceholderSalesOrderNumber } from "./salesOrderNumber.js";
import { isSalesOrderQueueItem } from "./queuedSalesOrders.js";

const SEQ_CACHE_PREFIX = "salesOrderSeq:v2:";
const PREFIX_CACHE_PREFIX = "salesOrderPrefix:v2:";
const PEERS_CACHE_KEY = "salesOrderPeers:v1";
const CACHE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const memoryMaxSequenceByPrefix = new Map();

function seqCacheKey(prefix) {
  const key = String(prefix || "").trim().toUpperCase();
  return key ? `${SEQ_CACHE_PREFIX}${key}` : "";
}

function prefixCacheKey(salesmanCode) {
  const letters = normalizeSalesmanLetters(salesmanCode);
  return letters ? `${PREFIX_CACHE_PREFIX}${letters}` : "";
}

export async function rememberSalesmanOrderPeers(peerCodes = []) {
  const peers = [...new Set(
    (Array.isArray(peerCodes) ? peerCodes : [])
      .map((code) => String(code || "").trim())
      .filter(Boolean),
  )];
  if (peers.length === 0) return [];
  await writeCacheEntry(PEERS_CACHE_KEY, peers, { ttlMs: CACHE_TTL_MS });
  return peers;
}

export async function readSalesmanOrderPeers(fallbackPeers = []) {
  try {
    const entry = await readCacheEntry(PEERS_CACHE_KEY);
    const cached = Array.isArray(entry?.value) ? entry.value : [];
    if (cached.length > 0) return cached;
  } catch {
    // Fall through to fallback.
  }
  return Array.isArray(fallbackPeers) ? fallbackPeers : [];
}

async function readStoredPrefix(salesmanCode) {
  const key = prefixCacheKey(salesmanCode);
  if (!key) return "";
  const entry = await readCacheEntry(key);
  return String(entry?.value || "").trim().toUpperCase();
}

async function writeStoredPrefix(salesmanCode, prefix) {
  const key = prefixCacheKey(salesmanCode);
  const value = String(prefix || "").trim().toUpperCase();
  if (!key || !value) return "";
  await writeCacheEntry(key, value, { ttlMs: CACHE_TTL_MS });
  return value;
}

async function readLocalMaxSequence(prefix) {
  const normalizedPrefix = String(prefix || "").trim().toUpperCase();
  const key = seqCacheKey(normalizedPrefix);
  if (!key) return 0;
  const memoryMax = memoryMaxSequenceByPrefix.get(normalizedPrefix) || 0;
  const entry = await readCacheEntry(key);
  const value = Number(entry?.value || 0);
  const cachedMax = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  return Math.max(cachedMax, memoryMax);
}

export async function rememberSalesmanOrderSequence(salesmanCode, sequenceOrOrderNumber, {
  peerCodes = [],
} = {}) {
  // Only real salesman series numbers update the local max (MOI417 → 417).
  // Bare numeric ids like "414" / "641" used to pollute the cache and jump the
  // series from MOI01 to MOI414 overnight.
  const parsed = parseSalesmanOrderNumber(sequenceOrOrderNumber);
  if (!parsed || !isSalesmanOrderNumberForCode(parsed.orderNumber, salesmanCode)) {
    const prefix = (await readStoredPrefix(salesmanCode))
      || resolveSalesmanOrderPrefix(salesmanCode, peerCodes);
    return readLocalMaxSequence(prefix);
  }

  const prefix = parsed.prefix;
  const sequence = parsed.sequence;
  await writeStoredPrefix(salesmanCode, prefix);

  const current = await readLocalMaxSequence(prefix);
  const nextMax = Math.max(current, Math.floor(sequence));
  memoryMaxSequenceByPrefix.set(prefix, nextMax);
  await writeCacheEntry(seqCacheKey(prefix), nextMax, { ttlMs: CACHE_TTL_MS });
  return nextMax;
}

async function maxSequenceFromPendingQueue(salesmanCode, peerCodes, prefix) {
  try {
    const [pending, failed] = await Promise.all([
      listOfflineQueue("pending"),
      listOfflineQueue("failed"),
    ]);
    const numbers = [...pending, ...failed]
      .filter(isSalesOrderQueueItem)
      .map((item) => item?.jsonBody?.orderNumber || item?.metadata?.orderNumber || "")
      .filter(Boolean);
    if (prefix) {
      let max = 0;
      numbers.forEach((value) => {
        const parsed = parseSalesmanOrderNumber(value);
        if (!parsed || parsed.prefix !== prefix) return;
        if (parsed.sequence > max) max = parsed.sequence;
      });
      return max;
    }
    return maxSequenceFromOrderNumbers(numbers, salesmanCode, peerCodes);
  } catch {
    return 0;
  }
}

/**
 * Allot the next permanent salesman order number on this device (e.g. P01).
 * The same value is sent to the server on sync and must not be rewritten.
 *
 * Also preserves any already-stored number on an existing order — including
 * legacy numeric ids like "503". Re-saving must not invent a new series number
 * (e.g. ABA02) that the server will refuse to adopt while the PDF shows it.
 */
export async function allocateLocalSalesOrderNumber(salesmanCode, {
  existingOrderNumber = "",
  peerCodes = [],
  accessToken = "",
} = {}) {
  const existing = String(existingOrderNumber || "").trim();
  if (existing && !isPlaceholderSalesOrderNumber(existing)) {
    if (isSalesmanOrderNumberForCode(existing, salesmanCode)) {
      await rememberSalesmanOrderSequence(salesmanCode, existing, { peerCodes });
    }
    return existing;
  }

  const letters = normalizeSalesmanLetters(salesmanCode);
  if (!letters) {
    throw new Error("Salesman code is required to allot an order number offline.");
  }

  const peers = await readSalesmanOrderPeers(peerCodes);
  if (Array.isArray(peerCodes) && peerCodes.length > 0) {
    void rememberSalesmanOrderPeers([...peers, ...peerCodes, salesmanCode]);
  }

  let serverParsed = null;
  if (accessToken && typeof fetch === "function") {
    try {
      const response = await fetch(
        `/api/sales-orders?nextNumber=1&salesmanCode=${encodeURIComponent(salesmanCode)}`,
        { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" },
      );
      const payload = await response.json().catch(() => ({}));
      if (response.ok && payload.success && payload.orderNumber) {
        const parsed = parseSalesmanOrderNumber(payload.orderNumber);
        if (parsed && isSalesmanOrderNumberForCode(parsed.orderNumber, salesmanCode)) {
          serverParsed = parsed;
        }
      }
    } catch {
      // Offline or unavailable server: continue with the device sequence.
    }
  }

  let prefix = serverParsed?.prefix || await readStoredPrefix(salesmanCode);
  if (!prefix) {
    prefix = resolveSalesmanOrderPrefix(salesmanCode, peers.length ? peers : peerCodes);
  }
  await writeStoredPrefix(salesmanCode, prefix);

  const [localMax, queuedMax] = await Promise.all([
    readLocalMaxSequence(prefix),
    maxSequenceFromPendingQueue(salesmanCode, peers, prefix),
  ]);
  const localNext = nextSalesmanOrderSequence(Math.max(localMax, queuedMax));
  const sequence = serverParsed ? Math.max(serverParsed.sequence, localNext) : localNext;
  const orderNumber = formatSalesmanOrderNumber(salesmanCode, sequence, { prefix });
  await rememberSalesmanOrderSequence(salesmanCode, orderNumber, { peerCodes: peers });
  return orderNumber;
}
