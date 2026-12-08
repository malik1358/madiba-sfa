import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCollectionVisitSummary,
  buildStoredCollectionVisitSummary,
  isArabicLocalizedCollectionSummary,
  isPriorityCollectionVisit,
  patchCollectionVisitSummaryEnglishRemark,
  patchCollectionVisitSummaryVisitDistance,
  patchCollectionVisitSummaryVisitNumber,
} from "../app/lib/collectionVisitSummary.js";

test("isPriorityCollectionVisit marks high and medium probability as priority", () => {
  assert.equal(isPriorityCollectionVisit({ probabilityLabel: "High" }).isPriority, true);
  assert.equal(isPriorityCollectionVisit({ probabilityLabel: "Medium" }).isPriority, true);
  assert.equal(isPriorityCollectionVisit({ probabilityLabel: "Low" }).isPriority, false);
  assert.equal(isPriorityCollectionVisit({ queuePriority: 4 }).isPriority, true);
});

test("buildStoredCollectionVisitSummary uses queue salesman, not collector scheduled_by_name", () => {
  const summary = buildStoredCollectionVisitSummary(
    {
      customer_name: "1224 RAWAAT MAZAYA GIFT LUXURIES TRADING CO.",
      customer_code: "1224",
      salesman_name: "AHMED NABIL",
      outstanding_0_30: 0,
      outstanding_30_60: 61312.25,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 14795.35,
    },
    {
      visit_outcome: "ASKED_COME_LATER",
      payment_status: "PROMISED",
      receipt_mode: "CASH",
      next_visit_at: "2026-09-27",
      remark_arabic: "غير موجود",
      remark_english: "unavailable",
      scheduled_by_name: "collector",
      queue_priority: 6,
      probability_label: "High",
      visit_number_for_day: 10,
    },
  );

  assert.match(summary, /Salesman: AHMED NABIL/);
  assert.doesNotMatch(summary, /Salesman: collector/);
});

test("buildCollectionVisitSummary includes queue priority and outstanding buckets", () => {
  const summary = buildCollectionVisitSummary(
    {
      customer_name: "Acme Trading",
      customer_code: "1009",
      salesman_name: "Junaid",
      outstanding_0_30: 1000,
      outstanding_30_60: 2000,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "FUNDS_RECEIVED",
      amountReceived: "500",
      receiptMode: "CASH",
      nextVisitAt: "2026-08-30",
      remarkArabic: "",
      remarkEnglish: "",
    },
    { queuePriority: 3, visitNumberForDay: 2 },
  );

  assert.match(summary, /Queue priority: 3/);
  assert.match(summary, /Customer: Acme Trading/);
  assert.match(summary, /0-30: 1,000/);
  assert.match(summary, /Visit number today: 2/);
  assert.match(summary, />120: 0\n\nDistance from customer: -/);
  assert.match(summary, /Est\. waiting: -\n\nTime on field: -/);
  assert.match(summary, /Distance from customer: -/);
  assert.match(summary, /Est. waiting: -/);
  assert.ok(summary.trimEnd().endsWith("GPS: -"));
});

test("buildCollectionVisitSummary includes working hours till the visit", () => {
  const summary = buildCollectionVisitSummary(
    {
      customer_name: "Acme Trading",
      customer_code: "1009",
      salesman_name: "Junaid",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "FUNDS_RECEIVED",
      amountReceived: "100",
      receiptMode: "CASH",
      nextVisitAt: "2026-08-30",
    },
    {
      workingHours: { known: true, value: "3h 26m", minutes: 206 },
      visitAt: "2026-09-07T15:00:00.000Z",
    },
  );

  assert.match(summary, /Est\. waiting: -\n\nTime on field: 3h 26m/);
  assert.ok(summary.trimEnd().endsWith("GPS: -"));
});

