import test from "node:test";
import assert from "node:assert/strict";

import {
  BACKGROUND_GPS_IDLE_MS,
  buildAutoCloseEndOfDayPayload,
  calculateWorkingHoursMinutes,
  collectWorkdaysNeedingAutoClose,
  deriveActivityStatus,
  extractLunchTimes,
  filterLogsByKsaEventDate,
  formatKsaDateOnly,
  formatKsaDateTime,
  formatKsaTime,
  formatWorkingHours,
  getKsaDateString,
  dismissLunchInSuggestion,
  dismissLunchPunchNoonReminder,
  getLunchPunchNoonReminderMessage,
  getLunchPunchProgress,
  acceptLunchPunch,
  completeLunchPunch,
  lunchPunchButtons,
  mergeLunchPunchTimes,
  isLunchInSuggestionPath,
  isOnLunchBreak,
  shouldRemindLunchPunchNoon,
  shouldSuggestLunchIn,
  isWithinActiveWorkSession,
  ksaDayBounds,
  shouldSendLunchBreakReminder,
  getOpenLunchBreakOutTimestamp,
  isInactivityPromptSnoozed,
  getPreviousKsaDateString,
  isKsaOrderDay,
  ksaMidnightEndIso,
  readInactivityPromptSnoozeUntil,
  shouldCaptureIdleGpsPing,
  lateLoginReminderSlot,
  shouldEmailInactivity,
  shouldSendLateLoginReminder,
  shouldWarnInactivity,
  areActivityRemindersEnabled,
  snoozeInactivityPrompt,
  writeInactivityPromptSnoozeUntil,
} from "../app/lib/workdayActivity.js";

test("ksaDayBounds covers the full KSA calendar day", () => {
  const bounds = ksaDayBounds("2026-08-18");
  assert.equal(bounds.startIso, "2026-08-17T21:00:00.000Z");
  assert.equal(bounds.endIso, "2026-08-18T20:59:59.999Z");
});

test("ksaMidnightEndIso stores 11:59 PM KSA", () => {
  assert.equal(ksaMidnightEndIso("2026-08-18"), "2026-08-18T20:59:59.999Z");
  assert.equal(formatKsaDateTime("2026-08-18T20:59:59.999Z"), "18/08/2026, 23:59");
  assert.equal(formatKsaTime("2026-09-07T07:34:00.000Z"), "10:34");
  assert.equal(formatKsaDateOnly("2026-09-07"), "07/09/2026");
  assert.equal(formatKsaDateOnly("2026-09-07T21:30:00.000Z"), "08/09/2026");
});

test("getPreviousKsaDateString returns the KSA calendar day that just ended", () => {
  assert.equal(getPreviousKsaDateString(new Date("2026-09-03T21:10:00.000Z")), "2026-09-03");
  assert.equal(getPreviousKsaDateString(new Date("2026-09-03T20:50:00.000Z")), "2026-09-02");
});

test("KSA holiday is Friday only", () => {
  assert.equal(isKsaOrderDay("2026-09-03"), true);
  assert.equal(isKsaOrderDay("2026-09-04"), false);
  assert.equal(isKsaOrderDay("2026-09-05"), true);
  assert.equal(isKsaOrderDay("2026-09-06"), true);
});

test("filterLogsByKsaEventDate keeps only events on the report day", () => {
  const logs = [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: "2026-08-18T03:00:00.000Z" }),
      created_at: "2026-08-18T03:00:00.000Z",
    },
    {
      entry_type: "END_OF_DAY",
      note: JSON.stringify({
        autoClosed: true,
        captured_at: "2026-08-17T20:59:59.999Z",
      }),
      created_at: "2026-08-18T03:05:00.000Z",
    },
  ];

  const filtered = filterLogsByKsaEventDate(logs, "2026-08-18");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].entry_type, "MORNING_ATTENDANCE");
});

