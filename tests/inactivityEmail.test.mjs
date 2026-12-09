import test from "node:test";
import assert from "node:assert/strict";

import {
  INACTIVITY_EMAIL_MINUTES,
  attachInactivityEmailSendGaps,
  buildDailyVisitReportPageUrl,
  buildInactivityAlertEmail,
  buildLateLoginReminderEmail,
  inactivityEmailReferenceKey,
  lateLoginEmailReferenceKey,
  resolveAppOrigin,
  resolveInactivityEmailRecipients,
  shouldRecordInactivityEmailCheck,
} from "../app/lib/inactivityEmail.js";
import { loadInactivityEmailLog, runInactivityEmailCycle } from "../app/lib/inactivityEmailServer.js";
import {
  INACTIVITY_EMAIL_MS,
  describeInactivityEmailState,
  inactivityEmailReminderSlot,
  inactivityReferenceTimestamp,
  lastTransactionTimestamp,
  shouldEmailInactivity,
  shouldWarnInactivity,
} from "../app/lib/workdayActivity.js";

const loginAt = "2026-09-06T05:00:00.000Z";

function visitAt(iso) {
  return {
    entry_type: "VISIT_REPORT",
    note: JSON.stringify({ captured_at: iso }),
    created_at: iso,
  };
}

function lunchLogs() {
  return [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: loginAt }),
      created_at: loginAt,
    },
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-09-06T09:00:00.000Z" }),
      created_at: "2026-09-06T09:00:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: "2026-09-06T09:45:00.000Z" }),
      created_at: "2026-09-06T09:45:00.000Z",
    },
  ];
}

test("inactivity email threshold is 100 minutes", () => {
  assert.equal(INACTIVITY_EMAIL_MINUTES, 100);
  assert.equal(INACTIVITY_EMAIL_MS, 100 * 60 * 1000);
});

test("shouldEmailInactivity waits 100 minutes after login or last activity", () => {
  const logs = [visitAt("2026-09-06T05:10:00.000Z")];

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T06:49:00.000Z"),
  }), false);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T06:50:00.000Z"),
  }), true);

  assert.equal(shouldWarnInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T06:25:00.000Z"),
  }), true);
});

test("shouldEmailInactivity skips lunch, logout, and the first 100 minutes after lunch in", () => {
  const logs = [
    ...lunchLogs(),
    visitAt("2026-09-06T05:10:00.000Z"),
  ];

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs.slice(0, 2),
    now: new Date("2026-09-06T09:20:00.000Z"),
  }), false);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: "2026-09-06T12:00:00.000Z",
    userLogs: logs,
    now: new Date("2026-09-06T11:00:00.000Z"),
  }), false);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T10:20:00.000Z"),
  }), false);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T11:24:00.000Z"),
  }), false);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T11:25:00.000Z"),
  }), true);
});

test("idle clock after lunch ignores silent order updated_at", () => {
  const lunchInAt = "2026-09-07T13:12:00.000Z";
  const logs = [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: "2026-09-07T06:27:00.000Z" }),
      created_at: "2026-09-07T06:27:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-09-07T10:09:00.000Z" }),
      created_at: "2026-09-07T10:09:00.000Z",
    },
    {
      entry_type: "ORDER_SUBMITTED",
      note: JSON.stringify({ captured_at: "2026-09-07T11:27:00.000Z" }),
      created_at: "2026-09-07T11:27:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: lunchInAt }),
      created_at: lunchInAt,
    },
  ];
  const silentOrderTouch = [{
    created_at: "2026-09-07T11:27:00.000Z",
    submitted_at: "2026-09-07T11:27:00.000Z",
    updated_at: "2026-09-07T14:04:00.000Z",
  }];

  assert.equal(
    lastTransactionTimestamp(logs, [], silentOrderTouch),
    Date.parse("2026-09-07T11:27:00.000Z"),
  );
  assert.equal(
    inactivityReferenceTimestamp({
      loginAt: "2026-09-07T06:27:00.000Z",
      userLogs: logs,
      orders: silentOrderTouch,
    }),
    Date.parse(lunchInAt),
  );
  assert.equal(shouldEmailInactivity({
    loginAt: "2026-09-07T06:27:00.000Z",
    logoutAt: null,
    userLogs: logs,
    orders: silentOrderTouch,
    now: new Date("2026-09-07T14:51:00.000Z"),
  }), false);
  assert.equal(shouldEmailInactivity({
    loginAt: "2026-09-07T06:27:00.000Z",
    logoutAt: null,
    userLogs: logs,
    orders: silentOrderTouch,
    now: new Date("2026-09-07T14:52:00.000Z"),
  }), true);
});

