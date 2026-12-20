import test from "node:test";
import assert from "node:assert/strict";

import {
  failedSalesOrderSyncKey,
  parseFailedSalesOrderSyncValue,
  sanitizeSalesOrderSyncPayload,
} from "../app/lib/failedSalesOrderSync.js";
import { normalizeHeartbeatPayload } from "../app/lib/unsyncedSalesOrders.js";

test("sanitizeSalesOrderSyncPayload keeps submit lines and drops empty carts", () => {
  const payload = sanitizeSalesOrderSyncPayload({
    action: "submit",
    customerCode: "PROSPECT-OFF-818ca84386104fdd",
    customerName: "musisat mawtin alkamaliaat",
    orderNumber: "be45",
    requestId: "a8abc946-3099-4f6a-851a-ae1417adb203",
    paymentType: "credit",
    pricingRegion: "riyadh",
    pricingType: "wholesale",
    location: { latitude: 24.60189, longitude: 46.724643 },
    lines: [{ item_code: "A004075", item_name: "THERMAL PAPER", quantity: 10, rate: 77, line_value: 770 }],
  });

  assert.equal(payload.orderNumber, "BE45");
  assert.equal(payload.lines.length, 1);
  assert.equal(payload.location.latitude, 24.60189);
  assert.equal(sanitizeSalesOrderSyncPayload({ action: "submit", customerCode: "1010", lines: [] }), null);
});

test("failedSalesOrderSyncKey prefers request id", () => {
  assert.equal(
    failedSalesOrderSyncKey({
      userId: "user-1",
      requestId: "a8abc946-3099-4f6a-851a-ae1417adb203",
      orderNumber: "BE45",
    }),
    "failed_sales_order_sync:user-1:a8abc946-3099-4f6a-851a-ae1417adb203",
  );
});

test("parseFailedSalesOrderSyncValue reads stored recovery JSON", () => {
  const parsed = parseFailedSalesOrderSyncValue(JSON.stringify({
    userId: "user-1",
    lastError: "Unable to validate customer payment average.",
    payload: {
      action: "submit",
      customerCode: "PROSPECT-OFF-abc",
      orderNumber: "BE45",
      lines: [{ item_code: "A004075", quantity: 1, rate: 10 }],
    },
  }));
  assert.equal(parsed.userId, "user-1");
  assert.equal(parsed.payload.orderNumber, "BE45");
});

test("normalizeHeartbeatPayload keeps a recoverable queued payload", () => {
  const payload = normalizeHeartbeatPayload({
    salesmanCode: "BELAL",
    pending: [{
      queueId: "queue-1",
      orderNumber: "BE45",
      customerCode: "PROSPECT-OFF-818ca84386104fdd",
      payload: {
        action: "submit",
        customerCode: "PROSPECT-OFF-818ca84386104fdd",
        orderNumber: "BE45",
        requestId: "a8abc946-3099-4f6a-851a-ae1417adb203",
        lines: [{ item_code: "A004075", quantity: 10, rate: 77 }],
      },
    }],
  }, { userId: "belal", nowMs: 1700001000000 });

  assert.equal(payload.pending[0].queueId, "queue-1");
  assert.equal(payload.pending[0].payload.orderNumber, "BE45");
  assert.equal(payload.pending[0].payload.lines[0].item_code, "A004075");
});
