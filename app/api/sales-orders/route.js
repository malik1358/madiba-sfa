import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GPS_REQUIRED_ERROR, buildGpsActivityNote, hasGpsCoordinates, normalizeGpsCapturePlatform } from "../../lib/geo.js";
import { shouldRequireTransactionGps } from "../../lib/moduleAccess.js";
import { queueTransactionBossAlerts } from "../../lib/transactionBossAlerts.js";
import { loadCachedPricingCatalog, priceOrderLines, resolveCatalogForOrder } from "../../lib/orderPricing.js";
import {
  canRefreshOrderPricing,
  resolveRefreshPricingContext,
  summarizePricingRefreshChanges,
} from "../../lib/orderPricingRefresh.js";
import { normalizePaymentType, normalizePricingRegion, normalizePricingType } from "../../lib/regionalPricing.js";
import { loadRetailPriceMaps } from "../../lib/retailPricingServer.js";
import {
  findProspectByOfflineId,
  parseOfflineProspectIdFromCustomerCode,
  resolveProspectCustomerCode,
} from "../../lib/prospects.js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";
import {
  ORDER_STATUS_PENDING_APPROVAL,
  ORDER_STATUS_PENDING_INVOICE_CREATION,
  applyInvoiceStatusHistory,
  hasUploadedInvoice,
} from "../../lib/orderApproval.js";
import { canManageOrderInvoice } from "../../lib/moduleAccess.js";
import { assertOrderQuantityControls } from "../../lib/orderQuantityControlsServer.js";
import { assertOrderLinesWithinEodStockServer } from "../../lib/eodStockServer.js";
import {
  blockedByAvgDaysMessage,
  isZeroOutstandingTotal,
  orderBlockOverrideKey,
  parseOrderBlockOverride,
  quotationBlockedByOutstandingMessage,
  resolveOrderSubmissionBlockStatus,
} from "../../lib/customerOrderBlock.js";
import { resolveTrustedAvgDaysToPayForCustomer } from "../../lib/customerOrderBlockServer.js";
import {
  isCashOrderBlockedByLatePayment,
  lateCashOrderBlockMessage,
} from "../../lib/lateCashOrderBlock.js";
import { loadLateCashOrderBlockForCustomer } from "../../lib/lateCashOrderBlockServer.js";
import { isCronAuthorized } from "../../lib/cronAuth.js";
import {
  clearFailedSalesOrderSync,
  isRecoverableSalesOrderAction,
  storeFailedSalesOrderSync,
} from "../../lib/failedSalesOrderSync.js";
import {
  formatSalesmanOrderNumber,
  isSalesmanOrderNumberForCode,
  maxSequenceForPrefix,
  nextSalesmanOrderSequence,
  parseSalesmanOrderNumber,
  resolveSalesmanOrderPrefix,
  shouldAcceptPreferredSalesmanOrderNumber,
} from "../../lib/salesmanOrderNumber.js";
import {
  isBareNumericOrderIdFallback,
  readStoredSalesOrderNumber,
} from "../../lib/salesOrderNumber.js";
import { resolveOrderMakerFromProfile } from "../../lib/orderSalesman.js";
import {
  buildQuotationOnlyMeta,
  clearQuotationOnlyMeta,
  isQuotationOnlyMeta,
} from "../../lib/orderQuotation.js";
import {
  STALE_ORDER_SUBMIT_BLOCK_ERROR_CODE,
  formatStaleCustomerBlockError,
} from "../../lib/staleOrderSubmitBlock.js";
import { evaluateSalesmanStaleOrderSubmitBlock } from "../../lib/staleOrderSubmitBlockServer.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function invoiceMetaKey(orderId) {
  return `order_invoice_meta:${String(orderId || "").trim()}`;
}