test("shouldEmailInactivity stops at 10:00 PM KSA", () => {
  const logs = [visitAt("2026-09-06T17:00:00.000Z")];

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T18:59:00.000Z"),
  }), true);

  assert.equal(shouldEmailInactivity({
    loginAt,
    logoutAt: null,
    userLogs: logs,
    now: new Date("2026-09-06T19:00:00.000Z"),
  }), false);
});

test("resolveInactivityEmailRecipients puts the user and bosses on one email", () => {
  assert.deepEqual(
    resolveInactivityEmailRecipients({
      userEmail: "ahmed@madiba-sfa.local",
      reportEmail: "ahmed@company.com",
      chainEmails: ["boss@madiba.com", "ahmed@company.com", "gm@madiba.com"],
    }),
    {
      to: ["ahmed@company.com", "boss@madiba.com", "gm@madiba.com"],
      userEmail: "ahmed@company.com",
      chainEmails: ["boss@madiba.com", "ahmed@company.com", "gm@madiba.com"],
    },
  );
});

test("buildInactivityAlertEmail names the idle user and duration", () => {
  const message = buildInactivityAlertEmail({
    date: "2026-09-06",
    userName: "Ahmed (SM001)",
    idleMinutes: 125,
    lastActivityAt: "2026-09-06T05:10:00.000Z",
    loginAt,
    userId: "u1",
    origin: "https://madiba-sfa.vercel.app",
  });

  assert.match(message.subject, /Ahmed \(SM001\)/);
  assert.match(message.subject, /2h 5m/);
  assert.match(message.text, /no visit, order, or collection/);
  assert.match(message.text, /Idle since:/);
  assert.match(message.html, /Ahmed \(SM001\)/);
  assert.match(message.html, /Idle since/);
  assert.equal(
    message.reportUrl,
    "https://madiba-sfa.vercel.app/management/daily-visit-report?date=2026-09-06&userId=u1",
  );
  assert.match(message.html, /Open Daily Visit Report/);
  assert.match(message.html, /userId=u1/);
});

test("buildDailyVisitReportPageUrl points at that salesman and date", () => {
  assert.equal(
    buildDailyVisitReportPageUrl({
      date: "2026-09-09",
      userId: "sales-1",
      origin: "https://madiba-sfa.vercel.app/",
    }),
    "https://madiba-sfa.vercel.app/management/daily-visit-report?date=2026-09-09&userId=sales-1",
  );
  assert.equal(resolveAppOrigin({}), "https://madiba-sfa.vercel.app");
  assert.equal(
    resolveAppOrigin({ APP_ORIGIN: "http://localhost:3000" }),
    "http://localhost:3000",
  );
  assert.equal(
    resolveAppOrigin({
      VERCEL_URL: "madiba-orgalroyz-maliks-projects-c6b39514.vercel.app",
    }),
    "https://madiba-sfa.vercel.app",
  );
  assert.equal(
    resolveAppOrigin({
      VERCEL_URL: "madiba-orgalroyz-maliks-projects-c6b39514.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "madiba-sfa.vercel.app",
    }),
    "https://madiba-sfa.vercel.app",
  );
  assert.equal(
    resolveAppOrigin({
      NEXT_PUBLIC_APP_ENV: "local",
      VERCEL_URL: "madiba-abc123xy-maliks-projects-c6b39514.vercel.app",
    }),
    "http://localhost:3000",
  );
  assert.equal(
    resolveAppOrigin({
      NEXT_PUBLIC_APP_ENV: "staging",
      VERCEL_URL: "madiba-abc123xy-maliks-projects-c6b39514.vercel.app",
    }),
    "http://localhost:3000",
  );
});