test("extractLunchTimes returns first lunch out and in after morning attendance", () => {
  const logs = [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: "2026-08-18T03:00:00.000Z" }),
      created_at: "2026-08-18T03:00:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-08-18T09:00:00.000Z" }),
      created_at: "2026-08-18T09:00:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: "2026-08-18T09:45:00.000Z" }),
      created_at: "2026-08-18T09:45:00.000Z",
    },
  ];

  const lunch = extractLunchTimes(logs);
  assert.ok(lunch.lunchOutAt);
  assert.ok(lunch.lunchInAt);
});

test("suggests lunch in on transaction pages while lunch is still open", () => {
  const lunchOutAt = "2026-09-08T09:52:00.000Z";
  const logs = [
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: lunchOutAt }),
      created_at: lunchOutAt,
    },
  ];
  const now = Date.parse("2026-09-08T10:48:00.000Z");

  assert.equal(isLunchInSuggestionPath("/management/new-order"), true);
  assert.equal(isLunchInSuggestionPath("/management/product-catalogue"), true);
  assert.equal(isLunchInSuggestionPath("/management/daily-visit-report"), false);
  assert.equal(shouldSuggestLunchIn({
    userLogs: logs,
    pathname: "/management/new-order",
    now,
  }), true);
  assert.equal(shouldSuggestLunchIn({
    userLogs: logs,
    pathname: "/management/daily-visit-report",
    now,
  }), false);

  const storage = new Map();
  const fakeStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  };
  dismissLunchInSuggestion(Date.parse(lunchOutAt), fakeStorage);
  assert.equal(shouldSuggestLunchIn({
    userLogs: logs,
    pathname: "/management/new-order",
    now,
    dismissedLunchOutTs: Date.parse(lunchOutAt),
  }), false);
});

test("isOnLunchBreak is true after lunch out and false after lunch in", () => {
  const logs = [
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-08-18T09:00:00.000Z" }),
      created_at: "2026-08-18T09:00:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: "2026-08-18T09:45:00.000Z" }),
      created_at: "2026-08-18T09:45:00.000Z",
    },
  ];

  assert.equal(isOnLunchBreak(logs.slice(0, 1), Date.parse("2026-08-18T09:30:00.000Z")), true);
  assert.equal(isOnLunchBreak(logs, Date.parse("2026-08-18T10:00:00.000Z")), false);
});

test("isWithinActiveWorkSession follows login-lunch-logout windows", () => {
  const loginAt = "2026-08-18T03:00:00.000Z";
  const logs = [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: loginAt }),
      created_at: loginAt,
    },
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-08-18T09:00:00.000Z" }),
      created_at: "2026-08-18T09:00:00.000Z",
    },
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: "2026-08-18T09:45:00.000Z" }),
      created_at: "2026-08-18T09:45:00.000Z",
    },
  ];

  assert.equal(
    isWithinActiveWorkSession({
      loginAt,
      logoutAt: null,
      userLogs: logs,
      now: new Date("2026-08-18T08:00:00.000Z"),
    }),
    true,
  );

  assert.equal(
    isWithinActiveWorkSession({
      loginAt,
      logoutAt: null,
      userLogs: logs,
      now: new Date("2026-08-18T09:30:00.000Z"),
    }),
    false,
  );

  assert.equal(
    isWithinActiveWorkSession({
      loginAt,
      logoutAt: null,
      userLogs: logs,
      now: new Date("2026-08-18T11:00:00.000Z"),
    }),
    true,
  );

  assert.equal(
    isWithinActiveWorkSession({
      loginAt,
      logoutAt: "2026-08-18T13:00:00.000Z",
      userLogs: logs,
      now: new Date("2026-08-18T12:00:00.000Z"),
    }),
    false,
  );
});

