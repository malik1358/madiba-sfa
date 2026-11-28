import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TO,
  buildExpectedStockedSalesChangeEmail,
  diffExpectedStockedSalesChange,
  expectedStockedSalesChangeEmailCc,
  expectedStockedSalesChangeEmailClaimKey,
  expectedStockedSalesChangeEmailRecipients,
  summarizeExpectedStockedChangeItems,
  summarizeExpectedStockedChangeSnapshot,
} from "../app/lib/expectedStockedSalesChangeEmail.js";
import {
  resolveExpectedStockedSalesChangeEmailSchedule,
  runExpectedStockedSalesChangeEmailCycle,
} from "../app/lib/expectedStockedSalesChangeEmailServer.js";

const smtpEnv = {
  SMTP_HOST: "test.invalid",
  SMTP_FROM: "reports@example.com",
};

function makeReport({ sales = 2_000_000, items = [] } = {}) {
  return {
    asOfDate: "2026-11-28",
    season: { calendarMonths: ["08", "09", "10"] },
    profitableSummary: {
      itemCount: items.length,
      expectedSales: sales,
      expectedProfit: sales * 0.13,
      expectedGpPercent: 13,
    },
    profitableRows: items,
  };
}

test("change email defaults to Malik and reuses weekly recipient overrides", () => {
  assert.deepEqual(expectedStockedSalesChangeEmailRecipients({}), [
    DEFAULT_EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TO,
  ]);
  const weekly = {
    EXPECTED_STOCKED_SALES_EMAIL_TO: "ops@example.com",
    EXPECTED_STOCKED_SALES_EMAIL_CC: "copy@example.com",
  };
  const to = expectedStockedSalesChangeEmailRecipients(weekly);
  assert.deepEqual(to, ["ops@example.com"]);
  assert.deepEqual(expectedStockedSalesChangeEmailCc(weekly, to), ["copy@example.com"]);
});

test("change email test override replaces recipients and skips CC", () => {
  const env = {
    EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TEST_TO: "qa@example.com",
    EXPECTED_STOCKED_SALES_CHANGE_EMAIL_CC: "copy@example.com",
  };
  const to = expectedStockedSalesChangeEmailRecipients(env);
  assert.deepEqual(to, ["qa@example.com"]);
  assert.deepEqual(expectedStockedSalesChangeEmailCc(env, to), []);
});

test("claim key is daily by KSA date", () => {
  assert.equal(
    expectedStockedSalesChangeEmailClaimKey("2026-11-28"),
    "expected_stocked_sales_change_email:2026-11-28",
  );
});

test("diff lists item movers with reasons for adds, removes, and month shifts", () => {
  const previous = summarizeExpectedStockedChangeSnapshot({
    asOfDate: "2026-11-27",
    report: makeReport({
      sales: 100_000,
      items: [
        {
          itemCode: "A001",
          itemName: "Tape",
          category: "Stationery",
          expectedSales: 60_000,
          expectedProfit: 8_000,
          expectedMonth: "2025-06",
          peakMonth: "2025-03",
          gpPercent: 12,
        },
        {
          itemCode: "A002",
          itemName: "Glue",
          category: "Stationery",
          expectedSales: 40_000,
          expectedProfit: 5_000,
          expectedMonth: "2025-04",
          peakMonth: "2025-01",
          gpPercent: 11,
        },
      ],
    }),
  });
  const current = summarizeExpectedStockedChangeSnapshot({
    asOfDate: "2026-11-28",
    report: makeReport({
      sales: 125_000,
      items: [
        {
          itemCode: "A001",
          itemName: "Tape",
          category: "Stationery",
          expectedSales: 75_000,
          expectedProfit: 10_000,
          expectedMonth: "2025-07",
          peakMonth: "2025-03",
          gpPercent: 12,
        },
        {
          itemCode: "A003",
          itemName: "Marker",
          category: "Stationery",
          expectedSales: 50_000,
          expectedProfit: 7_000,
          expectedMonth: "2025-05",
          peakMonth: "2025-02",
          gpPercent: 14,
        },
      ],
    }),
  });

  const diff = diffExpectedStockedSalesChange({ current, previous });
  assert.equal(diff.totalChanged, true);
  assert.equal(diff.direction, "up");
  assert.equal(diff.totalDelta, 25_000);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.changedCount, 1);

  const tape = diff.movers.find((row) => row.itemCode === "A001");
  assert.match(tape.reason, /Expected month shifted/);
  assert.match(tape.reason, /06\/2025/);
  assert.match(tape.reason, /07\/2025/);

  const glue = diff.movers.find((row) => row.itemCode === "A002");
  assert.equal(glue.kind, "removed");
  assert.match(glue.reason, /left the GP > 0%/i);

  const marker = diff.movers.find((row) => row.itemCode === "A003");
  assert.equal(marker.kind, "added");
  assert.match(marker.reason, /New item entered/i);
});