test("buildCollectionVisitSummary includes last visit date, outcome, remarks, and amount when present", () => {
  const summary = buildCollectionVisitSummary(
    {
      customer_name: "1071C ART MART LIMITED",
      customer_code: "1071C",
      salesman_name: "Ahmed Nabil",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 1609.65,
    },
    {
      visitOutcome: "ASKED_COME_LATER",
      amountReceived: "0",
      receiptMode: "",
      nextVisitAt: "2026-09-14",
      remarkArabic: "سوف يتم التحويل اليوم باذن الله",
      remarkEnglish: "The transfer will be done today, God willing",
    },
    {
      visitNumberForDay: 33,
      probabilityLabel: "Medium",
      visitAt: "2026-09-14T08:15:00.000Z",
      lastVisit: {
        saved_at: "2026-09-10T10:00:00.000Z",
        visit_outcome: "FUNDS_RECEIVED",
        amount_received: 250,
        remark_arabic: "تم التحصيل جزئياً",
        remark_english: "Partial collection completed",
      },
    },
  );

  assert.match(summary, /Last visit date: 10\/09\/2026/);
  assert.match(summary, /Last visit outcome: Funds received/);
  assert.match(summary, /Last visit amount received: 250/);
  assert.match(summary, /Last visit remark \(Arabic\): تم التحصيل جزئياً/);
  assert.match(summary, /Last visit remark \(English\): Partial collection completed/);
  assert.match(summary, /Visit number today: 33\./);
  assert.match(summary, /Visit date\/time: 14\/09\/2026, 11:15/);
  assert.match(summary, /Est\. waiting: -\n\nLast visit date: 10\/09\/2026, 13:00\./);
  assert.doesNotMatch(summary, /Visit number today: 33\.\nLast visit date:/);
  assert.doesNotMatch(summary, /Last visit date:[\s\S]*Outstanding:/);
  assert.ok(summary.trimEnd().endsWith("GPS: -"));
});

test("buildCollectionVisitSummary places GPS after last visit and day totals", () => {
  const summary = buildCollectionVisitSummary(
    {
      customer_name: "1094 BLUE CRYSTAL STATIONERY",
      customer_code: "1094",
      salesman_name: "Junaid",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 2961.25,
      outstanding_91_120: 228.8,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "FUNDS_RECEIVED",
      amountReceived: "3190",
      receiptMode: "CASH",
      nextVisitAt: "2026-09-14",
    },
    {
      visitNumberForDay: 11,
      queuePriority: 10,
      probabilityLabel: "Medium",
      lastVisit: {
        saved_at: "2026-09-13T10:00:00.000Z",
        visit_outcome: "FUNDS_RECEIVED",
        amount_received: 3190,
      },
      visitDistance: {
        latitude: 24.674411,
        longitude: 46.728291,
        distanceFromCustomerKm: 0.15,
        distanceFromPreviousKm: 0.02,
        waitingMinutes: 1,
      },
    },
  );

  const visitNumberIndex = summary.indexOf("Visit number today: 11.");
  const outstandingIndex = summary.indexOf("Outstanding:");
  const gpsIndex = summary.indexOf("GPS:");
  const lastVisitIndex = summary.indexOf("Last visit date:");

  assert.ok(visitNumberIndex > 0);
  assert.ok(outstandingIndex > visitNumberIndex);
  assert.ok(lastVisitIndex > outstandingIndex);
  assert.ok(gpsIndex > lastVisitIndex);
  assert.match(summary, /Est\. waiting: 1 min\n\nLast visit date: 13\/09\/2026, 13:00\./);
  assert.match(summary, /Last visit amount received: 3,190\.\n\nTime on field: -/);
  assert.match(
    summary,
    /Time on field: -[\s\S]*GPS: https:\/\/maps\.google\.com\/\?q=24\.674411,46\.728291 $/,
  );
});