test("shouldRemindLunchPunchNoon starts at 12:00 KSA until lunch is fully punched", () => {
  const loginAt = "2026-09-09T05:00:00.000Z";
  const logs = [
    {
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: loginAt }),
      created_at: loginAt,
    },
  ];

  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: logs,
    now: new Date("2026-09-09T08:59:00.000Z"),
  }), false);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: logs,
    now: new Date("2026-09-09T09:00:00.000Z"),
  }), true);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt: null,
    userLogs: [],
    now: new Date("2026-09-09T09:00:00.000Z"),
  }), false);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    logoutAt: "2026-09-09T14:00:00.000Z",
    userLogs: logs,
    now: new Date("2026-09-09T09:00:00.000Z"),
  }), false);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: logs,
    now: new Date("2026-09-11T09:00:00.000Z"),
  }), false);

  const lunchOutLogs = [
    ...logs,
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: "2026-09-09T09:05:00.000Z" }),
      created_at: "2026-09-09T09:05:00.000Z",
    },
  ];
  assert.equal(getLunchPunchProgress(lunchOutLogs).complete, false);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: lunchOutLogs,
    now: new Date("2026-09-09T09:10:00.000Z"),
  }), true);

  const completeLogs = [
    ...lunchOutLogs,
    {
      entry_type: "LUNCH_BREAK_IN",
      note: JSON.stringify({ captured_at: "2026-09-09T09:40:00.000Z" }),
      created_at: "2026-09-09T09:40:00.000Z",
    },
  ];
  assert.equal(getLunchPunchProgress(completeLogs).complete, true);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: completeLogs,
    now: new Date("2026-09-09T09:45:00.000Z"),
  }), false);

  const storage = new Map();
  const fakeStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  };
  dismissLunchPunchNoonReminder("2026-09-09", fakeStorage);
  assert.equal(shouldRemindLunchPunchNoon({
    loginAt,
    userLogs: logs,
    now: new Date("2026-09-09T09:00:00.000Z"),
    dismissedDate: "2026-09-09",
  }), false);

  const copy = getLunchPunchNoonReminderMessage();
  assert.match(copy.title, /Punch lunch out\/in/);
  assert.match(copy.title, /سجّل خروج الغداء/);
  assert.match(copy.body, /without fail/);
  assert.match(copy.body, /دون تأخير/);
});

test("shouldSendLunchBreakReminder is true after 3 hours on lunch", () => {
  const lunchOutAt = "2026-08-18T09:00:00.000Z";
  const logs = [
    {
      entry_type: "LUNCH_BREAK_OUT",
      note: JSON.stringify({ captured_at: lunchOutAt }),
      created_at: lunchOutAt,
    },
  ];

  assert.equal(
    shouldSendLunchBreakReminder(logs, new Date("2026-08-18T11:30:00.000Z")),
    false,
  );

  assert.equal(
    shouldSendLunchBreakReminder(logs, new Date("2026-08-18T12:00:00.000Z")),
    true,
  );

  assert.equal(
    getOpenLunchBreakOutTimestamp([
      ...logs,
      {
        entry_type: "LUNCH_BREAK_IN",
        note: JSON.stringify({ captured_at: "2026-08-18T12:30:00.000Z" }),
        created_at: "2026-08-18T12:30:00.000Z",
      },
    ], Date.parse("2026-08-18T13:00:00.000Z")),
    0,
  );
});

test("deriveActivityStatus marks idle users without recent transactions", () => {
  const loginAt = "2026-08-18T03:00:00.000Z";
  const now = new Date("2026-08-18T12:00:00.000Z");
  const reportDate = getKsaDateString(now);

  const status = deriveActivityStatus({
    loginAt,
    logoutAt: null,
    userLogs: [
      {
        entry_type: "VISIT_REPORT",
        note: JSON.stringify({ captured_at: "2026-08-18T03:10:00.000Z" }),
        created_at: "2026-08-18T03:10:00.000Z",
      },
    ],
    collections: [],
    orders: [],
    reportDate,
    now,
  });

  assert.equal(status, "idle");
});

test("deriveActivityStatus marks active users with recent transactions", () => {
  const loginAt = "2026-08-18T03:00:00.000Z";
  const now = new Date("2026-08-18T12:00:00.000Z");
  const reportDate = getKsaDateString(now);

  const status = deriveActivityStatus({
    loginAt,
    logoutAt: null,
    userLogs: [
      {
        entry_type: "VISIT_REPORT",
        note: JSON.stringify({ captured_at: "2026-08-18T11:45:00.000Z" }),
        created_at: "2026-08-18T11:45:00.000Z",
      },
    ],
    collections: [],
    orders: [],
    reportDate,
    now,
  });

  assert.equal(status, "active");
});

