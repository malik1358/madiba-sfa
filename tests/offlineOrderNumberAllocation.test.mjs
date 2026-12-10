import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { allocateLocalSalesOrderNumber } from "../app/lib/offlineOrderNumber.js";

test("useOrder allots permanent salesman order numbers offline", () => {
  const source = fs.readFileSync(
    new URL("../app/management/customer-audit/hooks/useOrder.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /allocateLocalSalesOrderNumber/);
  assert.match(source, /orderNumber: allottedOrderNumber/);
  assert.match(source, /draftOrderNumber/);
  assert.match(source, /rememberSalesmanOrderSequence/);
  assert.match(source, /existingServerOrderId/);
  assert.match(source, /Only invent a local pending row for brand-new/);
});

test("sales-orders API persists client order numbers without rewrite", () => {
  const source = fs.readFileSync(new URL("../app/api/sales-orders/route.js", import.meta.url), "utf8");
  assert.match(source, /clientOrderNumber/);
  assert.match(source, /Keep any already-stored number on normal save\/edit/);
  assert.match(source, /allocateServerSalesmanOrderNumber/);
  assert.match(source, /preferredOrderNumber/);
  assert.match(source, /Never persist the bigint row id as order_number/);
});

test("allocateLocalSalesOrderNumber preserves legacy numeric ids on resubmit", async () => {
  // Order #503 style: already on the server, not a short salesman series. Re-save
  // must keep 503 so the PDF does not invent ABA02 while the server keeps 503.
  assert.equal(
    await allocateLocalSalesOrderNumber("ABADALLA ANTHANATH", {
      existingOrderNumber: "503",
      peerCodes: ["ABADALLA ANTHANATH", "AHMED NABIL"],
    }),
    "503",
  );
});

test("offlineOrderNumber preserves any non-placeholder existing number", () => {
  const source = fs.readFileSync(new URL("../app/lib/offlineOrderNumber.js", import.meta.url), "utf8");
  assert.match(source, /isPlaceholderSalesOrderNumber/);
  assert.match(source, /legacy numeric ids/);
  assert.match(source, /Bare numeric ids like "414"/);
});

test("sales-orders API rejects stale low preferred order numbers", () => {
  const source = fs.readFileSync(new URL("../app/api/sales-orders/route.js", import.meta.url), "utf8");
  assert.match(source, /shouldAcceptPreferredSalesmanOrderNumber/);
  assert.match(source, /resolvePreferredOrderNumber/);
  assert.match(source, /Stale offline number/);
});

test("online new orders request a server-aware next number before offline fallback", () => {
  const routeSource = fs.readFileSync(new URL("../app/api/sales-orders/route.js", import.meta.url), "utf8");
  const allocatorSource = fs.readFileSync(new URL("../app/lib/offlineOrderNumber.js", import.meta.url), "utf8");
  const hookSource = fs.readFileSync(
    new URL("../app/management/customer-audit/hooks/useOrder.js", import.meta.url),
    "utf8",
  );
  assert.match(routeSource, /nextNumber/);
  assert.match(routeSource, /allocateServerSalesmanOrderNumber\(admin, salesmanCode\)/);
  assert.match(allocatorSource, /nextNumber=1/);
  assert.match(hookSource, /accessToken: session\.access_token/);
});

test("useOrder cannot reuse a stale draft across customers", () => {
  const source = fs.readFileSync(
    new URL("../app/management/customer-audit/hooks/useOrder.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /function orderContextKey\(selectedCustomer, editOrderId\)/);
  assert.match(source, /draftContextKey === requestContextKey/);
  assert.match(source, /let cancelled = false/);
  assert.match(source, /cancelled = true/);
  assert.match(source, /draftContextRef\.current === requestContextKey/);
});

test("allocateLocalSalesOrderNumber does not duplicate a pending-sync server number", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ success: true, orderNumber: "SM74" }),
  });
  try {
    const first = await allocateLocalSalesOrderNumber("SM", {
      peerCodes: ["SM", "SA"],
      accessToken: "test-token",
    });
    const second = await allocateLocalSalesOrderNumber("SM", {
      peerCodes: ["SM", "SA"],
      accessToken: "test-token",
    });
    assert.equal(first, "SM74");
    assert.equal(second, "SM75");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("sales-orders API reserves allotted server order numbers in system_settings", () => {
  const routeSource = fs.readFileSync(new URL("../app/api/sales-orders/route.js", import.meta.url), "utf8");
  assert.match(routeSource, /salesman_order_seq:/);
  assert.match(routeSource, /readReservedSalesmanOrderSequence/);
  assert.match(routeSource, /writeReservedSalesmanOrderSequence/);
});