test("unchanged totals are not treated as a change", () => {
  const items = summarizeExpectedStockedChangeItems([
    {
      itemCode: "A001",
      itemName: "Tape",
      category: "Stationery",
      expectedSales: 10_000,
      expectedProfit: 1_000,
      expectedMonth: "2025-06",
    },
  ]);
  const snapshot = {
    asOfDate: "2026-11-28",
    expectedSales: 10_000,
    expectedProfit: 1_000,
    itemCount: 1,
    items,
  };
  const diff = diffExpectedStockedSalesChange({
    current: snapshot,
    previous: { ...snapshot, asOfDate: "2026-11-27" },
  });
  assert.equal(diff.totalChanged, false);
  assert.equal(diff.direction, "flat");
  assert.equal(diff.movers.length, 0);
});

test("email subject and body show total change and item reasons", () => {
  const previous = {
    asOfDate: "2026-11-27",
    expectedSales: 100_000,
    expectedProfit: 13_000,
    itemCount: 1,
    items: {
      A001: {
        itemName: "Tape",
        category: "Stationery",
        expectedSales: 100_000,
        expectedProfit: 13_000,
        expectedMonth: "2025-06",
      },
    },
  };
  const snapshot = {
    asOfDate: "2026-11-28",
    expectedSales: 120_000,
    expectedProfit: 16_000,
    itemCount: 1,
    items: {
      A001: {
        itemName: "Tape",
        category: "Stationery",
        expectedSales: 120_000,
        expectedProfit: 16_000,
        expectedMonth: "2025-07",
      },
    },
  };
  const message = buildExpectedStockedSalesChangeEmail({
    date: "2026-11-28",
    snapshot,
    previous,
    env: { APP_ORIGIN: "https://madiba-sfa.vercel.app" },
    sample: true,
  });
  assert.match(message.subject, /^\[SAMPLE\]/);
  assert.match(message.subject, /28\/11\/2026/);
  assert.match(message.subject, /up/);
  assert.match(message.html, /#0f4c5c/);
  assert.match(message.html, /A001/);
  assert.match(message.html, /Expected month shifted/);
  assert.match(message.html, /management\/expected-stocked-sales/);
  assert.equal(message.direction, "up");
  assert.equal(message.moverCount, 1);
});

test("scheduled change email skips Friday unless forced", () => {
  const friday = new Date("2026-11-27T05:30:00.000Z"); // Friday 08:30 KSA
  const saturday = new Date("2026-11-28T05:30:00.000Z"); // Saturday 08:30 KSA
  assert.equal(resolveExpectedStockedSalesChangeEmailSchedule(friday).skipped, true);
  assert.equal(resolveExpectedStockedSalesChangeEmailSchedule(friday).reason, "friday_holiday");
  assert.equal(resolveExpectedStockedSalesChangeEmailSchedule(saturday).skipped, false);
  assert.equal(
    resolveExpectedStockedSalesChangeEmailSchedule(friday, { force: true }).skipped,
    false,
  );
});

test("cycle saves baseline without mailing on first cron", async () => {
  const messages = [];
  let saved = null;
  const report = makeReport({
    sales: 50_000,
    items: [{
      itemCode: "A001",
      itemName: "Tape",
      category: "Stationery",
      expectedSales: 50_000,
      expectedProfit: 6_000,
      expectedMonth: "2025-06",
    }],
  });
  const result = await runExpectedStockedSalesChangeEmailCycle({}, {
    now: new Date("2026-11-28T05:30:00.000Z"),
    env: smtpEnv,
    loadReport: async () => report,
    readSnapshot: async () => null,
    saveSnapshot: async (_admin, args) => {
      saved = args;
      return summarizeExpectedStockedChangeSnapshot(args);
    },
    claimSend: async () => ({ settingKey: "k", claim: "c" }),
    finishSend: async () => {},
    send: async (message) => messages.push(message),
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "baseline_saved");
  assert.equal(messages.length, 0);
  assert.ok(saved);
});

test("cycle skips unchanged totals and still refreshes the snapshot", async () => {
  const messages = [];
  let saved = false;
  const items = [{
    itemCode: "A001",
    itemName: "Tape",
    category: "Stationery",
    expectedSales: 50_000,
    expectedProfit: 6_000,
    expectedMonth: "2025-06",
  }];
  const report = makeReport({ sales: 50_000, items });
  const previous = summarizeExpectedStockedChangeSnapshot({
    asOfDate: "2026-11-27",
    report,
  });
  const result = await runExpectedStockedSalesChangeEmailCycle({}, {
    now: new Date("2026-11-28T05:30:00.000Z"),
    env: smtpEnv,
    loadReport: async () => report,
    readSnapshot: async () => previous,
    saveSnapshot: async () => { saved = true; },
    claimSend: async () => ({ settingKey: "k", claim: "c" }),
    finishSend: async () => {},
    send: async (message) => messages.push(message),
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "unchanged");
  assert.equal(messages.length, 0);
  assert.equal(saved, true);
});

test("cycle sends when GP>0% total expected sales changes", async () => {
  const messages = [];
  const previous = summarizeExpectedStockedChangeSnapshot({
    asOfDate: "2026-11-27",
    report: makeReport({
      sales: 50_000,
      items: [{
        itemCode: "A001",
        itemName: "Tape",
        category: "Stationery",
        expectedSales: 50_000,
        expectedProfit: 6_000,
        expectedMonth: "2025-06",
      }],
    }),
  });
  const report = makeReport({
    sales: 70_000,
    items: [{
      itemCode: "A001",
      itemName: "Tape",
      category: "Stationery",
      expectedSales: 70_000,
      expectedProfit: 9_000,
      expectedMonth: "2025-07",
    }],
  });
  const result = await runExpectedStockedSalesChangeEmailCycle({}, {
    now: new Date("2026-11-28T05:30:00.000Z"),
    env: smtpEnv,
    loadReport: async () => report,
    readSnapshot: async () => previous,
    saveSnapshot: async () => {},
    claimSend: async () => ({ settingKey: "k", claim: "c" }),
    finishSend: async () => {},
    send: async (message) => messages.push(message),
  });
  assert.equal(result.sentCount, 1);
  assert.equal(result.direction, "up");
  assert.equal(result.totalDelta, 20_000);
  assert.equal(messages.length, 1);
  assert.match(messages[0].subject, /up/);
  assert.match(messages[0].html, /Expected month shifted/);
});

test("sample force sends even without a prior snapshot", async () => {
  const messages = [];
  const report = makeReport({
    sales: 50_000,
    items: [{
      itemCode: "A001",
      itemName: "Tape",
      category: "Stationery",
      expectedSales: 50_000,
      expectedProfit: 6_000,
      expectedMonth: "2025-06",
    }],
  });
  const result = await runExpectedStockedSalesChangeEmailCycle({}, {
    now: new Date("2026-11-28T05:30:00.000Z"),
    sample: true,
    force: true,
    env: smtpEnv,
    loadReport: async () => report,
    readSnapshot: async () => null,
    saveSnapshot: async () => {},
    claimSend: async () => {
      throw new Error("should not claim on sample");
    },
    send: async (message) => messages.push(message),
  });
  assert.equal(result.sentCount, 1);
  assert.equal(result.sample, true);
  assert.match(messages[0].subject, /^\[SAMPLE\]/);
  assert.match(messages[0].html, /first snapshot/i);
});