test("shouldSendLateLoginReminder starts at 11:00 KSA and skips login, Friday, and after hours", () => {
  assert.equal(shouldSendLateLoginReminder({
    loginAt: null,
    now: new Date("2026-09-06T07:59:00.000Z"),
  }), false);
  assert.equal(shouldSendLateLoginReminder({
    loginAt: null,
    now: new Date("2026-09-06T08:00:00.000Z"),
  }), true);
  assert.equal(shouldSendLateLoginReminder({
    loginAt: "2026-09-06T05:00:00.000Z",
    now: new Date("2026-09-06T08:00:00.000Z"),
  }), false);
  assert.equal(shouldSendLateLoginReminder({
    loginAt: null,
    now: new Date("2026-09-04T08:00:00.000Z"),
  }), false);
  assert.equal(shouldSendLateLoginReminder({
    loginAt: null,
    now: new Date("2026-09-06T19:00:00.000Z"),
  }), false);
  assert.equal(lateLoginReminderSlot(new Date("2026-09-06T08:00:00.000Z")), 0);
  assert.equal(lateLoginReminderSlot(new Date("2026-09-06T08:29:00.000Z")), 0);
  assert.equal(lateLoginReminderSlot(new Date("2026-09-06T08:30:00.000Z")), 1);
});

test("shouldEmailInactivity is false until 100 minutes without activity", () => {
  const loginAt = "2026-08-18T03:00:00.000Z";

  assert.equal(
    shouldEmailInactivity({
      loginAt,
      logoutAt: null,
      userLogs: [],
      now: new Date("2026-08-18T04:39:00.000Z"),
    }),
    false,
  );

  assert.equal(
    shouldEmailInactivity({
      loginAt,
      logoutAt: null,
      userLogs: [],
      now: new Date("2026-08-18T04:40:00.000Z"),
    }),
    false,
  );

  assert.equal(
    shouldEmailInactivity({
      loginAt,
      logoutAt: null,
      userLogs: [],
      now: new Date("2026-08-18T05:30:00.000Z"),
    }),
    true,
  );

  assert.equal(
    shouldEmailInactivity({
      loginAt,
      logoutAt: null,
      userLogs: [],
      now: new Date("2026-08-18T19:00:00.000Z"),
    }),
    false,
  );
});

test("shouldWarnInactivity ignores lunch break and ended workdays", () => {
  const loginAt = "2026-08-18T03:00:00.000Z";
  const now = new Date("2026-08-18T12:00:00.000Z");
  const staleVisit = {
    entry_type: "VISIT_REPORT",
    note: JSON.stringify({ captured_at: "2026-08-18T03:10:00.000Z" }),
    created_at: "2026-08-18T03:10:00.000Z",
  };

  assert.equal(
    shouldWarnInactivity({
      loginAt,
      logoutAt: "2026-08-18T13:00:00.000Z",
      userLogs: [staleVisit],
      now,
    }),
    false,
  );

  assert.equal(
    shouldWarnInactivity({
      loginAt,
      logoutAt: null,
      userLogs: [
        staleVisit,
        {
          entry_type: "LUNCH_BREAK_OUT",
          note: JSON.stringify({ captured_at: "2026-08-18T11:30:00.000Z" }),
          created_at: "2026-08-18T11:30:00.000Z",
        },
      ],
      now,
    }),
    false,
  );
});

test("calculateWorkingHoursMinutes sums login to lunch out and lunch in to logout", () => {
  const minutes = calculateWorkingHoursMinutes({
    loginAt: "2026-08-18T03:00:00.000Z",
    lunchOutAt: "2026-08-18T09:00:00.000Z",
    lunchInAt: "2026-08-18T09:45:00.000Z",
    logoutAt: "2026-08-18T13:00:00.000Z",
  });

  assert.equal(minutes, 555);
  assert.equal(formatWorkingHours(minutes), "9h 15m");
});