test("inactivityEmailReferenceKey is unique per idle stretch and 100-minute slot", () => {
  assert.equal(
    inactivityEmailReferenceKey({ userId: "u1", reportDate: "2026-09-06", idleSinceTs: 1000, slot: 1 }),
    "inactivity_email:u1:2026-09-06:1000:1",
  );
  assert.notEqual(
    inactivityEmailReferenceKey({ userId: "u1", reportDate: "2026-09-06", idleSinceTs: 1000, slot: 1 }),
    inactivityEmailReferenceKey({ userId: "u1", reportDate: "2026-09-06", idleSinceTs: 1000, slot: 2 }),
  );
});

test("inactivityEmailReminderSlot advances every 100 minutes after last activity", () => {
  const idleSinceTs = Date.parse("2026-09-06T05:10:00.000Z");
  assert.equal(inactivityEmailReminderSlot(idleSinceTs, new Date("2026-09-06T06:49:00.000Z")), -1);
  assert.equal(inactivityEmailReminderSlot(idleSinceTs, new Date("2026-09-06T06:50:00.000Z")), 1);
  assert.equal(inactivityEmailReminderSlot(idleSinceTs, new Date("2026-09-06T08:29:00.000Z")), 1);
  assert.equal(inactivityEmailReminderSlot(idleSinceTs, new Date("2026-09-06T08:30:00.000Z")), 2);
});

test("lateLoginEmailReferenceKey is unique per 30-minute slot", () => {
  assert.equal(
    lateLoginEmailReferenceKey({ userId: "u1", reportDate: "2026-09-06", slot: 1 }),
    "late_login_email:u1:2026-09-06:1",
  );
});

test("buildLateLoginReminderEmail names the user and 11:00 cutoff", () => {
  const message = buildLateLoginReminderEmail({
    date: "2026-09-06",
    userName: "Ahmed (SM001)",
    reminderTime: "2026-09-06T08:00:00.000Z",
  });

  assert.match(message.subject, /Not logged in by 11:00/);
  assert.match(message.subject, /Ahmed \(SM001\)/);
  assert.match(message.text, /11:00 KSA/);
  assert.match(message.html, /every 30 minutes/);
});

function createCycleTable(rows = []) {
  return {
    insert(row) {
      rows.push(row);
      return Promise.resolve({ error: null });
    },
    select() {
      return {
        eq() {
          return {
            order() {
              return Promise.resolve({ data: rows, error: null });
            },
          };
        },
        order() {
          return Promise.resolve({ data: rows, error: null });
        },
      };
    },
  };
}

function createLogTable(existingKeys = []) {
  const rows = existingKeys.map((reference_key) => ({ reference_key }));
  const api = {
    select() {
      api.filterUserId = undefined;
      return api;
    },
    in() {
      return api;
    },
    gte() {
      return api;
    },
    lte() {
      return api;
    },
    eq(column, value) {
      if (column === "reference_key") {
        const matches = rows.filter((row) => row.reference_key === value);
        return {
          then(resolve) {
            return Promise.resolve({ count: matches.length, error: null, data: matches }).then(resolve);
          },
        };
      }
      api.filterUserId = value;
      return api;
    },
    order() {
      return api;
    },
    insert(row) {
      rows.push(row);
      return Promise.resolve({ error: null });
    },
    then(resolve, reject) {
      const data = api.filterUserId
        ? rows.filter((row) => row.user_id === api.filterUserId)
        : rows;
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    },
    get rows() {
      return rows;
    },
  };
  return api;
}

