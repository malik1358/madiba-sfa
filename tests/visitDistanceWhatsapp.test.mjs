import test from "node:test";
import assert from "node:assert/strict";

import {
  MADIBA_STORE_LATITUDE,
  MADIBA_STORE_LONGITUDE,
  madibaStoreLabel,
} from "../app/lib/madibaStoreLocation.js";
import {
  findPreviousVisitDistanceAnchors,
  formatVisitDistanceWhatsappLines,
  formatVisitGpsWhatsappLines,
  formatVisitGpsWhatsappValue,
  resolveVisitDistanceMetrics,
  timelineRowFromActivityLog,
} from "../app/lib/visitDistanceWhatsapp.js";

test("formatVisitDistanceWhatsappLines includes the three distance fields without GPS", () => {
  const lines = formatVisitDistanceWhatsappLines({});
  assert.deepEqual(lines, [
    "",
    "Distance from customer: -",
    "Distance from previous: -",
    "Est. waiting: -",
  ]);
  assert.deepEqual(formatVisitGpsWhatsappLines({}), [
    "",
    "GPS: -",
  ]);
});

test("formatVisitGpsWhatsappValue labels MADIBA store entries instead of a Google Maps link", () => {
  assert.equal(
    formatVisitGpsWhatsappValue({
      latitude: MADIBA_STORE_LATITUDE,
      longitude: MADIBA_STORE_LONGITUDE,
    }),
    madibaStoreLabel("en"),
  );
  assert.equal(
    formatVisitGpsWhatsappValue({
      latitude: 24.568242,
      longitude: 46.74084,
    }),
    madibaStoreLabel("en"),
  );
  assert.match(
    formatVisitGpsWhatsappValue({ latitude: 24.72, longitude: 46.72 }),
    /^https:\/\/maps\.google\.com\/\?q=24\.72,46\.72$/,
  );

  const gpsLines = formatVisitGpsWhatsappLines({
    latitude: MADIBA_STORE_LATITUDE,
    longitude: MADIBA_STORE_LONGITUDE,
    distanceFromCustomerKm: 0,
    distanceFromPreviousKm: 0,
    waitingMinutes: null,
  });
  assert.equal(gpsLines[1], `GPS: ${madibaStoreLabel("en")}`);
  assert.doesNotMatch(gpsLines.join("\n"), /google\.com\/maps/);
});

test("resolveVisitDistanceMetrics uses customer GPS, previous GPS, and waiting time", () => {
  const metrics = resolveVisitDistanceMetrics({
    location: { latitude: 24.72, longitude: 46.72 },
    customer: { latitude: 24.721, longitude: 46.721 },
    previousGpsRow: {
      latitude: 24.70,
      longitude: 46.70,
      savedAt: "2026-09-10T07:00:00.000Z",
    },
    previousVisitRow: {
      latitude: 24.70,
      longitude: 46.70,
      savedAt: "2026-09-10T07:00:00.000Z",
      transactionType: "VISIT_REPORT",
    },
    savedAt: "2026-09-10T08:00:00.000Z",
  });

  assert.equal(metrics.latitude, 24.72);
  assert.equal(metrics.longitude, 46.72);
  assert.ok(metrics.distanceFromCustomerKm > 0);
  assert.ok(metrics.distanceFromPreviousKm > 2);
  assert.ok(metrics.waitingMinutes > 0);

  const lines = formatVisitDistanceWhatsappLines(metrics);
  assert.equal(lines[0], "");
  assert.match(lines[1], /Distance from customer: \d+\.\d{2} km/);
  assert.match(lines[2], /Distance from previous: \d+\.\d{2} km/);
  assert.match(lines[3], /Est. waiting:/);
  assert.match(
    formatVisitGpsWhatsappLines(metrics)[1],
    /GPS: https:\/\/maps\.google\.com\/\?q=24\.72,46\.72 $/,
  );
  assert.doesNotMatch(lines.join("\n"), /Est. waiting: -$/);
});

test("formatVisitGpsWhatsappLines keeps a trailing space after Maps pins", () => {
  const distanceLines = formatVisitDistanceWhatsappLines({
    latitude: 26.436174,
    longitude: 50.102497,
    distanceFromCustomerKm: 0.03,
    distanceFromPreviousKm: 0,
    waitingMinutes: null,
  });
  const gpsLines = formatVisitGpsWhatsappLines({
    latitude: 26.436174,
    longitude: 50.102497,
    distanceFromCustomerKm: 0.03,
    distanceFromPreviousKm: 0,
    waitingMinutes: null,
  });
  assert.match(
    distanceLines.join("\n"),
    /Distance from customer: 0\.03 km\nDistance from previous: 0\.00 km\nEst\. waiting: -$/,
  );
  assert.match(
    gpsLines.join("\n"),
    /GPS: https:\/\/maps\.google\.com\/\?q=26\.436174,50\.102497 $/,
  );
});