test("calculateWorkingHoursMinutes uses openEndedAt when logout is missing", () => {
  const minutes = calculateWorkingHoursMinutes({
    loginAt: "2026-08-18T03:00:00.000Z",
    lunchOutAt: "2026-08-18T09:00:00.000Z",
    lunchInAt: "2026-08-18T09:45:00.000Z",
    logoutAt: null,
    openEndedAt: "2026-08-18T12:00:00.000Z",
  });

  assert.equal(minutes, 495);
});

test("calculateWorkingHoursMinutes falls back to login to logout without lunch", () => {
  const minutes = calculateWorkingHoursMinutes({
    loginAt: "2026-08-18T03:00:00.000Z",
    lunchOutAt: null,
    lunchInAt: null,
    logoutAt: "2026-08-18T13:00:00.000Z",
  });

  assert.equal(minutes, 600);
  assert.equal(formatWorkingHours(minutes), "10h");
});

test("formatWorkingHours returns dash when no minutes", () => {
  assert.equal(formatWorkingHours(null), "-");
  assert.equal(formatWorkingHours(0), "-");
});

test("shouldCaptureIdleGpsPing waits for 15 minutes of inactivity", () => {
  const loginTs = Date.parse("2026-08-19T09:00:00.000Z");

  assert.equal(
    shouldCaptureIdleGpsPing({
      now: loginTs + 10 * 60 * 1000,
      lastActivityTs: loginTs,
      lastGpsPingTs: loginTs,
      idleMs: BACKGROUND_GPS_IDLE_MS,
    }),
    false,
  );

  assert.equal(
    shouldCaptureIdleGpsPing({
      now: loginTs + 16 * 60 * 1000,
      lastActivityTs: loginTs,
      lastGpsPingTs: loginTs,
      idleMs: BACKGROUND_GPS_IDLE_MS,
    }),
    true,
  );
});

test("shouldCaptureIdleGpsPing skips when a recent ping already happened", () => {
  const loginTs = Date.parse("2026-08-19T09:00:00.000Z");
  const pingTs = loginTs + 16 * 60 * 1000;

  assert.equal(
    shouldCaptureIdleGpsPing({
      now: pingTs + 5 * 60 * 1000,
      lastActivityTs: loginTs,
      lastGpsPingTs: pingTs,
      idleMs: BACKGROUND_GPS_IDLE_MS,
    }),
    false,
  );
});

test("areActivityRemindersEnabled defaults on and can be turned off per user", () => {
  assert.equal(areActivityRemindersEnabled(undefined), true);
  assert.equal(areActivityRemindersEnabled({}), true);
  assert.equal(areActivityRemindersEnabled({ activity_reminders_enabled: true }), true);
  assert.equal(areActivityRemindersEnabled({ activity_reminders_enabled: false }), false);
  assert.equal(areActivityRemindersEnabled(false), false);
});

test("inactivity prompt snooze persists across reads", () => {
  const storage = new Map();
  const mockStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const now = 1_700_000_000_000;

  assert.equal(isInactivityPromptSnoozed(now, mockStorage), false);

  snoozeInactivityPrompt(5 * 60 * 1000, now, mockStorage);

  assert.equal(readInactivityPromptSnoozeUntil(mockStorage), now + 5 * 60 * 1000);
  assert.equal(isInactivityPromptSnoozed(now + 60 * 1000, mockStorage), true);
  assert.equal(isInactivityPromptSnoozed(now + 6 * 60 * 1000, mockStorage), false);

  writeInactivityPromptSnoozeUntil(now + 15 * 60 * 1000, mockStorage);
  assert.equal(isInactivityPromptSnoozed(now + 10 * 60 * 1000, mockStorage), true);
});

