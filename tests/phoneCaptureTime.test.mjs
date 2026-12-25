import test from "node:test";
import assert from "node:assert/strict";

import {
  capturedAtFromCollectionSummary,
  resolveCollectionVisitSavedAt,
} from "../app/lib/phoneCaptureTime.js";

const NOW = new Date("2026-12-20T11:45:00.000Z"); // 14:45 KSA

test("resolveCollectionVisitSavedAt keeps the phone capture time", () => {
  assert.equal(
    resolveCollectionVisitSavedAt({
      capturedAt: "2026-12-20T10:41:00.000Z",
      now: NOW,
    }),
    "2026-12-20T10:41:00.000Z",
  );
});

test("resolveCollectionVisitSavedAt recovers the WhatsApp visit minute when capturedAt is missing", () => {
  assert.equal(
    capturedAtFromCollectionSummary("Visit date/time: 20/12/2026, 13:41\nOutcome: Responsible not available"),
    "2026-12-20T10:41:00.000Z",
  );
  assert.equal(
    resolveCollectionVisitSavedAt({
      summaryText: "Customer: 1545\nVisit date/time: 20/12/2026, 13:41\n",
      now: NOW,
    }),
    "2026-12-20T10:41:00.000Z",
  );
});

test("resolveCollectionVisitSavedAt ignores a future or stale capture time", () => {
  assert.equal(
    resolveCollectionVisitSavedAt({
      capturedAt: "2026-12-20T12:00:00.000Z",
      now: NOW,
    }),
    NOW.toISOString(),
  );
  assert.equal(
    resolveCollectionVisitSavedAt({
      capturedAt: "2026-11-01T10:41:00.000Z",
      now: NOW,
    }),
    NOW.toISOString(),
  );
});