async function markOrderInvoiceQueueStatus(admin, orderId, userId, status) {
  const key = invoiceMetaKey(orderId);
  const { data: existingRow } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();

  let existing = { orderId: String(orderId) };
  try {
    const parsed = JSON.parse(existingRow?.setting_value || "null");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      existing = { ...parsed, orderId: String(orderId) };
    }
  } catch {
    // Keep default meta when stored JSON is invalid.
  }

  if (String(existing.status || "").trim()) {
    return;
  }

  const nowIso = new Date().toISOString();
  const updated = applyInvoiceStatusHistory({
    ...existing,
    orderId: String(orderId),
    status,
    updatedAt: nowIso,
    statusUpdatedAt: nowIso,
    statusUpdatedBy: userId || "",
  }, existing, { mode: "order-create" });

  const { error } = await admin.from("system_settings").upsert({
    setting_key: key,
    setting_value: JSON.stringify(updated),
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function toNumber(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildChangeSet(beforeLines = [], afterLines = []) {
  const beforeMap = new Map();
  const afterMap = new Map();

  beforeLines.forEach((line) => {
    const code = normalizeCode(line.item_code);
    if (!code) return;
    beforeMap.set(code, {
      item_code: code,
      item_name: String(line.item_name || code),
      quantity: toNumber(line.quantity),
      rate: toNumber(line.rate),
    });
  });

  afterLines.forEach((line) => {
    const code = normalizeCode(line.item_code);
    if (!code) return;
    afterMap.set(code, {
      item_code: code,
      item_name: String(line.item_name || code),
      quantity: toNumber(line.quantity),
      rate: toNumber(line.rate),
    });
  });

  const allCodes = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const changes = [];

  allCodes.forEach((code) => {
    const before = beforeMap.get(code) || null;
    const after = afterMap.get(code) || null;

    if (!before && after) {
      changes.push({
        type: "ADDED",
        item_code: code,
        item_name: after.item_name,
        before_quantity: 0,
        after_quantity: after.quantity,
        before_rate: 0,
        after_rate: after.rate,
      });
      return;
    }

    if (before && !after) {
      changes.push({
        type: "REMOVED",
        item_code: code,
        item_name: before.item_name,
        before_quantity: before.quantity,
        after_quantity: 0,
        before_rate: before.rate,
        after_rate: 0,
      });
      return;
    }

    if (!before || !after) return;

    const qtyChanged = before.quantity !== after.quantity;
    const rateChanged = before.rate !== after.rate;
    if (!qtyChanged && !rateChanged) return;

    changes.push({
      type: "UPDATED",
      item_code: code,
      item_name: after.item_name || before.item_name,
      before_quantity: before.quantity,
      after_quantity: after.quantity,
      before_rate: before.rate,
      after_rate: after.rate,
    });
  });

  return changes.sort((a, b) => String(a.item_code).localeCompare(String(b.item_code)));
}

function latestKey(orderId) {
  return `order_history_latest:${String(orderId || "").trim()}`;
}

function historyKey(orderId, changedAt) {
  return `order_history:${String(orderId || "").trim()}:${String(changedAt || new Date().toISOString())}`;
}

function parseValue(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

async function readHistory(admin, orderId) {
  const [latestRes, historyRes] = await Promise.all([
    admin.from("system_settings").select("setting_value").eq("setting_key", latestKey(orderId)).maybeSingle(),
    admin.from("system_settings").select("setting_key,setting_value").like("setting_key", `order_history:${orderId}:%`),
  ]);

  if (latestRes.error) throw latestRes.error;
  if (historyRes.error) throw historyRes.error;

  const history = (historyRes.data || [])
    .map((row) => ({ ...parseValue(row.setting_value), historyKey: row.setting_key }))
    .filter(Boolean)
    .sort((a, b) => String(a.changedAt || "").localeCompare(String(b.changedAt || "")));

  return history;
}

async function writeOrderPricingMeta(admin, orderId, meta) {
  const { error } = await admin.from("system_settings").upsert({
    setting_key: `order_pricing_meta:${orderId}`,
    setting_value: JSON.stringify(meta),
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

async function readOrderPricingMeta(admin, orderId) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", `order_pricing_meta:${orderId}`)
    .maybeSingle();
  if (error) throw error;
  const parsed = parseValue(data?.setting_value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
}

async function readOrderInvoiceMeta(admin, orderId) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", invoiceMetaKey(orderId))
    .maybeSingle();
  if (error) throw error;
  const parsed = parseValue(data?.setting_value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? { ...parsed, orderId: String(orderId) }
    : { orderId: String(orderId) };
}

async function writeOrderInvoiceMeta(admin, orderId, meta) {
  const { error } = await admin.from("system_settings").upsert({
    setting_key: invoiceMetaKey(orderId),
    setting_value: JSON.stringify({ ...meta, orderId: String(orderId) }),
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

async function markOrderAsQuotationOnly(admin, orderId, { userId, capturedAt }) {
  const capturedDate = new Date(capturedAt);
  const existing = await readOrderInvoiceMeta(admin, orderId);
  await writeOrderInvoiceMeta(admin, orderId, buildQuotationOnlyMeta(existing, {
    userId,
    now: Number.isFinite(capturedDate.getTime()) ? capturedDate : new Date(),
  }));
}

async function releaseQuotationOnlyOrder(admin, orderId) {
  const existing = await readOrderInvoiceMeta(admin, orderId);
  if (!isQuotationOnlyMeta(existing)) return;
  await writeOrderInvoiceMeta(admin, orderId, clearQuotationOnlyMeta(existing));
}

async function appendOrderHistory(admin, {
  orderId,
  customerCode,
  userId,
  action,
  previousStatus,
  nextStatus,
  changes,
  changedAt,
  paymentType,
  pricingRegion,
  pricingType,
}) {
  const entry = {
    orderId,
    customerCode,
    action,
    previousStatus,
    nextStatus,
    paymentType: normalizePaymentType(paymentType),
    pricingRegion: normalizePricingRegion(pricingRegion),
    pricingType: normalizePricingType(pricingType),
    changes: Array.isArray(changes) ? changes : [],
    changedAt,
    changedBy: userId,
  };

  const { error: latestError } = await admin.from("system_settings").upsert({
    setting_key: latestKey(orderId),
    setting_value: JSON.stringify(entry),
  }, { onConflict: "setting_key" });
  if (latestError) throw latestError;

  const { error: historyError } = await admin.from("system_settings").upsert({
    setting_key: historyKey(orderId, changedAt),
    setting_value: JSON.stringify(entry),
  }, { onConflict: "setting_key" });
  if (historyError) throw historyError;

  return readHistory(admin, orderId);
}

async function insertGpsActivityLog(admin, userId, entryType, location, extra = {}) {
  const { error } = await admin.from("daily_activity_logs").insert({
    user_id: userId,
    entry_type: entryType,
    note: buildGpsActivityNote(entryType, location, extra),
  });
  if (error) throw error;
}

async function getAuthUser(admin, token) {
  const {
    data: { user },
    error,
  } = await admin.auth.getUser(token);
  if (error || !user) throw new Error("Invalid login session");
  return user;
}

function canAccessOrder(order, scope, userId) {
  if (!order) return false;
  if (order.created_by === userId) return true;

  // Prefer reporting-chain visibility when present (Old Pending Orders rule:
  // self + above + below; not mutual peers / Soyeb company-wide flag alone).
  if (scope?.pendingOrdersHasAllAccess) return true;
  if (Array.isArray(scope?.reportingChainUserIds) || Array.isArray(scope?.reportingChainSalesmanCodes)) {
    if ((scope.reportingChainUserIds || []).includes(order.created_by)) return true;
    const salesmanCode = normalizeCode(order.salesman_code);
    return Boolean(salesmanCode)
      && (scope.reportingChainSalesmanCodes || []).map(normalizeCode).includes(salesmanCode);
  }

  if (scope?.hasAllAccess) return true;
  if ((scope?.visibleUserIds || []).includes(order.created_by)) return true;

  const salesmanCode = normalizeCode(order.salesman_code);
  return Boolean(salesmanCode) && (scope?.visibleSalesmanCodes || []).includes(salesmanCode);
}

async function ensureOrderAccess(admin, orderId, userId) {
  const { data: order, error } = await admin
    .from("sales_orders")
    .select("id,created_by,salesman_code,status,customer_code")
    .eq("id", orderId)
    .maybeSingle();

  if (error) throw error;
  if (!order) throw new Error("Order not found.");

  const scope = await resolveSalesScopeForUserId(admin, userId);
  if (!canAccessOrder(order, scope, userId)) {
    throw new Error("You do not have access to edit this order.");
  }
  return order;
}

async function resolvePersistedCustomerCode(admin, customerCode) {
  const requested = String(customerCode || "").trim();
  const offlineId = parseOfflineProspectIdFromCustomerCode(requested);
  if (!offlineId) return requested;

  const prospect = await findProspectByOfflineId(admin, offlineId);
  return resolveProspectCustomerCode(prospect) || requested;
}

function storedOrderNumber(order) {
  return readStoredSalesOrderNumber(order);
}

async function loadSalesmanPeerCodes(admin) {
  if (!admin) return [];
  const { data, error } = await admin
    .from("profiles")
    .select("salesman_code")
    .limit(5000);
  if (error) throw error;
  return (data || []).map((row) => row.salesman_code).filter(Boolean);
}

async function readMaxSalesmanOrderSequence(admin, salesmanCode, peerCodes = []) {
  const prefix = resolveSalesmanOrderPrefix(salesmanCode, peerCodes);
  if (!prefix || !admin) return 0;

  // Page through every matching row — an unordered limit(5000) can miss MOI417
  // and then allot MOI01 again.
  const pageSize = 1000;
  let offset = 0;
  let max = 0;
  for (;;) {
    const { data, error } = await admin
      .from("sales_orders")
      .select("order_number")
      .ilike("order_number", `${prefix}%`)
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const rows = data || [];
    max = Math.max(max, maxSequenceForPrefix(rows.map((row) => row.order_number), prefix));
    if (rows.length < pageSize) break;
    offset += pageSize;
    if (offset > 50000) break;
  }
  return max;
}

function orderSeqReservationKey(prefix) {
  const key = String(prefix || "").trim().toUpperCase();
  return key ? `salesman_order_seq:${key}` : "";
}

async function readReservedSalesmanOrderSequence(admin, prefix) {
  const key = orderSeqReservationKey(prefix);
  if (!key || !admin) return 0;
  try {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_value")
      .eq("setting_key", key)
      .maybeSingle();
    if (error || !data) return 0;
    let raw = data.setting_value;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        // Plain numeric string fallback.
      }
    }
    const seq = Number(typeof raw === "object" && raw !== null ? raw.lastSequence : raw);
    return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
  } catch {
    return 0;
  }
}

async function writeReservedSalesmanOrderSequence(admin, prefix, sequence) {
  const key = orderSeqReservationKey(prefix);
  const seq = Number(sequence);
  if (!key || !admin || !Number.isFinite(seq) || seq < 1) return;
  try {
    await admin.from("system_settings").upsert({
      setting_key: key,
      setting_value: JSON.stringify({ lastSequence: Math.floor(seq), updatedAt: new Date().toISOString() }),
    }, { onConflict: "setting_key" });
  } catch {
    // Best-effort reservation; client-side local/queue max also guards duplicates.
  }
}

async function allocateServerSalesmanOrderNumber(admin, salesmanCode, peerCodes = []) {
  const peers = peerCodes.length ? peerCodes : await loadSalesmanPeerCodes(admin);
  const prefix = resolveSalesmanOrderPrefix(salesmanCode, peers);
  if (!prefix) return "";
  const [dbMax, reservedMax] = await Promise.all([
    readMaxSalesmanOrderSequence(admin, salesmanCode, peers),
    readReservedSalesmanOrderSequence(admin, prefix),
  ]);
  const nextSeq = nextSalesmanOrderSequence(Math.max(dbMax, reservedMax));
  await writeReservedSalesmanOrderSequence(admin, prefix, nextSeq);
  return formatSalesmanOrderNumber(salesmanCode, nextSeq, {
    prefix,
    peerCodes: peers,
  });
}

function normalizeClientOrderNumber(rawOrderNumber, salesmanCode) {
  const text = String(rawOrderNumber || "").trim();
  if (!text) return "";
  const parsed = parseSalesmanOrderNumber(text);
  if (!parsed) return "";
  if (salesmanCode && !isSalesmanOrderNumberForCode(parsed.orderNumber, salesmanCode)) {
    return "";
  }
  return parsed.orderNumber;
}

async function resolvePreferredOrderNumber(admin, preferredOrderNumber, salesmanCode) {
  const preferred = normalizeClientOrderNumber(preferredOrderNumber, salesmanCode);
  if (!preferred || !salesmanCode) return "";

  const peers = await loadSalesmanPeerCodes(admin);
  const prefix = resolveSalesmanOrderPrefix(salesmanCode, peers);
  const serverMax = await readMaxSalesmanOrderSequence(admin, salesmanCode, peers);

  const { data: existingRows, error } = await admin
    .from("sales_orders")
    .select("order_number")
    .eq("order_number", preferred)
    .limit(1);
  if (error) throw error;
  const used = (existingRows || []).map((row) => row.order_number);

  if (shouldAcceptPreferredSalesmanOrderNumber({
    preferredOrderNumber: preferred,
    salesmanCode,
    serverMaxSequence: serverMax,
    usedOrderNumbers: used,
  })) {
    return preferred;
  }

  // Stale offline number (MOI01 while server is at MOI417) or duplicate — allot next.
  return formatSalesmanOrderNumber(salesmanCode, nextSalesmanOrderSequence(serverMax), {
    prefix,
    peerCodes: peers,
  });
}

async function ensureStoredOrderNumber(admin, orderId, existingOrderNumber = "", {
  salesmanCode = "",
  preferredOrderNumber = "",
  repairBareNumericId = false,
} = {}) {
  const currentRaw = String(existingOrderNumber || "").trim();
  // Keep any already-stored number on normal save/edit, including legacy numeric
  // values like "503" (see ABA02 / re-submit rule). Only the explicit repair path
  // may replace a bare id-equal number.
  if (currentRaw && !(repairBareNumericId && isBareNumericOrderIdFallback(currentRaw, orderId))) {
    return currentRaw;
  }

  const preferred = salesmanCode
    ? await resolvePreferredOrderNumber(admin, preferredOrderNumber, salesmanCode)
    : normalizeClientOrderNumber(preferredOrderNumber, salesmanCode);
  if (preferred) {
    const { error } = await admin
      .from("sales_orders")
      .update({ order_number: preferred })
      .eq("id", orderId);
    if (!error) return preferred;
    if (!/duplicate|unique/i.test(String(error.message || ""))) {
      throw error;
    }
  }

  if (salesmanCode) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const next = await allocateServerSalesmanOrderNumber(admin, salesmanCode);
      if (!next) break;
      const { error } = await admin
        .from("sales_orders")
        .update({ order_number: next })
        .eq("id", orderId);
      if (!error) return next;
      if (!/duplicate|unique/i.test(String(error.message || ""))) {
        throw error;
      }
    }
  }

  // Never persist the bigint row id as order_number (e.g. "641"). That made Pending
  // Orders look numeric. Leave blank so the client can retry allotment.
  return "";
}

async function persistDraftOrder(admin, {
  userId,
  orderId,
  requestId = "",
  customerCode,
  customerName,
  salesmanCode,
  salesmanName = "",
  lines,
  capturedAt,
  clientOrderNumber = "",
}) {
  const nowIso = capturedAt || new Date().toISOString();
  const resolvedCustomerCode = await resolvePersistedCustomerCode(admin, customerCode);
  let existingLines = [];
  let resolvedOrderId = orderId ? Number(orderId) : null;
  let resolvedOrderNumber = "";
  const resolvedSalesmanName = String(salesmanName || salesmanCode || "").trim();
  // For brand-new rows, reject stale low client numbers (MOI01 while series is at MOI417).
  const preferredOrderNumber = resolvedOrderId
    ? normalizeClientOrderNumber(clientOrderNumber, salesmanCode)
    : await resolvePreferredOrderNumber(admin, clientOrderNumber, salesmanCode);

  if (resolvedOrderId) {
    await ensureOrderAccess(admin, resolvedOrderId, userId);
    const { data: beforeLines, error: beforeLinesError } = await admin
      .from("sales_order_items")
      .select("item_code,item_name,quantity,rate")
      .eq("order_id", resolvedOrderId);
    if (beforeLinesError) throw beforeLinesError;
    existingLines = beforeLines || [];
  }

  if (!resolvedOrderId) {
    const insertRow = {
      customer_code: resolvedCustomerCode,
      customer_name: customerName,
      salesman_code: salesmanCode,
      salesman_name: resolvedSalesmanName || null,
      status: "DRAFT",
      created_by: userId,
      updated_at: nowIso,
    };
    if (requestId) insertRow.request_id = requestId;
    if (preferredOrderNumber) {
      insertRow.order_number = preferredOrderNumber;
    }

    let newOrder = null;
    let orderError = null;
    ({ data: newOrder, error: orderError } = await admin
      .from("sales_orders")
      .insert(insertRow)
      .select("id,order_number")
      .single());

    if (orderError && requestId && orderError.code === "23505") {
      const { data: replayOrder, error: replayError } = await admin
        .from("sales_orders")
        .select("id,order_number,customer_code,status")
        .eq("request_id", requestId)
        .eq("created_by", userId)
        .maybeSingle();
      if (replayError) throw replayError;
      if (replayOrder) {
        if (replayOrder.customer_code !== resolvedCustomerCode) {
          throw new Error("Order request belongs to another customer.");
        }
        newOrder = replayOrder;
        orderError = null;
      } else if (!/order_number/i.test(String(orderError.message || ""))) {
        throw orderError;
      }
    }

    if (orderError && preferredOrderNumber && /duplicate|unique/i.test(String(orderError.message || ""))) {
      // Rare multi-device collision: keep creating the order, then allot the next
      // free salesman number. Prefer never rewriting a number that already printed.
      delete insertRow.order_number;
      ({ data: newOrder, error: orderError } = await admin
        .from("sales_orders")
        .insert(insertRow)
        .select("id,order_number")
        .single());
    }

    if (orderError) throw orderError;
    resolvedOrderId = newOrder.id;
    resolvedOrderNumber = storedOrderNumber(newOrder);
  } else {
    const { data: updatedOrder, error: updateError } = await admin
      .from("sales_orders")
      .update({
        customer_code: resolvedCustomerCode,
        customer_name: customerName,
        salesman_code: salesmanCode,
        salesman_name: resolvedSalesmanName || null,
        updated_at: nowIso,
      })
      .eq("id", resolvedOrderId)
      .select("id,order_number")
      .maybeSingle();

    if (updateError) throw updateError;
    resolvedOrderNumber = storedOrderNumber(updatedOrder);
  }

  // Never treat a missing/invalid number as "already set" — always keep trying the
  // client preferred series number (or allocate the next salesman number).
  resolvedOrderNumber = await ensureStoredOrderNumber(
    admin,
    resolvedOrderId,
    resolvedOrderNumber,
    {
      salesmanCode,
      preferredOrderNumber,
    },
  );
  if (!resolvedOrderNumber) {
    throw new Error("Unable to allot a salesman order number. Please retry.");
  }

  const { error: deleteError } = await admin
    .from("sales_order_items")
    .delete()
    .eq("order_id", resolvedOrderId);
  if (deleteError) throw deleteError;

  const normalizedLines = (lines || []).map((line) => ({
    order_id: resolvedOrderId,
    item_code: String(line.item_code || "").trim(),
    item_name: String(line.item_name || line.item_code || "").trim(),
    category: String(line.category || "").trim(),
    quantity: toNumber(line.quantity),
    rate: toNumber(line.rate),
    line_value: toNumber(line.line_value),
  }));

  if (normalizedLines.length > 0) {
    const { error: lineError } = await admin.from("sales_order_items").insert(normalizedLines);
    if (lineError) throw lineError;
  }

  const totalQuantity = normalizedLines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const totalValue = normalizedLines.reduce((sum, line) => {
    const lineValue = Number(line.line_value);
    if (Number.isFinite(lineValue) && lineValue > 0) return sum + lineValue;
    const fallback = Number(line.quantity || 0) * Number(line.rate || 0);
    return sum + (Number.isFinite(fallback) ? fallback : 0);
  }, 0);
  const { error: totalsError } = await admin
    .from("sales_orders")
    .update({
      total_items: normalizedLines.length,
      total_quantity: totalQuantity,
      total_value: Math.round(totalValue * 100) / 100,
    })
    .eq("id", resolvedOrderId);
  if (totalsError) throw totalsError;

  const changeSet = buildChangeSet(
    existingLines,
    normalizedLines.map((line) => ({
      item_code: line.item_code,
      item_name: line.item_name,
      quantity: line.quantity,
      rate: line.rate,
    })),
  );

  return {
    orderId: resolvedOrderId,
    orderNumber: resolvedOrderNumber,
    customerCode: resolvedCustomerCode,
    existingLines,
    changeSet,
    nowIso,
  };
}

const RECENT_ORDER_LOOKUP_MS = 20 * 60 * 1000;

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const url = new URL(request.url);
    const requestedOrderId = String(url.searchParams.get("orderId") || "").trim();
    const customerCode = String(url.searchParams.get("customerCode") || "").trim();
    const latest = String(url.searchParams.get("latest") || "") === "1";
    const nextNumber = String(url.searchParams.get("nextNumber") || "") === "1";

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const user = await getAuthUser(admin, authHeader.replace("Bearer ", ""));

    if (nextNumber) {
      const salesmanCode = normalizeCode(url.searchParams.get("salesmanCode"));
      if (!salesmanCode) {
        return NextResponse.json({ success: false, error: "Salesman code is required." }, { status: 400 });
      }
      const scope = await resolveSalesScopeForUserId(admin, user.id);
      if (!scope?.hasAllAccess && !(scope?.visibleSalesmanCodes || []).includes(salesmanCode)) {
        return NextResponse.json({ success: false, error: "You do not have access to this salesman." }, { status: 403 });
      }
      const orderNumber = await allocateServerSalesmanOrderNumber(admin, salesmanCode);
      return NextResponse.json({ success: true, orderNumber });
    }

    let order = null;

    if (requestedOrderId && !requestedOrderId.startsWith("pending:")) {
      const numericId = Number(requestedOrderId);
      if (!Number.isFinite(numericId) || numericId <= 0) {
        return NextResponse.json({ success: false, error: "Invalid order id." }, { status: 400 });
      }

      const { data, error } = await admin
        .from("sales_orders")
        .select("id,order_number,status,customer_code,customer_name,created_by,salesman_code,updated_at")
        .eq("id", numericId)
        .maybeSingle();
      if (error) throw error;
      order = data;
    } else if (latest && customerCode) {
      const sinceIso = new Date(Date.now() - RECENT_ORDER_LOOKUP_MS).toISOString();
      const { data, error } = await admin
        .from("sales_orders")
        .select("id,order_number,status,customer_code,customer_name,created_by,salesman_code,updated_at")
        .eq("customer_code", customerCode)
        .eq("created_by", user.id)
        .gte("updated_at", sinceIso)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      order = data;
    } else {
      return NextResponse.json({ success: false, error: "Order id or latest customer lookup is required." }, { status: 400 });
    }

    if (!order) {
      return NextResponse.json({ success: true, found: false });
    }

    const scope = await resolveSalesScopeForUserId(admin, user.id);
    if (!canAccessOrder(order, scope, user.id)) {
      return NextResponse.json({ success: false, error: "You do not have access to this order." }, { status: 403 });
    }

    const orderNumber = await ensureStoredOrderNumber(admin, order.id, order.order_number, {
      salesmanCode: order.salesman_code || "",
    });
    const liveCustomerCode = await resolvePersistedCustomerCode(admin, order.customer_code);
    if (liveCustomerCode && liveCustomerCode !== order.customer_code) {
      await admin.from("sales_orders").update({ customer_code: liveCustomerCode }).eq("id", order.id);
    }
    return NextResponse.json({
      success: true,
      found: true,
      orderId: order.id,
      orderNumber,
      customerCode: liveCustomerCode || order.customer_code || "",
      customerName: order.customer_name || "",
      status: order.status,
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error.message || "Unable to load order number.",
    }, { status: 500 });
  }
}

export async function POST(request) {
  let recoveryAdmin = null;
  let recoveryUserId = "";
  let recoveryBody = null;
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization") || "";
    const cronRecovery = isCronAuthorized(request);
    const body = await request.json();
    const action = String(body?.action || "save_draft").trim().toLowerCase();
    const recoverUserId = String(body?.recoverUserId || "").trim();
    if (!cronRecovery && !authHeader.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }
    if (cronRecovery && (!recoverUserId || !isRecoverableSalesOrderAction(action))) {
      return NextResponse.json({ success: false, error: "Recovery requires a salesman user and a save/submit payload." }, { status: 400 });
    }

    if (action === "repair_order_numbers") {
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const user = await getAuthUser(admin, authHeader.replace("Bearer ", ""));
      const scope = await resolveSalesScopeForUserId(admin, user.id);
      const requestedIds = Array.isArray(body?.orderIds)
        ? body.orderIds.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0)
        : [];
      const uniqueIds = [...new Set(requestedIds)].slice(0, 40);
      if (uniqueIds.length === 0) {
        return NextResponse.json({ success: true, repaired: [] });
      }

      const { data: orders, error: ordersError } = await admin
        .from("sales_orders")
        .select("id,order_number,salesman_code,created_by,status,customer_code")
        .in("id", uniqueIds);
      if (ordersError) throw ordersError;

      const repaired = [];
      for (const order of orders || []) {
        if (!canAccessOrder(order, scope, user.id)) continue;
        const nextNumber = await ensureStoredOrderNumber(admin, order.id, order.order_number, {
          salesmanCode: order.salesman_code || "",
          repairBareNumericId: true,
        });
        if (!nextNumber) continue;
        if (nextNumber !== String(order.order_number || "").trim()) {
          repaired.push({ orderId: order.id, orderNumber: nextNumber });
        } else {
          repaired.push({ orderId: order.id, orderNumber: nextNumber });
        }
      }

      return NextResponse.json({ success: true, repaired });
    }

    if (action === "refresh_pricing") {
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const user = await getAuthUser(admin, authHeader.replace("Bearer ", ""));
      const { data: profile, error: profileError } = await admin
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!canManageOrderInvoice(profile?.role)) {
        return NextResponse.json({
          success: false,
          error: "Only admin, manager, or invoice maker can update order prices and schemes.",
        }, { status: 403 });
      }

      const orderId = Number(body?.orderId);
      if (!Number.isFinite(orderId) || orderId <= 0) {
        return NextResponse.json({ success: false, error: "Order id is required." }, { status: 400 });
      }

      const { data: order, error: orderError } = await admin
        .from("sales_orders")
        .select("id,order_number,customer_code,customer_name,salesman_code,created_by,status,total_value")
        .eq("id", orderId)
        .maybeSingle();
      if (orderError) throw orderError;
      if (!order) {
        return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
      }

      const scope = await resolveSalesScopeForUserId(admin, user.id);
      if (!canAccessOrder(order, scope, user.id)) {
        return NextResponse.json({ success: false, error: "You do not have access to this order." }, { status: 403 });
      }

      const invoiceMeta = await readOrderInvoiceMeta(admin, orderId);
      if (!canRefreshOrderPricing(order, invoiceMeta) || hasUploadedInvoice(invoiceMeta)) {
        return NextResponse.json({
          success: false,
          error: "Prices and schemes can only be updated for orders that do not have an uploaded invoice.",
        }, { status: 400 });
      }

      const { data: existingLines, error: linesError } = await admin
        .from("sales_order_items")
        .select("id,item_code,item_name,category,quantity,rate,line_value")
        .eq("order_id", orderId)
        .order("id");
      if (linesError) throw linesError;
      if (!existingLines?.length) {
        return NextResponse.json({ success: false, error: "This order has no line items to reprice." }, { status: 400 });
      }

      const [pricingMeta, priorHistory] = await Promise.all([
        readOrderPricingMeta(admin, orderId),
        readHistory(admin, orderId),
      ]);
      const pricingContext = resolveRefreshPricingContext({ pricingMeta, history: priorHistory });

      const catalog = await loadCachedPricingCatalog(admin);
      if (pricingContext.pricingType === "retail"
        && !Object.values(catalog.retailRegionPriceMaps || {}).some((map) => Object.keys(map).length > 0)) {
        catalog.retailRegionPriceMaps = await loadRetailPriceMaps();
      }
      const pricedCatalog = resolveCatalogForOrder(catalog, {
        selectedRegion: pricingContext.pricingRegion,
        customerSalesmanCode: order.salesman_code,
        paymentType: pricingContext.paymentType,
        pricingType: pricingContext.pricingType,
      });
      const pricedLines = priceOrderLines(existingLines, pricedCatalog);

      const quantityControlCheck = await assertOrderQuantityControls({
        admin,
        customerCode: order.customer_code,
        lines: pricedLines,
        excludeOrderId: orderId,
      });
      if (!quantityControlCheck.ok) {
        return NextResponse.json({
          success: false,
          error: quantityControlCheck.error,
          quantityControlViolations: quantityControlCheck.violations,
        }, { status: 400 });
      }

      const stockCheck = await assertOrderLinesWithinEodStockServer({
        admin,
        lines: pricedLines,
        role: profile?.role,
      });
      if (!stockCheck.ok) {
        return NextResponse.json({
          success: false,
          error: stockCheck.error,
          stockViolations: stockCheck.violations,
        }, { status: 400 });
      }

      const nowIso = new Date().toISOString();
      const { error: deleteError } = await admin
        .from("sales_order_items")
        .delete()
        .eq("order_id", orderId);
      if (deleteError) throw deleteError;

      const normalizedLines = pricedLines.map((line) => ({
        order_id: orderId,
        item_code: String(line.item_code || "").trim(),
        item_name: String(line.item_name || line.item_code || "").trim(),
        category: String(line.category || "").trim(),
        quantity: toNumber(line.quantity),
        rate: toNumber(line.rate),
        line_value: toNumber(line.line_value),
      }));
      if (normalizedLines.length > 0) {
        const { error: lineError } = await admin.from("sales_order_items").insert(normalizedLines);
        if (lineError) throw lineError;
      }

      const totalQuantity = normalizedLines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
      const totalValue = normalizedLines.reduce((sum, line) => {
        const lineValue = Number(line.line_value);
        if (Number.isFinite(lineValue) && lineValue > 0) return sum + lineValue;
        const fallback = Number(line.quantity || 0) * Number(line.rate || 0);
        return sum + (Number.isFinite(fallback) ? fallback : 0);
      }, 0);
      const roundedTotal = Math.round(totalValue * 100) / 100;
      const { error: totalsError } = await admin
        .from("sales_orders")
        .update({
          total_items: normalizedLines.length,
          total_quantity: totalQuantity,
          total_value: roundedTotal,
          updated_at: nowIso,
        })
        .eq("id", orderId);
      if (totalsError) throw totalsError;

      await writeOrderPricingMeta(admin, orderId, {
        paymentType: pricingContext.paymentType,
        pricingRegion: pricedCatalog.region,
        pricingType: pricingContext.pricingType,
        refreshedAt: nowIso,
        refreshedBy: user.id,
      });

      const changeSet = buildChangeSet(
        existingLines,
        normalizedLines.map((line) => ({
          item_code: line.item_code,
          item_name: line.item_name,
          quantity: line.quantity,
          rate: line.rate,
        })),
      );
      const updatedHistory = await appendOrderHistory(admin, {
        orderId,
        customerCode: order.customer_code,
        userId: user.id,
        action: "UPDATED_PRICING",
        previousStatus: order.status,
        nextStatus: order.status,
        changes: changeSet,
        changedAt: nowIso,
        paymentType: pricingContext.paymentType,
        pricingRegion: pricedCatalog.region,
        pricingType: pricingContext.pricingType,
      });
      const summary = summarizePricingRefreshChanges(changeSet);

      return NextResponse.json({
        success: true,
        action,
        orderId,
        orderNumber: order.order_number,
        totalValue: roundedTotal,
        previousTotalValue: Number(order.total_value || 0),
        changedLineCount: summary.changedLineCount,
        unchanged: summary.unchanged,
        lines: normalizedLines,
        history: updatedHistory,
        pricing: {
          paymentType: pricingContext.paymentType,
          pricingRegion: pricedCatalog.region,
          pricingType: pricingContext.pricingType,
        },
      });
    }

    if (action === "delete_draft") {
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const user = await getAuthUser(admin, authHeader.replace("Bearer ", ""));
      const orderId = Number(body?.orderId);
      if (!Number.isFinite(orderId) || orderId <= 0) {
        return NextResponse.json({ success: false, error: "Order id is required." }, { status: 400 });
      }

      const order = await ensureOrderAccess(admin, orderId, user.id);
      if (String(order.status || "").toUpperCase() !== "DRAFT") {
        return NextResponse.json({
          success: false,
          error: "Only draft orders can be deleted.",
        }, { status: 400 });
      }

      const nowIso = new Date().toISOString();
      const { data: cancelledOrder, error: cancelError } = await admin
        .from("sales_orders")
        .update({
          status: "CANCELLED",
          updated_at: nowIso,
        })
        .eq("id", orderId)
        .eq("status", "DRAFT")
        .select("id,order_number,customer_code,status")
        .maybeSingle();
      if (cancelError) throw cancelError;
      if (!cancelledOrder) {
        return NextResponse.json({
          success: false,
          error: "Draft was already submitted or deleted.",
        }, { status: 409 });
      }

      const pricingMeta = await readOrderPricingMeta(admin, orderId);
      const history = await appendOrderHistory(admin, {
        orderId,
        customerCode: cancelledOrder.customer_code || order.customer_code,
        userId: user.id,
        action: "DELETED_DRAFT",
        previousStatus: "DRAFT",
        nextStatus: "CANCELLED",
        changes: [],
        changedAt: nowIso,
        paymentType: pricingMeta?.paymentType,
        pricingRegion: pricingMeta?.pricingRegion,
        pricingType: pricingMeta?.pricingType,
      });

      return NextResponse.json({
        success: true,
        action,
        orderId,
        orderNumber: cancelledOrder.order_number || null,
        customerCode: cancelledOrder.customer_code || order.customer_code,
        status: "CANCELLED",
        history,
      });
    }

    const customerCode = String(body?.customerCode || "").trim();
    const customerName = String(body?.customerName || "").trim();
    const customerSalesmanCode = String(body?.customerSalesmanCode || "").trim();
    const requestedPaymentType = normalizePaymentType(body?.paymentType);
    const requestedPricingRegion = normalizePricingRegion(body?.pricingRegion);
    if (body?.pricingType != null && !["wholesale", "retail"].includes(body.pricingType)) {
      return NextResponse.json({ success: false, error: "Invalid pricing type." }, { status: 400 });
    }
    const requestedPricingType = normalizePricingType(body?.pricingType);
    const lines = Array.isArray(body?.lines) ? body.lines : [];
    const location = body?.location || null;
    const capturedAt = String(body?.capturedAt || new Date().toISOString());
    const capturePlatform = normalizeGpsCapturePlatform(body?.platform);
    const loadedOrderStatus = String(body?.loadedOrderStatus || "DRAFT").trim().toUpperCase();
    const requestedOrderId = body?.orderId ? Number(body.orderId) : null;
    const requestId = String(body?.requestId || "").trim();
    if (requestId && !/^[0-9a-f-]{36}$/i.test(requestId)) {
      return NextResponse.json({ success: false, error: "Invalid order request id." }, { status: 400 });
    }
    const clientOrderNumber = String(body?.orderNumber || body?.order_number || "").trim();
    const creditApprovalRequired = Boolean(body?.creditApprovalRequired);

    if (!customerCode) {
      return NextResponse.json({ success: false, error: "Customer is required." }, { status: 400 });
    }
    if (lines.length === 0) {
      return NextResponse.json({ success: false, error: "Add at least one item before saving the order." }, { status: 400 });
    }

    const latitude = Number(location?.latitude);
    const longitude = Number(location?.longitude);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let user = null;
    if (cronRecovery) {
      const { data, error } = await admin.auth.admin.getUserById(recoverUserId);
      if (error || !data?.user) {
        return NextResponse.json({ success: false, error: "Recovery user was not found." }, { status: 404 });
      }
      user = data.user;
    } else {
      user = await getAuthUser(admin, authHeader.replace("Bearer ", ""));
    }
    recoveryAdmin = admin;
    recoveryUserId = user.id;
    recoveryBody = body;
    if (isRecoverableSalesOrderAction(action)) {
      await storeFailedSalesOrderSync(admin, {
        userId: user.id,
        body,
        lastError: cronRecovery ? "Recovery in progress" : "Save started",
        source: cronRecovery ? "recovery" : "sales_orders",
      }).catch(() => null);
    }
    let replayOrder = null;
    if (requestId) {
      const { data, error } = await admin.from("sales_orders")
        .select("id,order_number,status,customer_code")
        .eq("request_id", requestId)
        .eq("created_by", user.id)
        .maybeSingle();
      if (error) throw error;
      replayOrder = data;
      const replayCustomerCode = replayOrder
        ? await resolvePersistedCustomerCode(admin, customerCode)
        : customerCode;
      if (
        replayOrder
        && replayOrder.customer_code !== customerCode
        && replayOrder.customer_code !== replayCustomerCode
      ) {
        return NextResponse.json({ success: false, error: "Order request belongs to another customer." }, { status: 409 });
      }
      if (replayOrder?.status === "SUBMITTED") {
        await clearFailedSalesOrderSync(admin, {
          userId: user.id,
          requestId,
          orderNumber: replayOrder.order_number,
        }).catch(() => null);
        return NextResponse.json({ success: true, orderId: replayOrder.id,
          orderNumber: replayOrder.order_number, status: replayOrder.status, action });
      }
    }
    const userMetadata = user.user_metadata || user.app_metadata || {};
    const scope = await resolveSalesScopeForUserId(admin, user.id);

    const { data: blockOverrideRow, error: blockOverrideError } = await admin
      .from("system_settings")
      .select("setting_value")
      .eq("setting_key", orderBlockOverrideKey(customerCode))
      .maybeSingle();
    if (blockOverrideError) throw blockOverrideError;

    const isQuotation = action === "save_quotation";
    if (isQuotation && (replayOrder || requestedOrderId)) {
      const target = replayOrder || await ensureOrderAccess(admin, requestedOrderId, user.id);
      if (String(target.status || "").toUpperCase() !== "DRAFT") {
        return NextResponse.json({
          success: false,
          error: "Only a new order or a draft can be saved as a quotation.",
        }, { status: 409 });
      }
    }

    if (action === "submit" || action === "save_draft" || isQuotation) {
      const avgDays = cronRecovery
        ? { avgDaysToPay: null, avgDaysToPay6m: null, outstandingTotal: null }
        : await resolveTrustedAvgDaysToPayForCustomer({
          request,
          authHeader,
          customerCode,
          customerName,
        });
      const blockStatus = resolveOrderSubmissionBlockStatus({
        ...avgDays,
        override: parseOrderBlockOverride(blockOverrideRow?.setting_value),
        // The quotation rule looks at the customer block itself, which a cash order would lift.
        paymentType: isQuotation ? "credit" : requestedPaymentType,
      });
      if (isQuotation) {
        let lateCashQuotation = false;
        if (blockStatus.blocked && !isZeroOutstandingTotal(avgDays.outstandingTotal)) {
          try {
            const lateCash = await loadLateCashOrderBlockForCustomer(admin, {
              customerCode,
              customerName,
            });
            lateCashQuotation = lateCash?.blocked === true;
          } catch {
            lateCashQuotation = false;
          }
        }
        if (blockStatus.blocked && !isZeroOutstandingTotal(avgDays.outstandingTotal) && !lateCashQuotation) {
          return NextResponse.json({
            success: false,
            error: quotationBlockedByOutstandingMessage(avgDays.outstandingTotal),
          }, { status: 400 });
        }
      } else if (blockStatus.blocked) {
        return NextResponse.json({
          success: false,
          error: blockedByAvgDaysMessage({
            threshold: blockStatus.threshold,
            avgDaysToPay: blockStatus.avgDaysToPay,
          }),
        }, { status: 400 });
      }
    }

    if ((action === "submit" || action === "save_draft") && requestedPaymentType === "cash") {
      let lateCash;
      try {
        lateCash = await loadLateCashOrderBlockForCustomer(admin, {
          customerCode,
          customerName,
        });
      } catch (error) {
        return NextResponse.json({
          success: false,
          error: error?.message || "Unable to check this customer's cash payment history.",
        }, { status: 400 });
      }
      if (isCashOrderBlockedByLatePayment(lateCash, requestedPaymentType)) {
        return NextResponse.json({
          success: false,
          code: "LATE_CASH_ORDER_BLOCKED",
          error: lateCashOrderBlockMessage(lateCash, "en"),
          lateCash,
        }, { status: 400 });
      }
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,preferred_language")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) throw profileError;

    // Draft-only stale-customer block: blocks final submit only (save_draft / save_quotation stay allowed).
    if (action === "submit") {
      const staleBlock = await evaluateSalesmanStaleOrderSubmitBlock(admin, {
        userId: user.id,
        profile,
      });
      if (staleBlock.blocked) {
        await clearFailedSalesOrderSync(admin, {
          userId: user.id,
          requestId,
          orderNumber: clientOrderNumber,
        }).catch(() => null);
        return NextResponse.json({
          success: false,
          code: STALE_ORDER_SUBMIT_BLOCK_ERROR_CODE,
          error: formatStaleCustomerBlockError({
            remainingCount: staleBlock.remainingCount,
            staleCustomers: staleBlock.staleCustomers,
            language: profile?.preferred_language === "ar" ? "ar" : "en",
          }),
          staleBlock,
        }, { status: 400 });
      }
    }

    // Ownership is always the person making the order, not the customer master salesman.
    const orderMaker = resolveOrderMakerFromProfile(profile);
    const salesmanCode = orderMaker.salesmanCode || String(scope.currentSalesmanCode || "").trim();
    const salesmanName = orderMaker.salesmanName || salesmanCode;
    if (!salesmanCode) {
      return NextResponse.json({
        success: false,
        error: "Your profile is missing a salesman code. Ask admin to set it before placing orders.",
      }, { status: 400 });
    }

    const requireGps = shouldRequireTransactionGps(profile?.role);
    if (requireGps && (!Number.isFinite(latitude) || !Number.isFinite(longitude))) {
      return NextResponse.json({ success: false, error: GPS_REQUIRED_ERROR }, { status: 400 });
    }

    const pricingSalesmanCode = customerSalesmanCode || salesmanCode;
    const catalog = await loadCachedPricingCatalog(admin);
    if (requestedPricingType === "retail" &&
        !Object.values(catalog.retailRegionPriceMaps || {}).some((map) => Object.keys(map).length > 0)) {
      catalog.retailRegionPriceMaps = await loadRetailPriceMaps();
    }
    const pricedCatalog = resolveCatalogForOrder(catalog, {
      selectedRegion: requestedPricingRegion,
      currentUserRegion: userMetadata.pricing_region,
      currentUserRegions: userMetadata.pricing_regions,
      customerSalesmanCode: pricingSalesmanCode,
      pricingRegionBySalesmanCode: pricingSalesmanCode
        ? { [String(pricingSalesmanCode).trim().toUpperCase()]: requestedPricingRegion || userMetadata.pricing_region }
        : {},
      paymentType: requestedPaymentType,
      pricingType: requestedPricingType,
    });
    const pricedLines = priceOrderLines(lines, pricedCatalog);

    const controlCustomerCode = await resolvePersistedCustomerCode(admin, customerCode);
    const quantityControlCheck = await assertOrderQuantityControls({
      admin,
      customerCode: controlCustomerCode,
      lines: pricedLines,
      excludeOrderId: replayOrder?.id || requestedOrderId,
    });
    if (!quantityControlCheck.ok) {
      return NextResponse.json({
        success: false,
        error: quantityControlCheck.error,
        quantityControlViolations: quantityControlCheck.violations,
      }, { status: 400 });
    }

    const stockCheck = await assertOrderLinesWithinEodStockServer({
      admin,
      lines: pricedLines,
      role: profile?.role,
    });
    if (!stockCheck.ok) {
      return NextResponse.json({
        success: false,
        error: stockCheck.error,
        stockViolations: stockCheck.violations,
      }, { status: 400 });
    }

    const { orderId, orderNumber, customerCode: persistedCustomerCode, changeSet, nowIso } = await persistDraftOrder(admin, {
      userId: user.id,
      orderId: replayOrder?.id || requestedOrderId,
      requestId,
      customerCode,
      customerName,
      salesmanCode,
      salesmanName,
      lines: pricedLines,
      capturedAt,
      clientOrderNumber,
    });
    const historyCustomerCode = persistedCustomerCode || customerCode;

    await writeOrderPricingMeta(admin, orderId, {
      paymentType: requestedPaymentType,
      pricingRegion: pricedCatalog.region,
      pricingType: requestedPricingType,
    });

    if (isQuotation) {
      await markOrderAsQuotationOnly(admin, orderId, { userId: user.id, capturedAt });
    } else if (replayOrder || requestedOrderId) {
      await releaseQuotationOnlyOrder(admin, orderId);
    }

    const isNewOrder = !requestedOrderId;
    const draftHistoryAction = isQuotation
      ? "SAVED_QUOTATION"
      : (isNewOrder ? "CREATED_ORDER" : "EDITED_ORDER");

    let history = await appendOrderHistory(admin, {
      orderId,
      customerCode: historyCustomerCode,
      userId: user.id,
      action: draftHistoryAction,
      previousStatus: loadedOrderStatus || "DRAFT",
      nextStatus: loadedOrderStatus || "DRAFT",
      changes: changeSet,
      changedAt: nowIso,
      paymentType: requestedPaymentType,
      pricingRegion: pricedCatalog.region,
      pricingType: requestedPricingType,
    });

    if (action !== "submit" && requireGps && hasGpsCoordinates(location)) {
      await insertGpsActivityLog(
        admin,
        user.id,
        isNewOrder ? "ORDER_DRAFT" : "ORDER_EDITED",
        location,
        {
          order_id: orderId,
          customer_code: historyCustomerCode,
          customer_name: customerName,
          platform: capturePlatform,
        },
      );
    }

    let status = "DRAFT";

    if (action === "submit") {
      const { error: submitError } = await admin
        .from("sales_orders")
        .update({
          status: "SUBMITTED",
          submitted_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", orderId);

      if (submitError) throw submitError;

      history = await appendOrderHistory(admin, {
        orderId,
        customerCode: historyCustomerCode,
        userId: user.id,
        action: "SUBMITTED_ORDER",
        previousStatus: loadedOrderStatus || "DRAFT",
        nextStatus: "SUBMITTED",
        changes: [],
        changedAt: nowIso,
        paymentType: requestedPaymentType,
        pricingRegion: pricedCatalog.region,
        pricingType: requestedPricingType,
      });

      if (requireGps && hasGpsCoordinates(location)) {
        await insertGpsActivityLog(admin, user.id, "ORDER_SUBMITTED", location, {
          order_id: orderId,
          customer_code: historyCustomerCode,
          platform: capturePlatform,
        });
      }

      // Queue for approval when required; otherwise wait for invoice creation.
      await markOrderInvoiceQueueStatus(
        admin,
        orderId,
        user.id,
        creditApprovalRequired
          ? ORDER_STATUS_PENDING_APPROVAL
          : ORDER_STATUS_PENDING_INVOICE_CREATION,
      );

      status = "SUBMITTED";
    }

    queueTransactionBossAlerts(admin, {
      actorUserId: user.id,
      transactionType: action === "submit"
        ? "ORDER_SUBMITTED"
        : (isNewOrder ? "ORDER_DRAFT" : "ORDER_EDITED"),
      referenceKey: action === "submit"
        ? `order:${orderId}:submit`
        : (isNewOrder ? `order:${orderId}:draft` : `order:${orderId}:edit:${nowIso}`),
      details: {
        customerCode: historyCustomerCode,
        customerName,
        referenceId: orderId,
        isQuotation,
      },
    });

    await clearFailedSalesOrderSync(recoveryAdmin, {
      userId: recoveryUserId,
      requestId,
      orderNumber,
    }).catch(() => null);

    return NextResponse.json({
      success: true,
      orderId,
      orderNumber,
      customerCode: historyCustomerCode,
      status,
      history,
      action,
    });
  } catch (error) {
    if (recoveryAdmin && recoveryUserId && recoveryBody) {
      await storeFailedSalesOrderSync(recoveryAdmin, {
        userId: recoveryUserId,
        body: recoveryBody,
        lastError: error.message || "Unable to save order.",
        source: "sales_orders",
      }).catch(() => null);
    }
    return NextResponse.json({
      success: false,
      error: error.message || "Unable to save order.",
    }, { status: error.status || 500 });
  }
}