test("collectWorkdaysNeedingAutoClose closes past days and waits until 23:59 for today", () => {
  const userId = "user-1";
  const logs = [
    {
      user_id: userId,
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: "2026-08-24T06:00:00.000Z" }),
      created_at: "2026-08-24T06:00:00.000Z",
    },
    {
      user_id: userId,
      entry_type: "MORNING_ATTENDANCE",
      note: JSON.stringify({ captured_at: "2026-08-25T06:00:00.000Z" }),
      created_at: "2026-08-25T06:00:00.000Z",
    },
  ];

  const nextDayMorning = new Date("2026-08-26T06:00:00.000Z");
  const pendingPast = collectWorkdaysNeedingAutoClose(logs, nextDayMorning);
  assert.deepEqual(pendingPast, [
    { userId, day: "2026-08-24" },
    { userId, day: "2026-08-25" },
  ]);

  const sameDayBeforeCutoff = new Date("2026-08-25T18:00:00.000Z");
  const pendingSameDayEarly = collectWorkdaysNeedingAutoClose(logs, sameDayBeforeCutoff, userId);
  assert.deepEqual(pendingSameDayEarly, [{ userId, day: "2026-08-24" }]);

  const sameDayAtCutoff = new Date("2026-08-25T20:59:00.000Z");
  const pendingSameDayLate = collectWorkdaysNeedingAutoClose(
    logs.filter((row) => row.note.includes("2026-08-25")),
    sameDayAtCutoff,
    userId,
  );
  assert.deepEqual(pendingSameDayLate, [{ userId, day: "2026-08-25" }]);
});

test("lunch punch buttons stay available after login until both punches are saved", () => {
  assert.deepEqual(lunchPunchButtons({ attendanceRequired: false, loginAt: "2026-10-20T06:30:00.000Z" }), {
    showLunchOut: false,
    showLunchIn: false,
    lunchOutEnabled: false,
    lunchInEnabled: false,
  });
  assert.deepEqual(lunchPunchButtons({ attendanceRequired: true }), {
    showLunchOut: false,
    showLunchIn: false,
    lunchOutEnabled: false,
    lunchInEnabled: false,
  });
  assert.deepEqual(lunchPunchButtons({
    attendanceRequired: true,
    loginAt: "2026-10-20T06:30:00.000Z",
  }), {
    showLunchOut: true,
    showLunchIn: true,
    lunchOutEnabled: true,
    lunchInEnabled: false,
  });
  assert.deepEqual(lunchPunchButtons({
    attendanceRequired: true,
    loginAt: "2026-10-20T06:30:00.000Z",
    lunchOutAt: "2026-10-20T09:00:00.000Z",
  }), {
    showLunchOut: false,
    showLunchIn: true,
    lunchOutEnabled: false,
    lunchInEnabled: true,
  });
  assert.deepEqual(lunchPunchButtons({
    attendanceRequired: true,
    loginAt: "2026-10-20T06:30:00.000Z",
    lunchOutAt: "2026-10-20T09:00:00.000Z",
    lunchInAt: "2026-10-20T10:00:00.000Z",
  }), {
    showLunchOut: false,
    showLunchIn: false,
    lunchOutEnabled: false,
    lunchInEnabled: false,
  });
});

test("a second lunch punch stays claimed until the saved time is known", () => {
  const first = acceptLunchPunch({ inFlight: false, saved: {} }, "LUNCH_BREAK_OUT");
  assert.equal(first.accepted, true);
  assert.equal(acceptLunchPunch(first.guard, "LUNCH_BREAK_OUT").accepted, false);

  const done = completeLunchPunch(first.guard, "LUNCH_BREAK_OUT", "2026-10-20T09:00:00.000Z");
  assert.equal(done.inFlight, false);
  assert.equal(acceptLunchPunch(done, "LUNCH_BREAK_OUT").accepted, false);

  const times = mergeLunchPunchTimes({}, done.saved);
  assert.deepEqual(lunchPunchButtons({
    attendanceRequired: true,
    loginAt: "2026-10-20T06:30:00.000Z",
    ...times,
  }), {
    showLunchOut: false,
    showLunchIn: true,
    lunchOutEnabled: false,
    lunchInEnabled: true,
  });
});

test("buildAutoCloseEndOfDayPayload stores auto-closed logout at 11:59 PM KSA", () => {
  const payload = buildAutoCloseEndOfDayPayload("user-1", "2026-08-25");
  assert.equal(payload.created_at, "2026-08-25T20:59:59.999Z");
  assert.equal(JSON.parse(payload.note).autoClosed, true);
});
