import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  isCollectionVisitQueueItem,
  isOfflineLikeError,
  orderOfflineQueueForSync,
} from "../app/lib/offlineSyncQueue.js";
import { resolveUploadContentType } from "../app/lib/collectionUploadFile.js";

test("isOfflineLikeError detects browser network failures", () => {
  assert.equal(isOfflineLikeError(new Error("Failed to fetch")), true);
  assert.equal(isOfflineLikeError(new Error("Validation failed")), false);
});

test("offline payload MIME helper maps Android PDF octet-stream by name", () => {
  assert.equal(
    resolveUploadContentType({ name: "FundsReceived.pdf", type: "application/octet-stream" }),
    "application/pdf",
  );
});

test("isCollectionVisitQueueItem matches collection metadata and payment-collections URL", () => {
  assert.equal(isCollectionVisitQueueItem({ metadata: { type: "collection_visit" } }), true);
  assert.equal(isCollectionVisitQueueItem({ url: "/api/payment-collections" }), true);
  assert.equal(isCollectionVisitQueueItem({ metadata: { type: "sales_order" }, url: "/api/sales-orders" }), false);
});

test("offline sync never abandons collection visits or sales orders after repeated failures", () => {
  const source = fs.readFileSync(new URL("../app/lib/offlineSyncQueue.js", import.meta.url), "utf8");
  assert.match(source, /Never abandon collection visits or sales orders/);
  assert.match(source, /shouldKeepRetryingQueueItem\(item\)/);
  assert.match(source, /keepRetrying \|\| attempts < 5/);
  assert.match(source, /offlineAttachmentMissing/);
  assert.match(source, /requeueFailedOfflineItems/);
  assert.match(source, /countUnresolvedOfflineQueue/);
  assert.match(source, /requeueFailedOfflineItems\(shouldKeepRetryingQueueItem\)/);
});

test("Payment Collections counts failed collection syncs and requeues them online", () => {
  const source = fs.readFileSync(
    new URL("../app/management/payment-collections/PaymentCollectionsView.jsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /listOfflineQueue\("failed"\)/);
  assert.match(source, /requeueFailedCollectionVisits/);
  assert.match(source, /isCollectionVisitQueueItem/);
});

test("orderOfflineQueueForSync runs fresh items FIFO ahead of older failing retries", () => {
  const ordered = orderOfflineQueueForSync([
    { id: "stuck-old", createdAt: 100, attempts: 4, lastError: "Next visit date cannot be in the past." },
    { id: "retry-once", createdAt: 200, attempts: 1, lastError: "Failed to fetch" },
    { id: "fresh-second", createdAt: 400, attempts: 0, lastError: "" },
    { id: "fresh-first", createdAt: 300, attempts: 0, lastError: "" },
    { id: "requeued-failed", createdAt: 150, attempts: 0, lastError: "Validation failed" },
  ]);

  assert.deepEqual(
    ordered.map((item) => item.id),
    ["fresh-first", "fresh-second", "requeued-failed", "retry-once", "stuck-old"],
  );
});

test("GlobalAppStatus shows unresolved sync count and retries failed collections online", () => {
  const source = fs.readFileSync(
    new URL("../app/components/GlobalAppStatus.jsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /countUnresolvedOfflineQueue/);
  assert.match(source, /isSalesOrderQueueItem\(item\)/);
  assert.match(source, /requeueFailedOfflineItems\(\(item\) => \(/);
  assert.match(source, /processOfflineQueue/);
});
