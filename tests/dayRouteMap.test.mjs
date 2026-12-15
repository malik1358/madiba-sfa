import test from "node:test";
import assert from "node:assert/strict";

import {
  buildDayRoutePoints,
  buildDayRouteSvg,
  buildGooglePlaceUrl,
  buildIdleBubbles,
  buildNamedRouteStops,
  buildWorkdayRouteStops,
  findNearestCustomerWithinMeters,
  idleBubbleRadius,
  idlePlaceForGap,
  IDLE_NEAR_CUSTOMER_METERS,
  longestIdlePlace,
  resolveDayRouteWorkingHours,
} from "../app/lib/dayRouteMap.js";

test("day route map marks GPS pings inside idle gaps as unlogged", () => {
  const points = buildDayRoutePoints(
    [
      { savedAt: "2026-09-01T05:56:00.000Z", transactionType: "MORNING_ATTENDANCE", entryLatitude: 24.71, entryLongitude: 46.67 },
      { savedAt: "2026-09-01T07:00:00.000Z", transactionType: "GPS_PING", entryLatitude: 24.72, entryLongitude: 46.68 },
      { savedAt: "2026-09-01T09:43:00.000Z", transactionType: "COLLECTION_VISIT", entryLatitude: 24.73, entryLongitude: 46.69 },
    ],
    [{ fromAt: "2026-09-01T05:56:00.000Z", toAt: "2026-09-01T09:43:00.000Z", minutes: 227 }],
  );

  assert.equal(points[1].kind, "unlogged");
  assert.equal(points[2].kind, "stop");
  const svg = buildDayRouteSvg(points, {
    idleGaps: [{ fromAt: "2026-09-01T05:56:00.000Z", toAt: "2026-09-01T09:43:00.000Z", minutes: 227 }],
  });
  assert.match(svg, /#dc2626/);
  assert.match(svg, /<path /);
  assert.match(svg, /3h 47m/);
  assert.ok(idleBubbleRadius(200) > idleBubbleRadius(50));
  assert.equal(buildIdleBubbles(points, [{ fromAt: "2026-09-01T05:56:00.000Z", toAt: "2026-09-01T09:43:00.000Z", minutes: 227 }]).length, 1);
});

test("Google place URL includes a labeled pin query", () => {
  const url = buildGooglePlaceUrl({
    latitude: 24.72,
    longitude: 46.68,
    mapLabel: "Unlogged idle near Enjaz Gateway",
  });
  assert.match(url, /google\.com\/maps\?q=/);
  assert.match(url, /Enjaz/);
});

test("longest idle place uses GPS inside the gap and names the customer within 500 m", () => {
  const points = buildDayRoutePoints(
    [
      {
        savedAt: "2026-09-01T08:19:00.000Z",
        transactionType: "COLLECTION_VISIT",
        customerName: "Enjaz Gateway",
        customerCode: "1497",
        entryLatitude: 24.71,
        entryLongitude: 46.67,
        customerLatitude: 24.71,
        customerLongitude: 46.67,
        area: "Al Malaz District",
      },
      {
        savedAt: "2026-09-01T10:00:00.000Z",
        transactionType: "GPS_PING",
        entryLatitude: 24.62,
        entryLongitude: 46.78,
        area: "Al Mashael District",
      },
      {
        savedAt: "2026-09-01T12:39:00.000Z",
        transactionType: "ORDER_SUBMITTED",
        customerName: "Dawood Ahmed",
        customerCode: "1107C",
        entryLatitude: 24.62,
        entryLongitude: 46.78,
        customerLatitude: 24.62,
        customerLongitude: 46.78,
        area: "Al Mashael District",
      },
    ],
    [{ fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 }],
  );

  const idle = longestIdlePlace(points, [
    { fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 },
  ]);
  assert.equal(idle.minutes, 200);
  assert.equal(idle.customerName, "Dawood Ahmed");
  assert.match(idle.label, /Dawood Ahmed/);
  assert.match(idle.mapsUrl, /24\.62/);
  assert.ok(idle.distanceMeters != null && idle.distanceMeters <= IDLE_NEAR_CUSTOMER_METERS);

  const bubbles = buildIdleBubbles(points, [
    { fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 },
  ]);
  assert.equal(bubbles[0].customerName, "Dawood Ahmed");

  const stops = buildNamedRouteStops(points, [
    { fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 },
  ]);
  assert.equal(stops.some((stop) => stop.label.includes("Enjaz Gateway")), true);
  assert.equal(stops.some((stop) => stop.kind === "idle"), true);

  const workdayStops = buildWorkdayRouteStops(points, [
    { fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 },
  ]);
  assert.equal(workdayStops.some((stop) => stop.label.includes("Enjaz Gateway")), false);
  assert.equal(workdayStops.some((stop) => stop.kind === "idle"), true);
});

test("idle bubble keeps area when no day-route customer is within 500 m", () => {
  const gap = { fromAt: "2026-09-01T08:19:00.000Z", toAt: "2026-09-01T12:39:00.000Z", minutes: 200 };
  const points = buildDayRoutePoints(
    [
      {
        savedAt: "2026-09-01T08:19:00.000Z",
        transactionType: "COLLECTION_VISIT",
        customerName: "Enjaz Gateway",
        customerCode: "1497",
        entryLatitude: 24.71,
        entryLongitude: 46.67,
        customerLatitude: 24.71,
        customerLongitude: 46.67,
        area: "Al Malaz District",
      },
      {
        savedAt: "2026-09-01T10:00:00.000Z",
        transactionType: "GPS_PING",
        entryLatitude: 21.486051,
        entryLongitude: 39.189883,
        area: "Al-Balad",
      },
      {
        savedAt: "2026-09-01T12:39:00.000Z",
        transactionType: "ORDER_SUBMITTED",
        customerName: "Far Prospect",
        customerCode: "PROSPECT-OFF-1",
        entryLatitude: 21.5,
        entryLongitude: 39.2,
        customerLatitude: 21.5,
        customerLongitude: 39.2,
        area: "Al-Balad",
      },
    ],
    [gap],
  );

  const idle = idlePlaceForGap(points, gap);
  assert.equal(idle.customerName, "");
  assert.equal(idle.area, "Al-Balad");
  assert.match(idle.label, /Al-Balad/);
  assert.equal(idle.distanceMeters, null);
  assert.equal(findNearestCustomerWithinMeters(points, idle), null);
});

test("idle bubble prefers the closest customer within 500 m over chronological next stop", () => {
  const gap = { fromAt: "2026-09-01T08:00:00.000Z", toAt: "2026-09-01T10:00:00.000Z", minutes: 120 };
  // ~200 m north of idle pin
  const nearbyLat = 21.486051 + 0.0018;
  const nearbyLng = 39.189883;
  const points = buildDayRoutePoints(
    [
      {
        savedAt: "2026-09-01T07:50:00.000Z",
        transactionType: "VISIT_REPORT",
        customerName: "Nearby Shop",
        customerCode: "C1",
        entryLatitude: nearbyLat,
        entryLongitude: nearbyLng,
        customerLatitude: nearbyLat,
        customerLongitude: nearbyLng,
        area: "Al-Balad",
      },
      {
        savedAt: "2026-09-01T09:00:00.000Z",
        transactionType: "GPS_PING",
        entryLatitude: 21.486051,
        entryLongitude: 39.189883,
        area: "Al-Balad",
      },
      {
        savedAt: "2026-09-01T10:00:00.000Z",
        transactionType: "PROSPECT_FOLLOW_UP",
        customerName: "Later Prospect",
        customerCode: "PROSPECT-OFF-FC25E729B93F40B7",
        entryLatitude: 21.5,
        entryLongitude: 39.21,
        customerLatitude: 21.5,
        customerLongitude: 39.21,
        area: "Al-Balad",
      },
    ],
    [gap],
  );

  const idle = idlePlaceForGap(points, gap);
  assert.equal(idle.customerName, "Nearby Shop");
  assert.match(idle.label, /Nearby Shop/);
  assert.ok(!idle.label.includes("Later Prospect"));
  assert.ok(idle.distanceMeters <= IDLE_NEAR_CUSTOMER_METERS);
});

test("workday route stops keep only the first Login and last Logout", () => {
  const points = buildDayRoutePoints([
    { savedAt: "2026-10-13T06:19:00.000Z", transactionType: "MORNING_ATTENDANCE", transactionLabel: "Login", entryLatitude: 24.71, entryLongitude: 46.67 },
    { savedAt: "2026-10-13T07:52:00.000Z", transactionType: "MORNING_ATTENDANCE", transactionLabel: "Login", entryLatitude: 24.72, entryLongitude: 46.68 },
    { savedAt: "2026-10-13T10:27:00.000Z", transactionType: "LUNCH_BREAK_OUT", transactionLabel: "Lunch out", entryLatitude: 24.73, entryLongitude: 46.69 },
    { savedAt: "2026-10-13T13:49:00.000Z", transactionType: "LUNCH_BREAK_IN", transactionLabel: "Lunch in", entryLatitude: 24.74, entryLongitude: 46.70 },
    { savedAt: "2026-10-13T14:58:00.000Z", transactionType: "MORNING_ATTENDANCE", transactionLabel: "Login", entryLatitude: 24.75, entryLongitude: 46.71 },
    { savedAt: "2026-10-13T17:00:00.000Z", transactionType: "END_OF_DAY", transactionLabel: "Logout", entryLatitude: 24.76, entryLongitude: 46.72 },
    { savedAt: "2026-10-13T18:15:00.000Z", transactionType: "END_OF_DAY", transactionLabel: "Logout", entryLatitude: 24.77, entryLongitude: 46.73 },
  ]);

  const stops = buildWorkdayRouteStops(points, []);
  const labels = stops.map((stop) => stop.label);
  assert.equal(labels.filter((label) => /Login/i.test(label)).length, 1);
  assert.match(labels[0], /9:19 am/);
  assert.equal(labels.filter((label) => /Logout/i.test(label)).length, 1);
  assert.match(labels.at(-1), /9:15 pm/);
  assert.equal(labels.filter((label) => /Lunch out/i.test(label)).length, 1);
  assert.equal(labels.filter((label) => /Lunch in/i.test(label)).length, 1);
});

test("resolveDayRouteWorkingHours uses near visits before lunch out and after lunch in", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T06:00:00.000Z", transactionType: "MORNING_ATTENDANCE" },
    { savedAt: "2026-09-07T07:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
    { savedAt: "2026-09-07T07:34:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T09:00:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T10:47:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T12:14:00.000Z", transactionType: "LUNCH_BREAK_IN" },
    { savedAt: "2026-09-07T13:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "COLLECTION_VISIT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T15:40:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: true },
    { savedAt: "2026-09-07T16:10:00.000Z", transactionType: "END_OF_DAY" },
  ]);

  // Morning 07:34→09:00 (1h 26m) + afternoon 13:00→15:00 (2h) = 3h 26m
  // Does not count 09:00→lunch out or lunch in→13:00; far stops ignored
  assert.equal(hours.minutes, 206);
  assert.equal(hours.value, "3h 26m");
});