test("runInactivityEmailCycle emails the user and bosses, then repeats every 100 minutes", async () => {
  const sent = [];
  const logTable = createLogTable();
  const cycleRows = [];
  const cycleLoginAt = "2026-09-06T03:00:00.000Z";
  const cycleVisitAt = "2026-09-06T03:10:00.000Z";
  const admin = {
    from(table) {
      if (table === "push_notification_log") return logTable;
      if (table === "inactivity_email_cycle_log") return createCycleTable(cycleRows);
      if (table === "profiles") {
        return {
          select() {
            return {
              in() {
                return Promise.resolve({
                  data: [
                    { id: "u1", salesman_name: "Ahmed", salesman_code: "SM001", email: "ahmed@company.com", report_email: "" },
                    { id: "boss", salesman_name: "Nabil", salesman_code: "NABIL", email: "boss@madiba.com", report_email: "" },
                  ],
                  error: null,
                });
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const cycleOptions = {
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "sfa@madiba.com" },
    send: async (message) => {
      sent.push(message);
      return { provider: "test" };
    },
    resolveChain: async () => [{ id: "boss" }],
    loadActiveUsers: async () => ([
      { userId: "u1", loginLog: { created_at: cycleLoginAt, note: JSON.stringify({ captured_at: cycleLoginAt }) } },
    ]),
    loadActivity: async () => ({
      logs: [visitAt(cycleVisitAt)],
      collections: [],
      orders: [],
    }),
    loadPendingLoginUsers: async () => [],
  };

  const result = await runInactivityEmailCycle(admin, {
    ...cycleOptions,
    now: new Date("2026-09-06T05:30:00.000Z"),
  });

  assert.equal(result.sent, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["ahmed@company.com", "boss@madiba.com"]);
  assert.match(sent[0].subject, /Ahmed \(SM001\)/);
  assert.match(sent[0].html, /Open Daily Visit Report/);
  assert.match(sent[0].html, /daily-visit-report\?date=2026-09-06&amp;userId=u1/);

  const second = await runInactivityEmailCycle(admin, {
    ...cycleOptions,
    now: new Date("2026-09-06T05:40:00.000Z"),
  });

  assert.equal(second.sent, 0);
  assert.equal(sent.length, 1);
  assert.equal(second.details[0].reason, "already_sent");

  const nextSlot = await runInactivityEmailCycle(admin, {
    ...cycleOptions,
    now: new Date("2026-09-06T06:30:00.000Z"),
  });

  assert.equal(nextSlot.sent, 1);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /every 100 minutes/);
  assert.equal(cycleRows.length, 3);
  assert.equal(cycleRows[0].sent, 1);
  assert.equal(cycleRows[1].sent, 0);
  assert.equal(cycleRows[1].details[0].reason, "already_sent");
  assert.equal(cycleRows[2].sent, 1);
});

test("runInactivityEmailCycle skips when email is not configured", async () => {
  const result = await runInactivityEmailCycle({}, {
    env: {},
    send: async () => {
      throw new Error("should not send");
    },
  });

  assert.equal(result.skipped, true);
  assert.equal(result.reason, "email_not_configured");
});

test("runInactivityEmailCycle reminds every 30 minutes when a field user has not logged in by 11:00", async () => {
  const sent = [];
  const logTable = createLogTable();
  const cycleRows = [];
  const admin = {
    from(table) {
      if (table === "push_notification_log") return logTable;
      if (table === "inactivity_email_cycle_log") return createCycleTable(cycleRows);
      if (table === "profiles") {
        return {
          select() {
            return {
              in() {
                return Promise.resolve({
                  data: [
                    { id: "u1", salesman_name: "Ahmed", salesman_code: "SM001", email: "ahmed@company.com", report_email: "" },
                    { id: "boss", salesman_name: "Nabil", salesman_code: "NABIL", email: "boss@madiba.com", report_email: "" },
                  ],
                  error: null,
                });
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const options = {
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "sfa@madiba.com" },
    send: async (message) => {
      sent.push(message);
      return { provider: "test" };
    },
    resolveChain: async () => [{ id: "boss" }],
    loadActiveUsers: async () => [],
    loadActivity: async () => ({ logs: [], collections: [], orders: [] }),
    loadPendingLoginUsers: async () => [{ userId: "u1" }],
  };

  const first = await runInactivityEmailCycle(admin, {
    ...options,
    now: new Date("2026-09-06T08:05:00.000Z"),
  });
  assert.equal(first.loginRemindersSent, 1);
  assert.deepEqual(sent[0].to, ["ahmed@company.com", "boss@madiba.com"]);
  assert.match(sent[0].subject, /Not logged in by 11:00/);
  assert.match(sent[0].html, /Open Daily Visit Report/);
  assert.match(sent[0].html, /userId=u1/);

  const sameSlot = await runInactivityEmailCycle(admin, {
    ...options,
    now: new Date("2026-09-06T08:20:00.000Z"),
  });
  assert.equal(sameSlot.loginRemindersSent, 0);
  assert.equal(sent.length, 1);

  const nextSlot = await runInactivityEmailCycle(admin, {
    ...options,
    now: new Date("2026-09-06T08:35:00.000Z"),
  });
  assert.equal(nextSlot.loginRemindersSent, 1);
  assert.equal(sent.length, 2);
});

test("runInactivityEmailCycle sends no-activity alerts to the Grok Bot webhook instead of email", async () => {
  const emailSent = [];
  const webhookSent = [];
  const logTable = createLogTable();
  const cycleRows = [];
  const cycleLoginAt = "2026-09-06T03:00:00.000Z";
  const admin = {
    from(table) {
      if (table === "push_notification_log") return logTable;
      if (table === "inactivity_email_cycle_log") return createCycleTable(cycleRows);
      if (table === "profiles") {
        return {
          select() {
            return {
              in() {
                return Promise.resolve({
                  data: [
                    { id: "u1", salesman_name: "Ahmed", salesman_code: "SM001", email: "ahmed@company.com", report_email: "" },
                  ],
                  error: null,
                });
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const options = {
    env: {
      GROK_BOT_WEBHOOK_URL: "https://api2.cursor.sh/automations/webhook/test-id",
      GROK_BOT_WEBHOOK_SECRET: "Bearer test-token",
    },
    send: async (message) => {
      emailSent.push(message);
      return { provider: "test" };
    },
    sendGrokBot: async (config, message) => {
      webhookSent.push({ config, message });
      return { provider: "grok_bot", agentId: "agent-1" };
    },
    resolveChain: async () => [{ id: "boss" }],
    loadActiveUsers: async () => ([
      { userId: "u1", loginLog: { created_at: cycleLoginAt, note: JSON.stringify({ captured_at: cycleLoginAt }) } },
    ]),
    loadActivity: async () => ({
      logs: [visitAt("2026-09-06T03:10:00.000Z")],
      collections: [],
      orders: [],
    }),
    loadPendingLoginUsers: async () => [],
  };

  const first = await runInactivityEmailCycle(admin, {
    ...options,
    now: new Date("2026-09-06T05:30:00.000Z"),
  });

  assert.equal(first.sent, 1);
  assert.equal(emailSent.length, 0);
  assert.equal(webhookSent.length, 1);
  assert.equal(webhookSent[0].config.authorization, "Bearer test-token");
  assert.match(webhookSent[0].message.subject, /Ahmed \(SM001\)/);
  assert.equal(first.details[0].provider, "grok_bot");
  assert.equal(cycleRows[0].sent, 1);

  const second = await runInactivityEmailCycle(admin, {
    ...options,
    now: new Date("2026-09-06T05:40:00.000Z"),
  });
  assert.equal(second.details[0].reason, "already_sent");
  assert.equal(webhookSent.length, 1);
});

test("runInactivityEmailCycle runs without SMTP when the Grok Bot webhook is configured", async () => {
  const webhookSent = [];
  const admin = {
    from(table) {
      if (table === "push_notification_log") return createLogTable();
      if (table === "inactivity_email_cycle_log") return createCycleTable([]);
      if (table === "profiles") {
        return {
          select() {
            return { in: () => Promise.resolve({ data: [], error: null }) };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const result = await runInactivityEmailCycle(admin, {
    env: {
      GROK_BOT_WEBHOOK_URL: "https://api2.cursor.sh/automations/webhook/test-id",
      GROK_BOT_WEBHOOK_SECRET: "Bearer test-token",
    },
    send: async () => {
      throw new Error("should not send email");
    },
    sendGrokBot: async (config, message) => {
      webhookSent.push(message);
      return { provider: "grok_bot" };
    },
    now: new Date("2026-09-06T08:05:00.000Z"),
    loadActiveUsers: async () => [],
    loadActivity: async () => ({ logs: [], collections: [], orders: [] }),
    loadPendingLoginUsers: async () => [{ userId: "u1" }],
    resolveChain: async () => [],
  });

  assert.equal(result.skipped, false);
  assert.equal(result.loginRemindersSent, 1);
  assert.equal(webhookSent.length, 1);
  assert.match(webhookSent[0].subject, /Not logged in by 11:00/);
});

test("attachInactivityEmailSendGaps measures minutes between emails for the same user", () => {
  const rows = attachInactivityEmailSendGaps([
    { userId: "u1", sentAt: "2026-09-09T07:05:00.000Z" },
    { userId: "u1", sentAt: "2026-09-09T07:45:00.000Z" },
    { userId: "u2", sentAt: "2026-09-09T07:50:00.000Z" },
  ]);
  assert.equal(rows[0].gapMinutes, null);
  assert.equal(rows[1].gapMinutes, 40);
  assert.equal(rows[2].gapMinutes, null);
});

test("describeInactivityEmailState names lunch and the 100-minute idle wait", () => {
  const lunchState = describeInactivityEmailState({
    loginAt,
    logoutAt: null,
    userLogs: lunchLogs().slice(0, 2),
    now: new Date("2026-09-06T09:20:00.000Z"),
  });
  assert.equal(lunchState.eligible, false);
  assert.equal(lunchState.reason, "lunch_break");
  assert.equal(shouldRecordInactivityEmailCheck(lunchState), true);

  const waiting = describeInactivityEmailState({
    loginAt,
    logoutAt: null,
    userLogs: [visitAt("2026-09-06T05:10:00.000Z")],
    now: new Date("2026-09-06T05:40:00.000Z"),
  });
  assert.equal(waiting.reason, "idle_under_100_minutes");
  assert.equal(shouldRecordInactivityEmailCheck(waiting), false);
});

test("loadInactivityEmailLog returns sent emails with 100-minute gaps", async () => {
  const sendRows = [
    {
      id: "s1",
      user_id: "u1",
      notification_type: "inactivity_email",
      title: "No activity for 100m",
      body: "",
      success_count: 1,
      failure_count: 0,
      sent_at: "2026-09-06T07:05:00.000Z",
      reference_key: "inactivity_email:u1:2026-09-06:1:1",
    },
    {
      id: "s2",
      user_id: "u1",
      notification_type: "inactivity_email",
      title: "No activity for 3h 20m",
      body: "",
      success_count: 1,
      failure_count: 0,
      sent_at: "2026-09-06T08:45:00.000Z",
      reference_key: "inactivity_email:u1:2026-09-06:1:2",
    },
  ];
  const cycleRows = [
    {
      id: "c1",
      ran_at: "2026-09-06T07:10:00.000Z",
      report_date: "2026-09-06",
      checked: 1,
      sent: 0,
      login_reminders_sent: 0,
      skipped: false,
      skip_reason: null,
      details: [{ userId: "u1", kind: "inactivity", status: "skipped", reason: "already_sent", slot: 1, idleMinutes: 80 }],
    },
  ];
  const logTable = createLogTable();
  sendRows.forEach((row) => logTable.rows.push(row));
  const admin = {
    from(table) {
      if (table === "push_notification_log") return logTable;
      if (table === "inactivity_email_cycle_log") return createCycleTable(cycleRows);
      if (table === "profiles") {
        return {
          select() {
            return {
              in() {
                return Promise.resolve({
                  data: [{ id: "u1", salesman_name: "Ahmed", salesman_code: "SM001", email: "ahmed@company.com" }],
                  error: null,
                });
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const log = await loadInactivityEmailLog(admin, { reportDate: "2026-09-06", userId: "u1" });
  assert.equal(log.sends.length, 2);
  assert.equal(log.sends[1].gapMinutes, 100);
  assert.equal(log.checks[0].reason, "already_sent");
});
