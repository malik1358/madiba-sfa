import test from "node:test";
import assert from "node:assert/strict";

import {
  planCollectionCaptureTimeCorrection,
  planCollectionCaptureTimeCorrections,
} from "../app/lib/collectionCaptureTimeCorrection.js";

test("planCollectionCaptureTimeCorrection restores a delayed upload for any employee", () => {
  const plan = planCollectionCaptureTimeCorrection({
    id: 11,
    created_by: "user-salesman",
    customer_code: "1545",
    saved_at: "2026-12-20T11:45:10.000Z",
    summary_text: "Visit date/time: 20/12/2026, 13:41\nOutcome: Responsible not available",
  });
  assert.equal(plan.capturedAt, "2026-12-20T10:41:00.000Z");
  assert.equal(plan.delayMinutes, 64);
  assert.equal(plan.capturedDate, "2026-12-20");
});

test("planCollectionCaptureTimeCorrection leaves a prompt upload unchanged", () => {
  assert.equal(planCollectionCaptureTimeCorrection({
    id: 12,
    saved_at: "2026-12-20T10:41:40.000Z",
    summary_text: "Visit date/time: 20/12/2026, 13:41",
  }), null);
});

test("planCollectionCaptureTimeCorrections keeps every delayed employee row", () => {
  const plans = planCollectionCaptureTimeCorrections([
    {
      id: 1,
      created_by: "collector",
      saved_at: "2026-12-20T11:45:00.000Z",
      summary_text: "Visit date/time: 20/12/2026, 13:41",
    },
    {
      id: 2,
      created_by: "salesman",
      saved_at: "2026-12-20T12:17:00.000Z",
      summary_text: "Visit date/time: 20/12/2026, 14:45",
    },
    {
      id: 3,
      created_by: "salesman",
      saved_at: "2026-12-20T08:00:20.000Z",
      summary_text: "Visit date/time: 20/12/2026, 11:00",
    },
  ]);
  assert.deepEqual(plans.map((plan) => plan.id), [1, 2]);
});
