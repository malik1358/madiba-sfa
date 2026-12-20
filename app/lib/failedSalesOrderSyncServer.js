import {
  clearFailedSalesOrderSync,
  findExistingSalesOrderForPayload,
  loadFailedSalesOrderSyncs,
  storeFailedSalesOrderSync,
} from "./failedSalesOrderSync.js";
import { loadOfflineOrderQueueHeartbeats } from "./unsyncedSalesOrdersServer.js";

function appOrigin(origin = "") {
  const explicit = String(origin || process.env.APP_ORIGIN || "").trim().replace(/\/$/, "");
  if (explicit) return explicit;
  return "https://madiba-sfa.vercel.app";
}

async function postSalesOrderRecovery({
  origin,
  cronSecret,
  userId,
  payload,
  fetchImpl = fetch,
} = {}) {
  const response = await fetchImpl(`${appOrigin(origin)}/api/sales-orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-cron-secret": String(cronSecret || "").trim(),
    },
    body: JSON.stringify({
      ...payload,
      recoverUserId: userId,
    }),
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  return {
    ok: response.ok && body?.success !== false,
    status: response.status,
    body,
    error: body?.error || (!response.ok ? `HTTP ${response.status}` : ""),
  };
}

export async function recoverStoredSalesOrderPayload(admin, {
  userId,
  payload,
  origin,
  cronSecret,
  fetchImpl = fetch,
} = {}) {
  const existing = await findExistingSalesOrderForPayload(admin, { userId, payload });
  if (existing?.id) {
    await clearFailedSalesOrderSync(admin, {
      userId,
      requestId: payload?.requestId,
      orderNumber: payload?.orderNumber || existing.order_number,
    });
    return {
      recovered: true,
      alreadyPresent: true,
      orderId: existing.id,
      orderNumber: existing.order_number,
      status: existing.status,
    };
  }

  const posted = await postSalesOrderRecovery({
    origin,
    cronSecret,
    userId,
    payload,
    fetchImpl,
  });
  if (!posted.ok) {
    await storeFailedSalesOrderSync(admin, {
      userId,
      body: payload,
      lastError: posted.error || "Recovery save failed.",
      source: "recovery",
    });
    return {
      recovered: false,
      error: posted.error || "Recovery save failed.",
    };
  }

  await clearFailedSalesOrderSync(admin, {
    userId,
    requestId: payload?.requestId,
    orderNumber: posted.body?.orderNumber || payload?.orderNumber,
  });
  return {
    recovered: true,
    alreadyPresent: false,
    orderId: posted.body?.orderId || null,
    orderNumber: posted.body?.orderNumber || payload?.orderNumber || "",
    status: posted.body?.status || "",
  };
}

export async function ingestHeartbeatSalesOrderPayloads(admin, heartbeat, {
  origin,
  cronSecret,
  fetchImpl = fetch,
} = {}) {
  const userId = String(heartbeat?.userId || "").trim();
  const pending = Array.isArray(heartbeat?.pending) ? heartbeat.pending : [];
  const syncedQueueIds = [];
  const recovered = [];

  for (const item of pending) {
    const payload = item?.payload;
    if (!userId || !payload) continue;
    const result = await recoverStoredSalesOrderPayload(admin, {
      userId,
      payload,
      origin,
      cronSecret,
      fetchImpl,
    });
    if (result.recovered) {
      if (item.queueId) syncedQueueIds.push(item.queueId);
      recovered.push({
        queueId: item.queueId || "",
        orderNumber: result.orderNumber || item.orderNumber || "",
        alreadyPresent: Boolean(result.alreadyPresent),
      });
    }
  }

  return { syncedQueueIds, recovered };
}

export async function runRecoverUnsyncedSalesOrdersCycle(admin, {
  origin,
  cronSecret = process.env.CRON_SECRET,
  fetchImpl = fetch,
} = {}) {
  const stored = await loadFailedSalesOrderSyncs(admin);
  const recovered = [];
  const failed = [];

  for (const row of stored) {
    const result = await recoverStoredSalesOrderPayload(admin, {
      userId: row.userId,
      payload: row.payload,
      origin,
      cronSecret,
      fetchImpl,
    });
    if (result.recovered) recovered.push({ source: "stored", ...result, requestId: row.payload.requestId });
    else failed.push({ source: "stored", error: result.error, orderNumber: row.payload.orderNumber });
  }

  const heartbeats = await loadOfflineOrderQueueHeartbeats(admin);
  for (const heartbeat of heartbeats) {
    const ingested = await ingestHeartbeatSalesOrderPayloads(admin, heartbeat, {
      origin,
      cronSecret,
      fetchImpl,
    });
    ingested.recovered.forEach((row) => recovered.push({ source: "heartbeat", userId: heartbeat.userId, ...row }));
  }

  return {
    storedCount: stored.length,
    recoveredCount: recovered.length,
    failedCount: failed.length,
    recovered,
    failed,
  };
}
