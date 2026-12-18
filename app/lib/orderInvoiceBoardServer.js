import { invoiceMetaKey, missingInvoiceCreatedFromIso, parseInvoiceMeta } from "./missingInvoiceEmail.js";
import {
  buildOrderInvoiceBoard,
  collectOrderInvoiceBoardRefs,
} from "./orderInvoiceBoard.js";
import { resolveInvoiceUploadTimingWindow } from "./invoiceUploadTiming.js";

const ORDERS_SELECT = "id,order_number,customer_code,customer_name,salesman_code,salesman_name,status,created_at,submitted_at,total_value,total_items";
const PAGE_SIZE = 1000;
const CHUNK = 200;

function chunkList(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function loadSubmittedOrders(admin, createdFromIso, createdToIso) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("sales_orders")
      .select(ORDERS_SELECT)
      .eq("status", "SUBMITTED")
      .gte("created_at", createdFromIso)
      .lte("created_at", createdToIso)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

async function loadSettingsByKeys(admin, keys) {
  const map = new Map();
  const unique = [...new Set((keys || []).map((key) => String(key || "").trim()).filter(Boolean))];
  for (const chunk of chunkList(unique, CHUNK)) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", chunk);
    if (error) throw error;
    (data || []).forEach((row) => {
      map.set(String(row.setting_key || ""), parseInvoiceMeta(row.setting_value));
    });
  }
  return map;
}

async function loadInvoiceMetaMap(admin, orderIds) {
  const map = new Map();
  const ids = [...new Set((orderIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  const settings = await loadSettingsByKeys(admin, ids.map((id) => invoiceMetaKey(id)));
  settings.forEach((payload, key) => {
    const orderId = String(payload?.orderId || key.replace(/^order_invoice_meta:/, "")).trim();
    if (!orderId || !payload) return;
    map.set(orderId, payload);
  });
  return map;
}

async function loadPricingMap(admin, orderIds) {
  const map = new Map();
  const ids = [...new Set((orderIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  const settings = await loadSettingsByKeys(admin, ids.map((id) => `order_pricing_meta:${id}`));
  settings.forEach((payload, key) => {
    const orderId = String(key.replace(/^order_pricing_meta:/, "")).trim();
    if (!orderId || !payload) return;
    map.set(orderId, payload);
  });
  return map;
}

async function loadBoardProfiles(admin, uploaderIds) {
  const profiles = [];
  const { data, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,email,is_active")
    .or("role.ilike.invoice-maker,role.ilike.invoice_maker,email.ilike.shreyansh.sharma@noorshukran.com,email.ilike.jenil.modi@noorshukran.com");
  if (error) throw error;
  profiles.push(...(data || []));

  const have = new Set(profiles.map((profile) => String(profile.id || "")));
  const missing = [...new Set((uploaderIds || []).map((id) => String(id || "").trim()).filter((id) => id && !have.has(id)))];
  for (const chunk of chunkList(missing, CHUNK)) {
    const { data: extra, error: extraError } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,email,is_active")
      .in("id", chunk);
    if (extraError) throw extraError;
    profiles.push(...(extra || []));
  }
  return profiles;
}

export async function loadOrderInvoiceBoard(admin, { date = "", now = new Date() } = {}) {
  const window = resolveInvoiceUploadTimingWindow({ date, now });
  const orders = await loadSubmittedOrders(
    admin,
    missingInvoiceCreatedFromIso(),
    window.endIso,
  );
  const metaByOrderId = await loadInvoiceMetaMap(admin, orders.map((order) => order.id));
  const refs = collectOrderInvoiceBoardRefs({ orders, metaByOrderId, window, now });
  const [pricingByOrderId, profiles] = await Promise.all([
    loadPricingMap(admin, refs.orderIds),
    loadBoardProfiles(admin, refs.uploaderIds),
  ]);
  return buildOrderInvoiceBoard({
    orders,
    metaByOrderId,
    pricingByOrderId,
    profiles,
    window,
    now,
  });
}