test("findPreviousVisitDistanceAnchors skips later rows and idle pings for waiting", () => {
  const rows = [
    timelineRowFromActivityLog({
      entry_type: "MORNING_ATTENDANCE",
      created_at: "2026-09-10T06:00:00.000Z",
      note: JSON.stringify({
        captured_at: "2026-09-10T06:00:00.000Z",
        location: { latitude: 24.70, longitude: 46.70 },
      }),
    }),
    {
      savedAt: "2026-09-10T07:00:00.000Z",
      transactionType: "VISIT_REPORT",
      latitude: 24.71,
      longitude: 46.71,
    },
    {
      savedAt: "2026-09-10T07:30:00.000Z",
      transactionType: "GPS_PING",
      latitude: 24.715,
      longitude: 46.715,
    },
    {
      savedAt: "2026-09-10T09:00:00.000Z",
      transactionType: "COLLECTION_VISIT",
      latitude: 24.80,
      longitude: 46.80,
    },
  ];

  const anchors = findPreviousVisitDistanceAnchors(rows, "2026-09-10T08:00:00.000Z");
  assert.equal(anchors.previousGpsRow.transactionType, "GPS_PING");
  assert.equal(anchors.previousVisitRow.transactionType, "VISIT_REPORT");
});

test("resolveVisitDistanceMetrics ignores idle GPS ping at current customer for distance from previous", () => {
  // 1126C-style case: idle pings land at the customer before the visit is saved,
  // so distance-from-last-ping is ~0 while the previous stop was elsewhere.
  const previousVisit = {
    savedAt: "2026-09-14T10:00:00.000Z",
    transactionType: "COLLECTION_VISIT",
    latitude: 24.70,
    longitude: 46.70,
  };
  const idlePingAtCustomer = {
    savedAt: "2026-09-14T10:55:00.000Z",
    transactionType: "GPS_PING",
    latitude: 24.558559,
    longitude: 46.771646,
  };
  const metrics = resolveVisitDistanceMetrics({
    location: { latitude: 24.558559, longitude: 46.771646 },
    customer: { latitude: 24.558559, longitude: 46.771646 },
    previousGpsRow: idlePingAtCustomer,
    previousVisitRow: previousVisit,
    savedAt: "2026-09-14T11:00:00.000Z",
  });

  assert.equal(metrics.distanceFromCustomerKm, 0);
  assert.ok(metrics.distanceFromPreviousKm > 15);
  assert.ok(metrics.waitingMinutes > 0);
  assert.match(
    formatVisitDistanceWhatsappLines(metrics)[2],
    /Distance from previous: \d+\.\d{2} km/,
  );
  assert.doesNotMatch(
    formatVisitDistanceWhatsappLines(metrics)[2],
    /Distance from previous: 0\.00 km/,
  );
});

test("resolveVisitDistanceMetrics matches report waiting when prior collection visit is present", () => {
  // Same customer revisited 39 minutes later at the same GPS (1216C case).
  const previousCollection = {
    savedAt: "2026-09-12T12:03:00.000Z",
    transactionType: "COLLECTION_VISIT",
    latitude: 24.72,
    longitude: 46.72,
  };
  const metrics = resolveVisitDistanceMetrics({
    location: { latitude: 24.72, longitude: 46.72 },
    customer: { latitude: 24.72, longitude: 46.72 },
    previousGpsRow: previousCollection,
    previousVisitRow: previousCollection,
    savedAt: "2026-09-12T12:42:00.000Z",
  });

  assert.equal(metrics.waitingMinutes, 39);
  assert.equal(metrics.distanceFromPreviousKm, 0);
  assert.match(formatVisitDistanceWhatsappLines(metrics)[3], /Est\. waiting: 39 min/);
});

test("findPreviousVisitDistanceAnchors prefers prior collection visit over older field visit", () => {
  const rows = [
    {
      savedAt: "2026-09-12T08:20:00.000Z",
      transactionType: "VISIT_REPORT",
      latitude: 24.72,
      longitude: 46.72,
    },
    {
      savedAt: "2026-09-12T12:02:00.000Z",
      transactionType: "COLLECTION_VISIT",
      latitude: 24.50,
      longitude: 46.50,
    },
    {
      savedAt: "2026-09-12T12:03:00.000Z",
      transactionType: "COLLECTION_VISIT",
      latitude: 24.72,
      longitude: 46.72,
    },
  ];

  const anchors = findPreviousVisitDistanceAnchors(rows, "2026-09-12T12:42:00.000Z");
  assert.equal(anchors.previousVisitRow.savedAt, "2026-09-12T12:03:00.000Z");
  assert.equal(anchors.previousGpsRow.savedAt, "2026-09-12T12:03:00.000Z");
});