test("resolveDayRouteWorkingHours ignores login and logout when lunch is missing", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T06:00:00.000Z", type: "MORNING_ATTENDANCE" },
    { savedAt: "2026-09-07T07:34:00.000Z", type: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T16:10:00.000Z", type: "COLLECTION_VISIT" },
    { savedAt: "2026-09-07T17:00:00.000Z", type: "END_OF_DAY" },
  ]);

  assert.equal(hours.value, "8h 36m");
});

test("resolveDayRouteWorkingHours does not extend past the last near visit into lunch or logout", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T08:00:00.000Z", transactionType: "VISIT_REPORT" },
    { savedAt: "2026-09-07T11:00:00.000Z", transactionType: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T12:00:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T13:00:00.000Z", transactionType: "LUNCH_BREAK_IN" },
    { savedAt: "2026-09-07T17:00:00.000Z", transactionType: "END_OF_DAY" },
  ]);

  // Morning only: 08:00→11:00; no near after lunch in
  assert.equal(hours.value, "3h");
});

test("resolveDayRouteWorkingHours auto lunch-in from first near stop after lunch out", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T08:00:00.000Z", transactionType: "COLLECTION_VISIT" },
    { savedAt: "2026-09-07T10:00:00.000Z", transactionType: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T12:00:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "VISIT_REPORT" },
    { savedAt: "2026-09-07T17:00:00.000Z", transactionType: "COLLECTION_VISIT" },
  ]);

  // Morning 08:00→10:00 (2h) + afternoon auto lunch-in 15:00→17:00 (2h)
  assert.equal(hours.value, "4h");
  assert.equal(hours.minutes, 240);
});

