/**
 * Field-visible copy for the on-device sync queue.
 * Counts come from pending + failed offline queue rows.
 */

export function summarizeOfflineQueueItems(items = []) {
  const summary = { total: 0, orders: 0, collections: 0, other: 0 };
  for (const item of items) {
    summary.total += 1;
    const type = String(item?.metadata?.type || "").trim().toLowerCase();
    const url = String(item?.url || "");
    if (type === "sales_order" || url.includes("/api/sales-orders")) summary.orders += 1;
    else if (type === "collection_visit" || url.includes("/api/payment-collections")) summary.collections += 1;
    else summary.other += 1;
  }
  return summary;
}

export function offlineSyncBadgeText(summary, language = "en") {
  const total = Number(summary?.total || 0);
  if (total <= 0) return "";
  const orders = Number(summary?.orders || 0);
  const collections = Number(summary?.collections || 0);
  const ar = language === "ar";

  if (orders === total) {
    if (ar) return total === 1 ? "طلب واحد بانتظار المزامنة" : `${total} طلبات بانتظار المزامنة`;
    return total === 1 ? "1 order waiting to sync" : `${total} orders waiting to sync`;
  }
  if (collections === total) {
    if (ar) return total === 1 ? "زيارة تحصيل واحدة بانتظار المزامنة" : `${total} زيارات تحصيل بانتظار المزامنة`;
    return total === 1 ? "1 collection visit waiting to sync" : `${total} collection visits waiting to sync`;
  }
  if (ar) return total === 1 ? "عنصر واحد بانتظار المزامنة" : `${total} عناصر بانتظار المزامنة`;
  return total === 1 ? "1 item waiting to sync" : `${total} items waiting to sync`;
}

export function offlineSyncBadgeHref({ collector = false } = {}) {
  return collector ? "/management/payment-collections" : "/management/pending-orders";
}
