import { RECEIPT_DATASET_KEY } from "./receiptRegister.js";
import { pageActiveSales } from "./salesBiCubeServer.js";
import { isMissingSchemaColumn } from "./performanceKpis.js";
import { buildMisKsaSalesReport, resolveKsaSalesPeriod } from "./misKsaSales.js";
import { getKsaDateString } from "./workdayActivity.js";

const SALES_SELECTS = [
  "transaction_date,category,sales_amount,customer_code,customer_name,item_code,item_name,voucher_number,reference,voucher_type,salesman_code,salesman_name,quantity",
  "transaction_date,category,sales_amount,customer_code,customer_name,item_code,item_name,voucher_number,voucher_type,salesman_name",
  "transaction_date,category,sales_amount,customer_code,customer_name,voucher_number,voucher_type",
];

const ORDER_SELECTS = [
  "id,order_number,customer_code,customer_name,salesman_code,salesman_name,created_at,submitted_at,status,total_value",
  "id,order_number,customer_code,customer_name,salesman_code,salesman_name,created_at,status,total_value",
];

function parseSettingJsonValue(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

async function loadSalesRows(admin, { fromDate, toDate }) {
  let lastError = null;
  for (const select of SALES_SELECTS) {
    try {
      const rows = [];
      await pageActiveSales(admin, select, async (page) => {
        for (const row of page || []) {
          const day = String(row.transaction_date || "").slice(0, 10);
          if (!day || day < fromDate || day > toDate) continue;
          rows.push(row);
        }
      });
      return rows;
    } catch (error) {
      lastError = error;
      if (!isMissingSchemaColumn(error) && !/column/i.test(String(error?.message || ""))) throw error;
    }
  }
  throw lastError || new Error("Unable to load active_sales for KSA sales MIS");
}

async function loadReceiptRows(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  const payload = parseSettingJsonValue(data?.setting_value);
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.rows)) return payload.rows;
  if (Array.isArray(payload?.receipts)) return payload.receipts;
  return [];
}

async function loadSubmittedOrders(admin) {
  let lastError = null;
  for (const select of ORDER_SELECTS) {
    try {
      const rows = [];
      let from = 0;
      const pageSize = 1000;
      while (true) {
        const { data, error } = await admin
          .from("sales_orders")
          .select(select)
          .eq("status", "SUBMITTED")
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
        from += pageSize;
        if (from > 20000) break;
      }
      return rows;
    } catch (error) {
      lastError = error;
      if (!isMissingSchemaColumn(error) && !/column/i.test(String(error?.message || ""))) throw error;
    }
  }
  throw lastError || new Error("Unable to load sales orders for KSA sales MIS");
}

async function loadInvoiceMeta(admin, orderIds) {
  const map = new Map();
  const ids = [...new Set((orderIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", chunk.map((id) => `order_invoice_meta:${id}`));
    if (error) throw error;
    (data || []).forEach((row) => {
      const payload = parseSettingJsonValue(row.setting_value);
      const orderId = String(payload?.orderId || String(row.setting_key || "").replace(/^order_invoice_meta:/, "")).trim();
      if (orderId && payload) map.set(orderId, payload);
    });
  }
  return map;
}

export async function loadMisKsaSalesReport(admin, {
  period = "last-7",
  from = "",
  to = "",
  division = "",
  today = getKsaDateString(),
} = {}) {
  const window = resolveKsaSalesPeriod({ period, today, from, to });
  const [salesRows, receiptRows, orders] = await Promise.all([
    loadSalesRows(admin, { fromDate: window.historyFrom, toDate: window.dateTo }),
    loadReceiptRows(admin),
    loadSubmittedOrders(admin),
  ]);
  const invoiceMetaByOrderId = await loadInvoiceMeta(admin, orders.map((order) => order.id));
  return buildMisKsaSalesReport({
    salesRows,
    receiptRows,
    orders,
    invoiceMetaByOrderId,
    today,
    period: window.key,
    from: window.dateFrom,
    to: window.dateTo,
    division,
  });
}