test("resolveDayRouteWorkingHours does not auto lunch-in from a far stop after lunch out", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T08:00:00.000Z", transactionType: "COLLECTION_VISIT" },
    { savedAt: "2026-09-07T10:00:00.000Z", transactionType: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T12:00:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T14:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
  ]);

  // Morning 08:00→10:00 only; far afternoon stops never trigger auto lunch-in
  assert.equal(hours.value, "2h");
});

test("resolveDayRouteWorkingHours needs two near afternoon stops for auto lunch-in segment", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T08:00:00.000Z", transactionType: "COLLECTION_VISIT" },
    { savedAt: "2026-09-07T10:00:00.000Z", transactionType: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T12:00:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "VISIT_REPORT" },
  ]);

  // Morning only; one near after lunch out is not a measurable afternoon segment
  assert.equal(hours.value, "2h");
});

test("resolveDayRouteWorkingHours is zero for one near visit each side of lunch", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:34:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T10:47:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T12:14:00.000Z", transactionType: "LUNCH_BREAK_IN" },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "COLLECTION_VISIT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T16:10:00.000Z", transactionType: "END_OF_DAY" },
  ]);

  // One stop before lunch and one after → no measurable segment
  assert.equal(hours.minutes, 0);
  assert.equal(hours.value, "0h");
});

