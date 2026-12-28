import test from "node:test";
import assert from "node:assert/strict";
import {
  NEXT_VISIT_PAST_ERROR,
  NEXT_VISIT_REQUIRED_ERROR,
  activeScheduledVisitDate,
  normalizeDateOnly,
  nextVisitDateInputValue,
  resolveMinNextVisitDateKey,
  validateNextVisitDate,
} from "../app/lib/nextVisitDate.js";

test("normalizeDateOnly keeps YYYY-MM-DD and strips time", () => {
  assert.equal(normalizeDateOnly("2026-08-25"), "2026-08-25");
  assert.equal(normalizeDateOnly("2026-08-25T10:00:00Z"), "2026-08-25");
  assert.equal(normalizeDateOnly(""), "");
  assert.equal(normalizeDateOnly("not-a-date"), "");
});

test("nextVisitDateInputValue clears overdue dates for new scheduling", () => {
  assert.equal(nextVisitDateInputValue("2026-08-25", "2026-09-05"), "");
  assert.equal(nextVisitDateInputValue("2026-09-05", "2026-09-05"), "2026-09-05");
  assert.equal(nextVisitDateInputValue("2026-09-10", "2026-09-05"), "2026-09-10");
});

test("activeScheduledVisitDate drops a schedule once a later visit is logged", () => {
  assert.equal(activeScheduledVisitDate("2026-08-25", "2026-09-05T08:00:00Z"), "");
  assert.equal(activeScheduledVisitDate("2026-08-25", "2026-08-25T08:00:00Z"), "");
  assert.equal(activeScheduledVisitDate("2026-09-10", "2026-09-05T08:00:00Z"), "2026-09-10");
  assert.equal(activeScheduledVisitDate("2026-08-25", "2026-08-20T08:00:00Z"), "2026-08-25");
  assert.equal(activeScheduledVisitDate("", "2026-09-05T08:00:00Z"), "");
});

test("validateNextVisitDate rejects past dates and empty when required", () => {
  assert.equal(validateNextVisitDate("2026-09-05", { todayKey: "2026-09-05" }), "2026-09-05");
  assert.equal(validateNextVisitDate("2026-09-06", { todayKey: "2026-09-05" }), "2026-09-06");
  assert.equal(validateNextVisitDate("", { todayKey: "2026-09-05" }), null);

  assert.throws(
    () => validateNextVisitDate("2026-08-25", { todayKey: "2026-09-05" }),
    (error) => error.message === NEXT_VISIT_PAST_ERROR,
  );
  assert.throws(
    () => validateNextVisitDate("", { required: true, todayKey: "2026-09-05" }),
    (error) => error.message === NEXT_VISIT_REQUIRED_ERROR,
  );
});

test("resolveMinNextVisitDateKey lets delayed offline saves validate against capture KSA day", () => {
  const now = new Date("2026-12-27T16:56:00Z"); // 2026-12-27 19:56 KSA
  // Visit captured on Dec 23 with nextVisitAt Dec 25 synced on Dec 27 -> allowed.
  const minForDelayed = resolveMinNextVisitDateKey("2026-12-23T14:45:00Z", now);
  assert.equal(minForDelayed, "2026-12-23");
  assert.equal(validateNextVisitDate("2026-12-25", { required: true, todayKey: minForDelayed }), "2026-12-25");
  // Date before its own capture day is still rejected.
  assert.throws(
    () => validateNextVisitDate("2026-12-22", { required: true, todayKey: minForDelayed }),
    (error) => error.message === NEXT_VISIT_PAST_ERROR,
  );
  // Missing, future, or >14-day-old timestamps fall back to today KSA.
  assert.equal(resolveMinNextVisitDateKey("", now), "2026-12-27");
  assert.equal(resolveMinNextVisitDateKey("2026-12-29T10:00:00Z", now), "2026-12-27");
  assert.equal(resolveMinNextVisitDateKey("2026-12-01T10:00:00Z", now), "2026-12-27");
});
