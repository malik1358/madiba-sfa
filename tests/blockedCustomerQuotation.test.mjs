import test from "node:test";
import assert from "node:assert/strict";

import {
  canSaveBlockedCustomerQuotation,
  isZeroOutstandingTotal,
  quotationBlockedByOutstandingMessage,
  resolveOrderBlockStatus,
} from "../app/lib/customerOrderBlock.js";
import { resolveTrustedAvgDaysToPayForCustomer } from "../app/lib/customerOrderBlockServer.js";
import { sanitizeSalesOrderSyncPayload } from "../app/lib/failedSalesOrderSync.js";
import {
  buildQuotationOnlyMeta,
  clearQuotationOnlyMeta,
  displayOrderStatus,
  isOrderQuotationMeta,
  resolveOrderQuotationMeta,
} from "../app/lib/orderQuotation.js";
import { queuedSalesOrderToRow } from "../app/lib/queuedSalesOrders.js";
import { buildTransactionAlertMessage } from "../app/lib/transactionBossAlerts.js";

const blocked = resolveOrderBlockStatus({ avgDaysToPay: 140 });
const allowed = resolveOrderBlockStatus({ avgDaysToPay: 40 });
const now = new Date("2026-12-30T09:00:00.000Z");

test("quotation is offered only to a blocked customer with zero outstanding", () => {
  assert.equal(canSaveBlockedCustomerQuotation({ blockStatus: blocked, outstandingTotal: 0 }), true);
  assert.equal(canSaveBlockedCustomerQuotation({ blockStatus: blocked, outstandingTotal: 250 }), false);
  assert.equal(canSaveBlockedCustomerQuotation({ blockStatus: allowed, outstandingTotal: 0 }), false);
  assert.equal(canSaveBlockedCustomerQuotation({ blockStatus: null, outstandingTotal: 0 }), false);
});

test("an unknown outstanding is never treated as zero", () => {
  assert.equal(isZeroOutstandingTotal(null), false);
  assert.equal(isZeroOutstandingTotal(undefined), false);
  assert.equal(isZeroOutstandingTotal(0.49), true);
  assert.equal(isZeroOutstandingTotal(0.5), false);
  assert.match(quotationBlockedByOutstandingMessage(null), /Unable to confirm/);
  assert.match(quotationBlockedByOutstandingMessage(1250), /1,250 outstanding/);
});

test("quotation-only rows show as QUOTATION and become normal orders when released", () => {
  const meta = buildQuotationOnlyMeta({ orderId: "9" }, { userId: "u1", now });
  assert.equal(meta.quotationOnly, true);
  assert.equal(meta.status, undefined);
  assert.equal(displayOrderStatus({ id: 9, status: "DRAFT" }, meta), "QUOTATION");
  assert.equal(displayOrderStatus({ id: 9, status: "SUBMITTED" }, meta), "SUBMITTED");
  assert.equal(displayOrderStatus({ id: 9, status: "DRAFT" }, { orderId: "9" }), "DRAFT");
  assert.equal(displayOrderStatus(null, null), "-");

  const released = clearQuotationOnlyMeta(meta);
  assert.equal(released.orderId, "9");
  assert.equal(isOrderQuotationMeta(released), false);
  assert.equal(displayOrderStatus({ id: 9, status: "DRAFT" }, released), "DRAFT");
});

test("a quotation waiting on the phone is a quotation, not a submitted order", () => {
  const row = queuedSalesOrderToRow({
    id: "e6506fa4-bb8a-4f21",
    createdAt: now.getTime(),
    metadata: { type: "sales_order", action: "save_quotation" },
    jsonBody: { action: "save_quotation", customerCode: "1001", lines: [{ item_code: "A", quantity: 1 }] },
  });
  assert.equal(row.status, "DRAFT");
  assert.equal(displayOrderStatus(row), "QUOTATION");
  assert.equal(resolveOrderQuotationMeta(row).quotationIssueDate, "2026-12-30");
});

test("failed-save recovery keeps the quotation action", () => {
  const payload = sanitizeSalesOrderSyncPayload({
    action: "save_quotation",
    customerCode: "1001",
    lines: [{ item_code: "A004075", quantity: 1, rate: 10 }],
  });
  assert.equal(payload.action, "save_quotation");
});

test("bosses are told it is a quotation", () => {
  const message = buildTransactionAlertMessage({
    transactionType: "ORDER_DRAFT",
    actorName: "Osama",
    details: { customerName: "Test", isQuotation: true },
  });
  assert.equal(message.title, "Quotation saved");
});

async function loadTrusted(outstandingResponse) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).includes("/api/outstanding")
    ? outstandingResponse()
    : Response.json({
      success: true,
      transactions: [{
        transaction_date: "2026-01-05",
        voucher_number: "INV-1",
        voucher_type: "Sales",
        item_code: "A1",
        quantity: 1,
        sales_amount: 1000,
      }],
      receipts: [],
    }));
  try {
    return await resolveTrustedAvgDaysToPayForCustomer({
      request: { url: "http://localhost/api/sales-orders" },
      authHeader: "Bearer x",
      customerCode: "1001",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("server outstanding counts open invoices and is unknown when it cannot be read", async () => {
  const open = await loadTrusted(() => Response.json({ success: true, customer: null, customerInvoices: [] }));
  assert.ok(open.outstandingTotal >= 1000);
  const failed = await loadTrusted(() => Response.json({ success: false }, { status: 500 }));
  assert.equal(failed.outstandingTotal, null);
});
