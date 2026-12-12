import { hasUploadedInvoice, parseInvoiceMeta } from "./missingInvoiceEmail.js";
import {
  buildInvoiceUploadTimingReport,
  resolveInvoiceUploadTimingWindow,
} from "./invoiceUploadTiming.js";

const META_PAGE = 1000;
const ORDER_CHUNK = 200;

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function loadUploadedInvoiceMetaInWindow(admin, sinceMs, asOfMs) {
  const uploads = [];
  let offset = 0;
  while (true) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .like("setting_key", "order_invoice_meta:%")
      .order("setting_key", { ascending: true })
      .range(offset, offset + META_PAGE - 1);
    if (error) throw error;
    const rows = data || [];
    for (const row of rows) {
      const payload = parseInvoiceMeta(row.setting_value);
      if (!payload || !hasUploadedInvoice(payload)) continue;
      const uploadedAtIso = String(payload.invoiceUploadedAt || "").trim();
      const uploadedMs = Date.parse(uploadedAtIso);
      if (!Number.isFinite(uploadedMs) || uploadedMs < sinceMs || uploadedMs > asOfMs) continue;
      const uploadedBy = String(payload.invoiceUploadedBy || "").trim();
      if (!uploadedBy) continue;
      const orderId = String(
        payload.orderId || String(row.setting_key || "").replace(/^order_invoice_meta:/, ""),
      ).trim();
      if (!orderId) continue;
      uploads.push({
        orderId,
        uploadedBy,
        uploadedAtIso,
        uploadedMs,
        meta: { ...payload, orderId },
      });
    }
    if (rows.length < META_PAGE) break;
    offset += META_PAGE;
  }
  return uploads;
}

async function loadOrdersByIds(admin, orderIds) {
  const map = new Map();
  const ids = [...new Set((orderIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  for (const chunk of chunkList(ids, ORDER_CHUNK)) {
    const { data, error } = await admin
      .from("sales_orders")
      .select("id,order_number,customer_code,customer_name,salesman_code,salesman_name,status,created_at,submitted_at")
      .in("id", chunk);
    if (error) throw error;
    (data || []).forEach((order) => {
      map.set(String(order.id), order);
    });
  }
  return map;
}

async function loadProfilesByIds(admin, userIds) {
  const map = new Map();
  const ids = [...new Set((userIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  for (const chunk of chunkList(ids, ORDER_CHUNK)) {
    const { data, error } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,is_active")
      .in("id", chunk);
    if (error) throw error;
    (data || []).forEach((profile) => {
      map.set(String(profile.id), profile);
    });
  }
  return map;
}

export async function loadInvoiceUploadTimingReport(admin, { date = "", now = new Date() } = {}) {
  const window = resolveInvoiceUploadTimingWindow({ date, now });
  const uploads = await loadUploadedInvoiceMetaInWindow(admin, window.sinceMs, window.asOfMs);
  const orderIds = uploads.map((upload) => upload.orderId);
  const userIds = uploads.map((upload) => upload.uploadedBy);
  const [ordersById, profilesById] = await Promise.all([
    loadOrdersByIds(admin, orderIds),
    loadProfilesByIds(admin, userIds),
  ]);

  return buildInvoiceUploadTimingReport({
    uploads,
    ordersById,
    profilesById,
    window,
  });
}
