import test from "node:test";
import assert from "node:assert/strict";

import {
  offlineSyncBadgeHref,
  offlineSyncBadgeText,
  summarizeOfflineQueueItems,
} from "../app/lib/offlineSyncBadge.js";

test("queue summary counts orders, collections, and other waiting rows", () => {
  const summary = summarizeOfflineQueueItems([
    { metadata: { type: "sales_order" }, url: "/api/sales-orders" },
    { url: "/api/payment-collections" },
    { url: "/api/visit-reports" },
  ]);
  assert.deepEqual(summary, { total: 3, orders: 1, collections: 1, other: 1 });
});

test("badge text names waiting orders in English and Arabic", () => {
  assert.equal(offlineSyncBadgeText({ total: 0 }, "en"), "");
  assert.equal(offlineSyncBadgeText({ total: 1, orders: 1 }, "en"), "1 order waiting to sync");
  assert.equal(offlineSyncBadgeText({ total: 3, orders: 3 }, "en"), "3 orders waiting to sync");
  assert.equal(offlineSyncBadgeText({ total: 2, collections: 2 }, "ar"), "2 زيارات تحصيل بانتظار المزامنة");
  assert.equal(offlineSyncBadgeText({ total: 3, orders: 1, collections: 1, other: 1 }, "en"), "3 items waiting to sync");
});

test("collectors open collections and salesmen open pending orders", () => {
  assert.equal(offlineSyncBadgeHref({ collector: true }), "/management/payment-collections");
  assert.equal(offlineSyncBadgeHref({ collector: false }), "/management/pending-orders");
});
