export const FAILED_SALES_ORDER_SYNC_KEY_PREFIX = "failed_sales_order_sync:";
export const FAILED_SALES_ORDER_SYNC_MAX_LINES = 200;
export const FAILED_SALES_ORDER_SYNC_MAX_JSON = 120000;

const SAVE_ACTIONS = new Set(["save_draft", "save_quotation", "submit"]);

function trimText(value, max = 240) {
  return String(value || "").trim().slice(0, max);
}

export function isRecoverableSalesOrderAction(action) {
  return SAVE_ACTIONS.has(String(action || "").trim().toLowerCase());
}

export function failedSalesOrderSyncKey({ userId = "", requestId = "", orderNumber = "" } = {}) {
  const user = trimText(userId, 80);
  const request = trimText(requestId, 80);
  const order = trimText(orderNumber, 40).toUpperCase();
  if (!user) return "";
  if (request) return `${FAILED_SALES_ORDER_SYNC_KEY_PREFIX}${user}:${request}`;
  if (order) return `${FAILED_SALES_ORDER_SYNC_KEY_PREFIX}${user}:order:${order}`;
  return "";
}

export function sanitizeSalesOrderSyncPayload(body = {}) {
  const action = String(body?.action || "submit").trim().toLowerCase() || "submit";
  if (!isRecoverableSalesOrderAction(action)) return null;

  const lines = (Array.isArray(body?.lines) ? body.lines : [])
    .slice(0, FAILED_SALES_ORDER_SYNC_MAX_LINES)
    .map((line) => ({
      item_code: trimText(line?.item_code || line?.itemCode, 40),
      item_name: trimText(line?.item_name || line?.itemName || line?.item_code || line?.itemCode, 180),
      category: trimText(line?.category, 80),
      quantity: Number(line?.quantity) || 0,
      rate: Number(line?.rate) || 0,
      line_value: Number(line?.line_value || line?.lineValue) || 0,
    }))
    .filter((line) => line.item_code && line.quantity);

  if (!trimText(body?.customerCode, 80) || lines.length === 0) return null;

  const location = body?.location && typeof body.location === "object"
    ? {
      latitude: Number(body.location.latitude),
      longitude: Number(body.location.longitude),
      accuracy: Number(body.location.accuracy) || null,
    }
    : null;

  const payload = {
    action,
    customerCode: trimText(body.customerCode, 80),
    customerName: trimText(body.customerName, 180),
    customerSalesmanCode: trimText(body.customerSalesmanCode, 80),
    paymentType: trimText(body.paymentType, 20),
    pricingRegion: trimText(body.pricingRegion, 20),
    pricingType: trimText(body.pricingType, 20),
    lines,
    location: Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude) ? location : null,
    capturedAt: trimText(body.capturedAt, 40),
    platform: trimText(body.platform, 40),
    loadedOrderStatus: trimText(body.loadedOrderStatus, 20) || "DRAFT",
    orderId: body?.orderId ? Number(body.orderId) : null,
    requestId: trimText(body.requestId, 80),
    orderNumber: trimText(body.orderNumber || body.order_number, 40).toUpperCase(),
    creditApprovalRequired: Boolean(body.creditApprovalRequired),
  };

  const encoded = JSON.stringify(payload);
  if (encoded.length > FAILED_SALES_ORDER_SYNC_MAX_JSON) return null;
  return payload;
}

export function parseFailedSalesOrderSyncValue(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const payload = sanitizeSalesOrderSyncPayload(value.payload || value);
  if (!payload) return null;
  return {
    userId: trimText(value.userId, 80),
    payload,
    lastError: trimText(value.lastError, 240),
    storedAt: trimText(value.storedAt, 40),
    source: trimText(value.source, 40) || "sales_orders",
  };
}

export async function storeFailedSalesOrderSync(admin, {
  userId = "",
  body = {},
  lastError = "",
  source = "sales_orders",
} = {}) {
  const payload = sanitizeSalesOrderSyncPayload(body);
  const settingKey = failedSalesOrderSyncKey({
    userId,
    requestId: payload?.requestId || body?.requestId,
    orderNumber: payload?.orderNumber || body?.orderNumber,
  });
  if (!admin || !payload || !settingKey) return null;

  const record = {
    userId: trimText(userId, 80),
    payload,
    lastError: trimText(lastError, 240),
    storedAt: new Date().toISOString(),
    source: trimText(source, 40) || "sales_orders",
  };
  const { error } = await admin.from("system_settings").upsert({
    setting_key: settingKey,
    setting_value: JSON.stringify(record),
  }, { onConflict: "setting_key" });
  if (error) throw error;
  return { settingKey, record };
}

export async function clearFailedSalesOrderSync(admin, {
  userId = "",
  requestId = "",
  orderNumber = "",
} = {}) {
  const keys = [...new Set([
    failedSalesOrderSyncKey({ userId, requestId, orderNumber }),
    failedSalesOrderSyncKey({ userId, requestId }),
    failedSalesOrderSyncKey({ userId, orderNumber }),
  ].filter(Boolean))];
  if (!admin || keys.length === 0) return;
  const { error } = await admin.from("system_settings").delete().in("setting_key", keys);
  if (error) throw error;
}

export async function loadFailedSalesOrderSyncs(admin) {
  const rows = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .like("setting_key", `${FAILED_SALES_ORDER_SYNC_KEY_PREFIX}%`)
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return rows.map((row) => {
    const parsed = parseFailedSalesOrderSyncValue(row.setting_value);
    if (!parsed?.userId) return null;
    return { settingKey: row.setting_key, ...parsed };
  }).filter(Boolean);
}

export async function findExistingSalesOrderForPayload(admin, { userId = "", payload = {} } = {}) {
  const requestId = trimText(payload?.requestId, 80);
  const orderNumber = trimText(payload?.orderNumber, 40).toUpperCase();
  if (requestId) {
    const { data, error } = await admin
      .from("sales_orders")
      .select("id,order_number,status,customer_code,created_by,request_id")
      .eq("request_id", requestId)
      .maybeSingle();
    if (error) throw error;
    if (data?.id) return data;
  }
  if (orderNumber) {
    let query = admin
      .from("sales_orders")
      .select("id,order_number,status,customer_code,created_by,request_id")
      .eq("order_number", orderNumber);
    if (userId) query = query.eq("created_by", userId);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    if (data?.id) return data;
  }
  return null;
}