test("resolveDayRouteWorkingHours is zero when only far stops or login/logout exist", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:34:00.000Z", transactionType: "MORNING_ATTENDANCE" },
    { savedAt: "2026-09-07T16:10:00.000Z", transactionType: "END_OF_DAY" },
    { savedAt: "2026-09-07T11:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
  ]);

  assert.equal(hours.minutes, 0);
  assert.equal(hours.value, "0h");
});

test("resolveDayRouteWorkingHours ignores pre-8am KSA near stops and far stops", () => {
  // KSA = UTC+3: 00:24, 06:09, 11:09, 16:50 Far, 18:33
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-06T21:24:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T03:09:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T08:09:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T13:50:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
    { savedAt: "2026-09-07T15:33:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
  ]);

  // No lunch: 11:09 → 18:33 KSA = 7h 24m (far 16:50 excluded; midnight/6am excluded)
  assert.equal(hours.minutes, 444);
  assert.equal(hours.value, "7h 24m");
});

test("resolveDayRouteWorkingHours counts prospect follow-ups as near stops", () => {
  // Basheer 2026-11-21: first after-08:00 stop was PROSPECT_FOLLOW_UP at 09:47,
  // then ORDER_SUBMITTED at 11:06 and VISIT_REPORT at 12:07. WhatsApp used to
  // ignore the prospect stops and start at 11:06 while the Day route showed 09:47.
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-11-20T21:01:44.000Z", transactionType: "MORNING_ATTENDANCE" },
    { savedAt: "2026-11-20T21:32:20.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-11-21T06:47:04.000Z", transactionType: "PROSPECT_FOLLOW_UP", isFarFromCustomer: false },
    { savedAt: "2026-11-21T06:56:34.000Z", transactionType: "PROSPECT_FOLLOW_UP", isFarFromCustomer: false },
    { savedAt: "2026-11-21T07:39:26.000Z", transactionType: "PROSPECT_FOLLOW_UP", isFarFromCustomer: false },
    { savedAt: "2026-11-21T08:06:21.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-11-21T09:07:06.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
  ]);

  assert.equal(hours.minutes, 140);
  assert.equal(hours.value, "2h 20m");
  assert.deepEqual(hours.ranges, [
    { fromAt: "2026-11-21T06:47:04.000Z", toAt: "2026-11-21T09:07:06.000Z" },
  ]);
});

test("resolveDayRouteWorkingHours exposes counted from and to ranges", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:34:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T09:00:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T10:47:00.000Z", transactionType: "LUNCH_BREAK_OUT" },
    { savedAt: "2026-09-07T12:14:00.000Z", transactionType: "LUNCH_BREAK_IN" },
    { savedAt: "2026-09-07T13:00:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T15:00:00.000Z", transactionType: "COLLECTION_VISIT", isFarFromCustomer: false },
  ]);

  assert.deepEqual(hours.ranges, [
    { fromAt: "2026-09-07T07:34:00.000Z", toAt: "2026-09-07T09:00:00.000Z" },
    { fromAt: "2026-09-07T13:00:00.000Z", toAt: "2026-09-07T15:00:00.000Z" },
  ]);
});

