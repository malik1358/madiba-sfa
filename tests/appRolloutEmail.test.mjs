import test from "node:test";
import assert from "node:assert/strict";

import { appRolloutDeviceFromUserAgent, isAppRolloutTrackedUser } from "../app/lib/appOnlyAccess.js";
import { buildAppRolloutEmail, buildAppRolloutReport, runAppRolloutEmailCycle } from "../app/lib/appRolloutEmail.js";

const now = new Date("2026-12-28T17:00:00Z");
const SOHAIL = "34cf89cb-7526-498d-b735-d23f8d09496e";

function user(id, overrides = {}, role = "salesman") {
  return {
    profile: { id, role, salesman_name: id, salesman_code: id, is_active: true },
    version: { versionCode: 0 },
    device: "",
    lastActivityAt: "2026-12-28T10:00:00Z",
    lastPingPlatform: "web",
    diagAt: "",
    ...overrides,
  };
}

const updated = { version: { versionCode: 79, versionName: "1.0.79", recordedAt: "2026-12-28T08:00:00Z" } };

test("counts updated, older app and website field users", () => {
  const report = buildAppRolloutReport([
    user("A", updated),
    user("B", { lastPingPlatform: "android" }),
    user("C"),
    user("D", { version: { versionCode: 70 }, lastPingPlatform: "android" }),
  ], { requiredVersionCode: 78, now });
  assert.equal(report.total, 4);
  assert.equal(report.transferred, 1);
  assert.equal(report.olderApp, 2);
  assert.equal(report.web, 1);
  assert.equal(report.percent, 25);
  assert.equal(report.complete, false);
});

test("leaves out office roles, unused accounts and iPhone users", () => {
  const report = buildAppRolloutReport([
    user("A", updated),
    user("ADMIN", {}, "admin"),
    user("INV", {}, "invoice-maker"),
    user("AMAZON", { lastActivityAt: "" }),
    user("OLD", { lastActivityAt: "2026-12-01T10:00:00Z" }),
    user("IPHONE", { device: "ios" }),
  ], { requiredVersionCode: 78, now });
  assert.deepEqual(report.rows.map((row) => row.id), ["A"]);
  assert.deepEqual(report.iosUsers, ["IPHONE"]);
  assert.equal(report.complete, true);
});

test("leaves out Sohail and report users, keeps field continuous GPS users", () => {
  assert.equal(isAppRolloutTrackedUser(SOHAIL, "report-user"), false);
  assert.equal(isAppRolloutTrackedUser(SOHAIL, "salesman"), false);
  assert.equal(isAppRolloutTrackedUser("someone", "report-user"), false);
  const nabil = "22c23484-4bb5-413d-9038-77690b334629";
  const report = buildAppRolloutReport([
    user(SOHAIL, {}, "report-user"),
    user(nabil, { lastActivityAt: "" }),
  ], { now });
  assert.deepEqual(report.rows.map((row) => row.id), [nabil]);
});

test("marks users transferred since the last report", () => {
  const report = buildAppRolloutReport([user("A", updated), user("B", updated)], {
    requiredVersionCode: 78, previousTransferredIds: ["A"], now,
  });
  assert.deepEqual(report.newUsers, ["B"]);
  const email = buildAppRolloutEmail("2026-12-28", report);
  assert.match(email.subject, /2\/2 field users on the app/);
  assert.match(email.html, /last daily report/);
});

test("reads phone type from the user agent", () => {
  assert.equal(appRolloutDeviceFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)"), "ios");
  assert.equal(appRolloutDeviceFromUserAgent("Mozilla/5.0 (Linux; Android 10; K)"), "android");
  assert.equal(appRolloutDeviceFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)"), "");
});

function harness(users, initialState = {}) {
  const box = { state: initialState, sent: [], claimed: new Set() };
  const options = {
    now,
    env: { SMTP_HOST: "smtp.test", SMTP_FROM: "from@test.com" },
    send: async (message) => { box.sent.push(message); },
    loadUsers: async () => users,
    loadPolicy: async () => ({ enabled: true, requiredVersionCode: 78 }),
    readState: async () => box.state,
    writeState: async (_admin, state) => { box.state = state; },
    claimSend: async (_admin, date) => {
      if (box.claimed.has(date)) return null;
      box.claimed.add(date);
      return { date };
    },
    finishSend: async () => {},
    releaseSend: async (_admin, day) => { box.claimed.delete(day.date); },
  };
  return { box, options };
}

test("sends once a day while users remain", async () => {
  const { box, options } = harness([user("A", updated), user("B")]);
  const first = await runAppRolloutEmailCycle({}, options);
  const second = await runAppRolloutEmailCycle({}, options);
  assert.equal(first.sentCount, 1);
  assert.equal(second.reason, "already_claimed_or_sent");
  assert.deepEqual(box.sent[0].to, ["malik@pinasz.com"]);
  assert.equal(box.state.completedAt, undefined);
});

test("stops after the final report when everyone is on the app", async () => {
  const { box, options } = harness([user("A", updated)]);
  const final = await runAppRolloutEmailCycle({}, options);
  assert.equal(final.complete, true);
  assert.ok(box.state.completedAt);
  const next = await runAppRolloutEmailCycle({}, { ...options, now: new Date("2026-12-29T17:00:00Z") });
  assert.equal(next.reason, "rollout_complete");
  assert.equal(box.sent.length, 1);
});

test("releases the day when sending fails", async () => {
  const { box, options } = harness([user("A")]);
  await assert.rejects(runAppRolloutEmailCycle({}, { ...options, send: async () => { throw new Error("smtp"); } }));
  assert.equal(box.claimed.size, 0);
});
