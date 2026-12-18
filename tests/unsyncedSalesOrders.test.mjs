import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPrefixGapRows,
  buildUnsyncedSalesOrdersEmail,
  findMissingOrderSequences,
  normalizeHeartbeatPayload,
  parseReservedOrderSequence,
  selectStaleHeartbeatPendingOrders,
} from "../app/lib/unsyncedSalesOrders.js";
import { runUnsyncedSalesOrdersEmailCycle } from "../app/lib/unsyncedSalesOrdersServer.js";

test("parseReservedOrderSequence reads JSON and plain numbers", () => {
  assert.equal(parseReservedOrderSequence('{"lastSequence":571}'), 571);
  assert.equal(parseReservedOrderSequence("568"), 568);
  assert.equal(parseReservedOrderSequence({ lastSequence: 12 }), 12);
  assert.equal(parseReservedOrderSequence(null), 0);
});

test("findMissingOrderSequences reports reserved tip and mid-series holes", () => {
  const missing = findMissingOrderSequences({
    prefix: "MOI",
    presentSequences: [565, 566, 569],
    reservedSequence: 571,
    lookback: 10,
  });
  assert.deepEqual(missing.map((row) => row.orderNumber), [
    "MOI567",
    "MOI568",
    "MOI570",
    "MOI571",
  ]);
  assert.equal(missing.find((row) => row.orderNumber === "MOI567").reason, "sequence_gap");
  assert.equal(missing.find((row) => row.orderNumber === "MOI571").reason, "reserved_not_in_sales_orders");
});

test("findMissingOrderSequences ignores sparse history before the tip cluster", () => {
  const missing = findMissingOrderSequences({
    prefix: "SM",
    presentSequences: [10, 90],
    reservedSequence: 90,
    lookback: 5,
  });
  // 11..89 are historical holes outside the tip window cluster (only 90 in tip).
  assert.deepEqual(missing, []);
});

test("buildPrefixGapRows groups by reservation prefix", () => {
  const rows = buildPrefixGapRows({
    reservations: [
      { prefix: "MOI", settingValue: '{"lastSequence":568}' },
      { prefix: "SM", settingValue: '{"lastSequence":90}' },
    ],
    orderNumbersByPrefix: new Map([
      ["MOI", ["MOI566", "MOI568"]],
      ["SM", ["SM90"]],
    ]),
    lookback: 5,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].prefix, "MOI");
  assert.ok(rows[0].missing.some((row) => row.orderNumber === "MOI567"));
});

test("selectStaleHeartbeatPendingOrders keeps old phone queue rows not on server", () => {
  const nowMs = Date.parse("2026-12-18T10:00:00.000Z");
  const rows = selectStaleHeartbeatPendingOrders([
    {
      userId: "u1",
      salesmanCode: "MOINUDIN KHAJA",
      salesmanName: "MOINUDIN KHAJA",
      reportedAt: "2026-12-18T09:50:00.000Z",
      reportedAtMs: Date.parse("2026-12-18T09:50:00.000Z"),
      pending: [
        {
          orderNumber: "MOI567",
          customerCode: "1183",
          customerName: "Masco",
          queuedAtMs: Date.parse("2026-12-18T08:00:00.000Z"),
          attempts: 3,
          status: "pending",
          lastError: "Failed to fetch",
        },
        {
          orderNumber: "MOI569",
          customerCode: "1434",
          queuedAtMs: Date.parse("2026-12-18T08:00:00.000Z"),
          attempts: 1,
          status: "pending",
        },
        {
          orderNumber: "MOI570",
          customerCode: "1",
          queuedAtMs: nowMs - 5 * 60 * 1000,
          attempts: 0,
          status: "pending",
        },
      ],
    },
  ], {
    nowMs,
    knownOrderNumbers: new Set(["MOI569"]),
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].orderNumber, "MOI567");
  assert.equal(rows[0].source, "phone_queue_heartbeat");
});

test("normalizeHeartbeatPayload trims pending rows", () => {
  const payload = normalizeHeartbeatPayload({
    salesmanCode: " osama ",
    pending: [{ orderNumber: "o764", customerCode: "1587", queuedAt: "1700000000000" }],
  }, { userId: "abc", nowMs: 1700001000000 });
  assert.equal(payload.userId, "abc");
  assert.equal(payload.salesmanCode, "OSAMA");
  assert.equal(payload.pending[0].orderNumber, "O764");
  assert.equal(payload.pendingCount, 1);
});

test("buildUnsyncedSalesOrdersEmail all-clear subject", () => {
  const message = buildUnsyncedSalesOrdersEmail({ date: "2026-12-18" });
  assert.match(message.subject, /all clear/i);
  assert.equal(message.total, 0);
  assert.equal(message.allClear, true);
});

test("runUnsyncedSalesOrdersEmailCycle always sends and claims once", async () => {
  const sent = [];
  const result = await runUnsyncedSalesOrdersEmailCycle({}, {
    now: new Date("2026-12-18T08:00:00.000Z"),
    env: {
      UNSYNCED_SALES_ORDERS_EMAIL_TO: "malik@pinasz.com",
      SMTP_HOST: "test.invalid",
      SMTP_FROM: "sfa@pinasz.com",
    },
    force: true,
    send: async (message) => {
      sent.push(message);
      return { id: "1" };
    },
    loadReservations: async () => [{ prefix: "MOI", settingValue: '{"lastSequence":568}' }],
    loadOrderNumbers: async () => ["MOI566", "MOI568"],
    loadProfiles: async () => [{ salesman_code: "MOINUDIN KHAJA", salesman_name: "MOINUDIN KHAJA", is_active: true }],
    loadHeartbeats: async () => [],
    claimSend: async () => ({ settingKey: "x", claim: "y" }),
    finishSend: async () => {},
    releaseSend: async () => {},
  });

  assert.equal(result.sentCount, 1);
  assert.ok(result.gapCount >= 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /Unsynced sales orders/i);
  assert.match(sent[0].html, /MOI567/);
});