test("accepted GPS update counts in working hours when the gap is under two hours", () => {
  const orderOnly = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:50:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T09:48:00.000Z", transactionType: "ORDER_EDITED", isFarFromCustomer: false },
  ]);
  assert.equal(orderOnly.minutes, 0);

  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:50:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    {
      savedAt: "2026-09-07T09:48:00.000Z",
      transactionType: "ORDER_EDITED",
      isFarFromCustomer: false,
      gpsLocationUpdateAccepted: true,
    },
  ]);
  assert.equal(hours.minutes, 118);
  assert.deepEqual(hours.ranges, [
    { fromAt: "2026-09-07T07:50:00.000Z", toAt: "2026-09-07T09:48:00.000Z" },
  ]);

  const excluded = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-07T07:50:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    {
      savedAt: "2026-09-07T10:50:00.000Z",
      transactionType: "ORDER_EDITED",
      isFarFromCustomer: false,
      gpsLocationUpdateAccepted: true,
    },
  ], [{
    fromAt: "2026-09-07T07:50:00.000Z",
    toAt: "2026-09-07T10:50:00.000Z",
    minutes: 180,
  }]);
  assert.equal(excluded.minutes, 0);
  assert.deepEqual(excluded.ranges, []);
});

test("resolveDayRouteWorkingHours excludes idle breaks longer than two hours", () => {
  const entries = [
    { savedAt: "2026-09-07T06:40:00.000Z", transactionType: "VISIT_REPORT" },
    { savedAt: "2026-09-07T08:43:00.000Z", transactionType: "ORDER_SUBMITTED" },
    { savedAt: "2026-09-07T14:18:00.000Z", transactionType: "COLLECTION_VISIT" },
    { savedAt: "2026-09-07T15:46:00.000Z", transactionType: "VISIT_REPORT" },
  ];
  const longGap = {
    fromAt: "2026-09-07T08:43:00.000Z",
    toAt: "2026-09-07T14:18:00.000Z",
    minutes: 335,
  };
  const hours = resolveDayRouteWorkingHours(entries, [longGap]);

  assert.equal(hours.minutes, 211);
  assert.equal(hours.value, "3h 31m");
  assert.deepEqual(hours.ranges, [
    { fromAt: "2026-09-07T06:40:00.000Z", toAt: "2026-09-07T08:43:00.000Z" },
    { fromAt: "2026-09-07T14:18:00.000Z", toAt: "2026-09-07T15:46:00.000Z" },
  ]);
  assert.equal(resolveDayRouteWorkingHours(entries, [{
    ...longGap,
    toAt: "2026-09-07T10:43:00.000Z",
    minutes: 120,
  }]).minutes, 546);
});

test("resolveDayRouteWorkingHours is zero when only pre-8am or far stops exist", () => {
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-06T21:24:00.000Z", transactionType: "ORDER_SUBMITTED", isFarFromCustomer: false },
    { savedAt: "2026-09-07T03:09:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: false },
    { savedAt: "2026-09-07T13:50:00.000Z", transactionType: "VISIT_REPORT", isFarFromCustomer: true },
  ]);

  assert.equal(hours.minutes, 0);
  assert.equal(hours.value, "0h");
});

test("resolveDayRouteWorkingHours is zero for login and auto-logout with only idle GPS", () => {
  // Ahmed Nabil-style day: login 09:05, idle GPS, auto-close 23:59 — no customer visits
  const hours = resolveDayRouteWorkingHours([
    { savedAt: "2026-09-24T06:05:00.000Z", transactionType: "MORNING_ATTENDANCE" },
    { savedAt: "2026-09-24T07:25:00.000Z", transactionType: "GPS_PING" },
    { savedAt: "2026-09-24T16:42:00.000Z", transactionType: "GPS_PING" },
    { savedAt: "2026-09-24T20:59:00.000Z", transactionType: "END_OF_DAY", logoutAutoClosed: true },
  ]);

  assert.equal(hours.minutes, 0);
  assert.equal(hours.value, "0h");
});
