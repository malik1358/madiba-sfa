import test from "node:test";
import assert from "node:assert/strict";
import { resolveOrderSavedAtIso } from "../app/lib/salesOrderSavedAt.js";

test("submitted orders prefer submitted_at over draft created_at", () => {
  assert.equal(
    resolveOrderSavedAtIso({
      status: "SUBMITTED",
      created_at: "2026-11-10T08:03:00.000Z",
      updated_at: "2026-11-10T08:03:00.000Z",
      submitted_at: "2026-12-15T07:20:00.000Z",
    }),
    "2026-12-15T07:20:00.000Z",
  );
});

test("submitted without submitted_at falls back to updated_at before created_at", () => {
  assert.equal(
    resolveOrderSavedAtIso({
      status: "SUBMITTED",
      created_at: "2026-11-10T08:03:00.000Z",
      updated_at: "2026-12-14T07:12:00.000Z",
    }),
    "2026-12-14T07:12:00.000Z",
  );
});

test("drafts prefer last updated_at (last draft save) over created_at", () => {
  assert.equal(
    resolveOrderSavedAtIso({
      status: "DRAFT",
      created_at: "2026-11-10T08:03:00.000Z",
      updated_at: "2026-12-15T07:00:00.000Z",
    }),
    "2026-12-15T07:00:00.000Z",
  );
});

test("submitted_at alone is enough even when status is missing", () => {
  assert.equal(
    resolveOrderSavedAtIso({
      submitted_at: "2026-12-15T07:20:00.000Z",
      created_at: "2026-11-10T08:03:00.000Z",
    }),
    "2026-12-15T07:20:00.000Z",
  );
});
