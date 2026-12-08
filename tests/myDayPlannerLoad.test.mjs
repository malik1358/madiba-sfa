import test from "node:test";
import assert from "node:assert/strict";

import {
  applyLatestVisitFromLogRow,
  applySchedulesToVisitStatusRows,
  MY_DAY_VISIT_REPORT_LIMIT,
  parseVisitReportLatestSchedule,
  seedScheduleMapsFromLatestReports,
  visitReportLatestSettingKey,
  visitReportsSinceIso,
} from "../app/lib/myDayPlannerLoad.js";
import { mergePlannedVisitRows } from "../app/management/my-day/visitPriority.js";

test("visitReportsSinceIso looks back 120 days", () => {
  const since = visitReportsSinceIso(new Date("2026-09-09T12:00:00.000Z"));
  assert.equal(since, "2026-05-12T12:00:00.000Z");
});

test("applyLatestVisitFromLogRow keeps the newest visit and its next-visit date", () => {
  const latest = new Map();
  const nextVisit = new Map();
  const scheduleMeta = new Map();
  const getSortTimestamp = (value) => new Date(value).getTime();

  applyLatestVisitFromLogRow(latest, nextVisit, {
    user_id: "user-a",
    created_at: "2026-09-01T10:00:00.000Z",
    note: JSON.stringify({
      customer_code: "1234",
      captured_at: "2026-09-01T10:00:00.000Z",
      next_visit_at: "2026-09-10",
    }),
  }, getSortTimestamp, scheduleMeta);

  applyLatestVisitFromLogRow(latest, nextVisit, {
    user_id: "user-b",
    created_at: "2026-09-08T10:00:00.000Z",
    note: JSON.stringify({
      customer_code: "1234",
      captured_at: "2026-09-08T10:00:00.000Z",
      next_visit_at: "2026-09-20",
    }),
  }, getSortTimestamp, scheduleMeta);

  assert.equal(latest.get("1234"), "2026-09-08T10:00:00.000Z");
  assert.equal(nextVisit.get("1234"), "2026-09-20");
  assert.deepEqual(scheduleMeta.get("1234"), {
    scheduled_by_user_id: "user-b",
    scheduled_at: "2026-09-08T10:00:00.000Z",
    next_visit_at: "2026-09-20",
  });
  assert.equal(MY_DAY_VISIT_REPORT_LIMIT, 400);
});

test("applyLatestVisitFromLogRow clears a next-visit date already covered by a later visit", () => {
  const latest = new Map();
  const nextVisit = new Map();
  const scheduleMeta = new Map();
  const getSortTimestamp = (value) => new Date(value).getTime();

  applyLatestVisitFromLogRow(latest, nextVisit, {
    user_id: "user-c",
    created_at: "2026-09-05T10:00:00.000Z",
    note: JSON.stringify({
      customer_code: "1162C",
      captured_at: "2026-09-05T10:00:00.000Z",
      next_visit_at: "2026-08-25",
    }),
  }, getSortTimestamp, scheduleMeta);

  assert.equal(latest.get("1162C"), "2026-09-05T10:00:00.000Z");
  assert.equal(nextVisit.get("1162C"), null);
  assert.deepEqual(scheduleMeta.get("1162C"), {
    scheduled_by_user_id: "user-c",
    scheduled_at: "2026-09-05T10:00:00.000Z",
    next_visit_at: null,
  });
});

test("parseVisitReportLatestSchedule keeps an active next visit from visit_report_latest", () => {
  assert.equal(visitReportLatestSettingKey("1641"), "visit_report_latest:1641");

  const schedule = parseVisitReportLatestSchedule({
    customer_code: "1641",
    captured_at: "2026-12-05T09:51:51.692Z",
    next_visit_at: "2026-12-08",
    saved_by_user_id: "user-belal",
  });

  assert.deepEqual(schedule, {
    customer_code: "1641",
    latest_visit_report_at: "2026-12-05T09:51:51.692Z",
    next_visit_at: "2026-12-08",
    scheduled_by_user_id: "user-belal",
    scheduled_at: "2026-12-05T09:51:51.692Z",
  });
});

test("seedScheduleMapsFromLatestReports fills Planned Visits when activity-log scrape is empty", () => {
  const latest = new Map();
  const nextVisit = new Map();
  const scheduleMeta = new Map();
  const getSortTimestamp = (value) => {
    const parsed = Date.parse(String(value || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };

  seedScheduleMapsFromLatestReports(
    latest,
    nextVisit,
    scheduleMeta,
    [{
      customer_code: "1641",
      customer_name: "Naseem Al Mouj Company",
      latest_visit_report_at: "2026-12-05T09:51:51.692Z",
      next_visit_at: "2026-12-08",
      scheduled_by_user_id: "user-belal",
      scheduled_at: "2026-12-05T09:51:51.692Z",
      last_visit_date: "2026-12-05",
    }],
    getSortTimestamp,
  );

  assert.equal(nextVisit.get("1641"), "2026-12-08");

  const visitStatusRows = [{
    customer_code: "1641",
    customer_name: "Naseem Al Mouj Company",
    next_visit_at: nextVisit.get("1641"),
    last_visit_date: "2026-12-05",
  }];

  const planned = mergePlannedVisitRows(
    visitStatusRows,
    [],
    (row) => Boolean(String(row?.next_visit_at || "").trim()),
  );

  assert.equal(planned.length, 1);
  assert.equal(planned[0].customer_code, "1641");
});

test("applySchedulesToVisitStatusRows patches next_visit_at onto cached My Day rows", () => {
  const patched = applySchedulesToVisitStatusRows(
    [{ customer_code: "1641", customer_name: "Naseem", next_visit_at: null }],
    [{
      customer_code: "1641",
      next_visit_at: "2026-12-08",
      scheduled_by_user_id: "user-belal",
      scheduled_at: "2026-12-05T09:51:51.692Z",
      latest_visit_report_at: "2026-12-05T09:51:51.692Z",
    }],
  );

  assert.equal(patched[0].next_visit_at, "2026-12-08");
  assert.equal(patched[0].scheduled_by_user_id, "user-belal");
  const planned = mergePlannedVisitRows(
    patched,
    [],
    (row) => Boolean(String(row?.next_visit_at || "").trim()),
  );
  assert.equal(planned.length, 1);
});

test("newer activity-log visits override seeded visit_report_latest schedules", () => {
  const latest = new Map();
  const nextVisit = new Map();
  const scheduleMeta = new Map();
  const getSortTimestamp = (value) => new Date(value).getTime();

  seedScheduleMapsFromLatestReports(
    latest,
    nextVisit,
    scheduleMeta,
    [{
      customer_code: "1641",
      latest_visit_report_at: "2026-12-05T09:51:51.692Z",
      next_visit_at: "2026-12-08",
      scheduled_by_user_id: "user-belal",
      scheduled_at: "2026-12-05T09:51:51.692Z",
    }],
    getSortTimestamp,
  );

  applyLatestVisitFromLogRow(latest, nextVisit, {
    user_id: "user-belal",
    created_at: "2026-12-08T08:00:00.000Z",
    note: JSON.stringify({
      customer_code: "1641",
      captured_at: "2026-12-08T08:00:00.000Z",
      next_visit_at: "2026-12-09",
    }),
  }, getSortTimestamp, scheduleMeta);

  assert.equal(nextVisit.get("1641"), "2026-12-09");
  assert.equal(latest.get("1641"), "2026-12-08T08:00:00.000Z");
});