test("buildCollectionVisitSummary omits last visit amount when zero and skips empty last visit", () => {
  const withoutAmount = buildCollectionVisitSummary(
    {
      customer_name: "Acme",
      customer_code: "1009",
      salesman_name: "Junaid",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "ASKED_COME_LATER",
      amountReceived: "0",
      nextVisitAt: "2026-09-14",
    },
    {
      lastVisit: {
        saved_at: "2026-09-01T08:00:00.000Z",
        visit_outcome: "ASKED_COME_LATER",
        amount_received: 0,
        remark_arabic: "لاحقاً",
        remark_english: "Later",
      },
    },
  );

  assert.match(withoutAmount, /Last visit date: 01\/09\/2026/);
  assert.match(withoutAmount, /Last visit outcome: Asked to come later/);
  assert.doesNotMatch(withoutAmount, /Last visit amount received/);
  assert.match(withoutAmount, /Last visit remark \(Arabic\): لاحقاً/);

  const withoutLastVisit = buildCollectionVisitSummary(
    {
      customer_name: "Acme",
      customer_code: "1009",
      salesman_name: "Junaid",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "ASKED_COME_LATER",
      amountReceived: "0",
      nextVisitAt: "2026-09-14",
    },
    {},
  );

  assert.doesNotMatch(withoutLastVisit, /Last visit date/);
});

test("patchCollectionVisitSummaryVisitNumber replaces stale visit numbers in stored summaries", () => {
  const stored = `Customer: Khaled Waleed Bin Salem Al Mahri Electronic Est.
Queue priority: 12.
Payment probability: High.
Code: 1164C
Salesman: Abdul Rehman
Outcome: Funds received
Amount received: 1,500.
Receipt mode: Cash.
Next visit: 31/08/2026.
Visit number today: 1.
Outstanding:
0-30: 0
31-60: 0
61-90: 0
91-120: 0
>120: 5,311`;

  const patched = patchCollectionVisitSummaryVisitNumber(stored, 11);
  assert.match(patched, /^Visit number today: 11\.$/m);
  assert.doesNotMatch(patched, /^Visit number today: 1\.$/m);
});

test("patchCollectionVisitSummaryVisitDistance replaces wrong waiting with report value", () => {
  const stored = `Customer: 1216C Qaryah Sweileh Trading Company
Queue priority: 1.
Payment probability: High.
Code: 1216C
Salesman: Osama
Outcome: Asked to come later
Next visit: 12/09/2026.
Visit number today: 6.
Outstanding:
0-30: 0
31-60: 0
61-90: 0
91-120: 0
>120: 13,332.97

Distance from customer: 0.34 km
Distance from previous: 27.69 km
Est. waiting: 4h 22m

Last visit date: 10/09/2026.
Last visit outcome: Funds received.`;

  const patched = patchCollectionVisitSummaryVisitDistance(stored, {
    distanceFromCustomerKm: 0.34,
    distanceFromPreviousKm: 0.34,
    waitingMinutes: 39,
  });

  assert.match(patched, /Distance from customer: 0\.34 km/);
  assert.match(patched, /Distance from previous: 0\.34 km/);
  assert.match(patched, /Est\. waiting: 39 min/);
  assert.doesNotMatch(patched, /4h 22m/);
  assert.doesNotMatch(patched, /27\.69 km/);
  assert.match(patched, /Est\. waiting: 39 min\n\nLast visit date: 10\/09\/2026\./);
  assert.match(patched, /Last visit outcome: Funds received\./);
  assert.ok(patched.trimEnd().endsWith("GPS: -"));
});

test("isArabicLocalizedCollectionSummary detects Arabic WhatsApp labels", () => {
  assert.equal(
    isArabicLocalizedCollectionSummary(`العميل: 1077 Asrar\nملاحظة بالعربية: تم استلام 1000.`),
    true,
  );
  assert.equal(
    isArabicLocalizedCollectionSummary(`Customer: 1077 Asrar\nRemark (English): 1000 received.`),
    false,
  );
});

