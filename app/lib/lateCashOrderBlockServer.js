import { buildCustomerHistoryCodeCandidates } from "./customerHistoryLookup.js";
import { buildPaymentSettlementLedger } from "./paymentBehavior.js";
import {
  RECEIPT_DATASET_KEY,
  findReceiptsForCustomer,
  normalizeReceiptDataset,
} from "./receiptRegister.js";
import { evaluateLateCashOrderBlock } from "./lateCashOrderBlock.js";
import { getKsaDateString } from "./workdayActivity.js";

const HISTORY_ROW_SELECT = "id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,item_code,item_name,category,quantity,sales_amount,rate";
const PAGE_SIZE = 1000;
const HISTORY_LIMIT = 30000;

function parseSetting(value) {
  let current = value;
  for (let attempt = 0; attempt < 2 && typeof current === "string"; attempt += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      break;
    }
  }
  return current;
}

async function loadCustomerSalesRows(admin, customerCode) {
  const candidates = buildCustomerHistoryCodeCandidates(customerCode);
  for (const code of candidates) {
    const rows = [];
    while (rows.length < HISTORY_LIMIT) {
      const from = rows.length;
      const { data, error } = await admin
        .from("active_sales")
        .select(HISTORY_ROW_SELECT)
        .eq("customer_code", code)
        .order("transaction_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, Math.min(from + PAGE_SIZE, HISTORY_LIMIT) - 1);
      if (error) throw error;
      const page = Array.isArray(data) ? data : [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    if (rows.length) return rows;
  }
  return [];
}

async function loadCustomerReceipts(admin, customerCode, customerName = "") {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  const dataset = normalizeReceiptDataset(parseSetting(data?.setting_value));
  return findReceiptsForCustomer(dataset, customerCode, customerName);
}

export async function loadLateCashOrderBlockForCustomer(admin, {
  customerCode,
  customerName = "",
  todayKsa = getKsaDateString(),
} = {}) {
  const code = String(customerCode || "").trim();
  if (!admin || !code) {
    throw new Error("Unable to check this customer's cash payment history.");
  }

  const [transactions, receipts] = await Promise.all([
    loadCustomerSalesRows(admin, code),
    loadCustomerReceipts(admin, code, customerName),
  ]);
  const settlement = buildPaymentSettlementLedger({
    transactions,
    receipts,
    todayIso: todayKsa,
  });
  return evaluateLateCashOrderBlock({
    invoices: settlement?.invoices || [],
    todayKsa,
  });
}
