import { isSalesOrderQueueItem, listOfflineQueue, removeOfflineQueueItemById } from "./offlineSyncQueue.js";

/**
 * Tell the server which sales orders are still only on this phone.
 * Best-effort: never block order entry or sync on heartbeat failure.
 */
export async function reportOfflineOrderQueueHeartbeat({
  accessToken = "",
  salesmanCode = "",
  salesmanName = "",
  deviceLabel = "",
  fetchImpl = typeof fetch === "function" ? fetch : null,
} = {}) {
  const token = String(accessToken || "").trim();
  if (!token || !fetchImpl) return { skipped: true, reason: "no_token" };

  let queueItems = [];
  try {
    const [pending, failed] = await Promise.all([
      listOfflineQueue("pending"),
      listOfflineQueue("failed"),
    ]);
    queueItems = [...pending, ...failed].filter(isSalesOrderQueueItem);
  } catch {
    return { skipped: true, reason: "queue_unavailable" };
  }

  const payload = {
    salesmanCode,
    salesmanName,
    deviceLabel,
    pending: (queueItems || []).map((item) => {
      const body = item?.jsonBody && typeof item.jsonBody === "object" ? item.jsonBody : {};
      return {
        queueId: String(item?.id || "").trim(),
        orderNumber: String(body.orderNumber || item?.metadata?.orderNumber || "").trim(),
        customerCode: String(body.customerCode || item?.metadata?.customerCode || "").trim(),
        customerName: String(body.customerName || "").trim(),
        status: String(item?.status || "pending").trim(),
        attempts: Math.max(0, Math.floor(Number(item?.attempts) || 0)),
        queuedAtMs: Number(item?.createdAt) || 0,
        lastError: String(item?.lastError || "").trim(),
        payload: body,
      };
    }),
  };

  try {
    const response = await fetchImpl("/api/offline-order-queue-heartbeat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.success === false) {
      return { skipped: true, reason: body.error || `http_${response.status}` };
    }
    const syncedQueueIds = Array.isArray(body.syncedQueueIds) ? body.syncedQueueIds : [];
    for (const queueId of syncedQueueIds) {
      await removeOfflineQueueItemById(queueId).catch(() => false);
    }
    return {
      ok: true,
      pendingCount: body.pendingCount || payload.pending.length,
      syncedQueueIds,
    };
  } catch (error) {
    return { skipped: true, reason: String(error?.message || error || "heartbeat_failed") };
  }
}