test("patchCollectionVisitSummaryVisitDistance replaces Arabic distance block instead of duplicating", () => {
  const stored = `العميل: 1077 Asrar Al Madinah Company for Accessories
أولوية الزيارة: 11.
الكود: 1077
النتيجة: تم استلام مبلغ
ملاحظة بالعربية: تم استلام 1000.
الملاحظة بالانجليزية: 1000 received.
المديونية:
0-30: 0

GPS: https://maps.google.com/?q=24.626017,46.66654
المسافة من العميل: 0.00 km
المسافة من السابق: 0.00 km
وقت الانتظار التقديري: -`;

  const patched = patchCollectionVisitSummaryVisitDistance(stored, {
    latitude: 24.626017,
    longitude: 46.66654,
    distanceFromCustomerKm: 0,
    distanceFromPreviousKm: 2.4,
    waitingMinutes: null,
  });

  assert.match(patched, /Distance from customer: 0\.00 km/);
  assert.match(patched, /Distance from previous: 2\.40 km/);
  assert.match(patched, /Est\. waiting: -/);
  assert.doesNotMatch(patched, /المسافة من العميل/);
  assert.equal((patched.match(/Distance from customer:/g) || []).length, 1);
  assert.equal((patched.match(/GPS:/g) || []).length, 1);
});

test("buildCollectionVisitSummary always uses English remark labels", () => {
  const summary = buildCollectionVisitSummary(
    {
      customer_name: "1077 Asrar Al Madinah Company for Accessories",
      customer_code: "1077",
      salesman_name: "ST106  Mr George",
      outstanding_0_30: 0,
      outstanding_30_60: 0,
      outstanding_61_90: 3336.15,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
    },
    {
      visitOutcome: "FUNDS_RECEIVED",
      amountReceived: "1000",
      receiptMode: "CASH",
      nextVisitAt: "2026-11-01",
      remarkArabic: "تم استلام 1000",
      remarkEnglish: "1000 received",
    },
    {
      queuePriority: 11,
      probabilityLabel: "High",
      visitNumberForDay: 1,
      visitAt: "2026-11-01T05:56:00.000Z",
    },
  );

  assert.match(summary, /^Customer: 1077 Asrar/m);
  assert.match(summary, /^Remark \(Arabic\): تم استلام 1000\./m);
  assert.match(summary, /^Remark \(English\): 1000 received\./m);
  assert.doesNotMatch(summary, /ملاحظة بالعربية/);
  assert.doesNotMatch(summary, /الملاحظة بالانجليزية/);
  assert.match(summary, /^Outcome: Funds received$/m);
});

test("patchCollectionVisitSummaryEnglishRemark replaces stale English remarks", () => {
  const stored = `Customer: 1204C  News Gate Trading Company
Queue priority: 61.
Payment probability: High.
Code: 1204C
Salesman: Junaid
Outcome: Asked to come later
Remark (Arabic): السبب وهو استاذ يوسف صاحب الشركة عنده حالة وفاة حالياً والمكتب الاداري مقفل الحين وسوف يتم الدوام مرة اخرى يوم الاربعاء ان شاء الله.
Remark (English): Will transfer today.
Next visit: 09/09/2026.
Visit number today: 1.
Outstanding:
0-30: 0
31-60: 10,028.85
61-90: 2,850.28
91-120: 0
>120: 0`;

  const corrected = "The reason is Mr. Youssef, the owner of the company, currently has a death case and the administrative office is closed now, and it will be open again on Wednesday, God willing.";
  const patched = patchCollectionVisitSummaryEnglishRemark(stored, corrected);

  assert.match(patched, new RegExp(`^Remark \\(English\\): ${corrected.replace(/\.+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.$`, "m"));
  assert.doesNotMatch(patched, /Remark \(English\): Will transfer today\./);
  assert.doesNotMatch(patched, /\.\.$/m);
  assert.match(patched, /Remark \(Arabic\): السبب وهو استاذ يوسف/);
});
