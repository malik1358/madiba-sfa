import { distanceFromCustomerKm } from "./customerLocation.js";
import {
  buildGoogleMapsPointUrl,
  computeWaitingMinutes,
  formatDurationMinutes,
  haversineDistanceKm,
  hasGpsCoordinates,
  isIdleGpsPingTimelineRow,
  parseGpsFromActivityNote,
} from "./geo.js";
import { isAtMadibaStore, madibaStoreLabel } from "./madibaStoreLocation.js";
import { todayAttendanceBounds } from "./morningAttendance.js";

export const VISIT_DISTANCE_ACTIVITY_ENTRY_TYPES = [
  "VISIT_REPORT",
  "ORDER_DRAFT",
  "ORDER_EDITED",
  "ORDER_SUBMITTED",
  "GPS_PING",
  "MORNING_ATTENDANCE",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
  "END_OF_DAY",
  "NOTE",
  "PROSPECT_FOLLOW_UP",
  "PROSPECT_REGISTERED",
];

export const VISIT_DISTANCE_WHATSAPP_LABELS = {
  gps: "GPS",
  distanceFromCustomer: "Distance from customer",
  distanceFromPrevious: "Distance from previous",
  estWaiting: "Est. waiting",
};

function parseActivityNote(note) {
  if (!note) return null;
  if (typeof note === "object") return note;
  try {
    return JSON.parse(note);
  } catch {
    return null;
  }
}

export function formatVisitDistanceKm(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "-";
  return `${number.toFixed(2)} km`;
}

export function formatVisitGpsWhatsappValue(metrics = {}) {
  if (!hasGpsCoordinates(metrics)) return "-";
  const latitude = Number(metrics.latitude);
  const longitude = Number(metrics.longitude);
  // Store-side entries keep GPS on the report only; never share a Google Maps pin.
  if (isAtMadibaStore({ latitude, longitude })) {
    return madibaStoreLabel("en");
  }
  return buildGoogleMapsPointUrl(latitude, longitude);
}

export function formatVisitGpsWhatsappLines(metrics = {}, labels = {}) {
  const resolvedLabels = { ...VISIT_DISTANCE_WHATSAPP_LABELS, ...labels };
  // Trailing space after http(s) pins stops WhatsApp from treating the next
  // character as part of the Maps URL when a share collapses onto one line.
  const gpsValue = formatVisitGpsWhatsappValue(metrics);
  const gpsLineValue = /^https?:\/\//i.test(gpsValue) ? `${gpsValue} ` : gpsValue;
  return [
    "",
    `${resolvedLabels.gps}: ${gpsLineValue}`,
  ];
}

export function formatVisitDistanceWhatsappLines(metrics = {}, labels = {}) {
  const resolvedLabels = { ...VISIT_DISTANCE_WHATSAPP_LABELS, ...labels };
  const waiting = metrics.waitingMinutes == null
    ? "-"
    : formatDurationMinutes(metrics.waitingMinutes);
  // Distance metrics only. Callers append formatVisitGpsWhatsappLines at the
  // absolute end of the share: Android WhatsApp often collapses the message
  // into one line and a mid-body Maps URL then swallows every following field
  // (shown as Distance%20from%20customer… / Last%20visit…).
  return [
    "",
    `${resolvedLabels.distanceFromCustomer}: ${formatVisitDistanceKm(metrics.distanceFromCustomerKm)}`,
    `${resolvedLabels.distanceFromPrevious}: ${formatVisitDistanceKm(metrics.distanceFromPreviousKm)}`,
    `${resolvedLabels.estWaiting}: ${waiting}`,
  ];
}

export function resolveVisitDistanceMetrics({
  location = null,
  customer = {},
  previousGpsRow = null,
  previousVisitRow = null,
  savedAt = "",
} = {}) {
  const distanceFromCustomer = distanceFromCustomerKm(location, customer);
  // Prefer the previous real visit/stop (same anchor as Est. waiting). Idle GPS
  // pings often sit at the current customer and would wrongly report 0.00 km.
  const previousDistanceRow = (
    hasGpsCoordinates(previousVisitRow) ? previousVisitRow : previousGpsRow
  );
  let distanceFromPreviousKm = null;
  if (hasGpsCoordinates(location) && hasGpsCoordinates(previousDistanceRow)) {
    distanceFromPreviousKm = haversineDistanceKm(
      Number(previousDistanceRow.latitude),
      Number(previousDistanceRow.longitude),
      Number(location.latitude),
      Number(location.longitude),
    );
  }

  let waitingMinutes = null;
  if (
    previousVisitRow
    && hasGpsCoordinates(location)
    && hasGpsCoordinates(previousVisitRow)
  ) {
    waitingMinutes = computeWaitingMinutes(
      distanceFromPreviousKm,
      previousVisitRow.savedAt || previousVisitRow.saved_at,
      savedAt,
    );
  }

  const hasVisitGps = hasGpsCoordinates(location);
  return {
    latitude: hasVisitGps ? Number(location.latitude) : null,
    longitude: hasVisitGps ? Number(location.longitude) : null,
    distanceFromCustomerKm: distanceFromCustomer,
    distanceFromPreviousKm,
    waitingMinutes,
  };
}

export function timelineRowFromActivityLog(row) {
  const parsed = parseActivityNote(row?.note) || {};
  const gps = parseGpsFromActivityNote(row?.note) || {};
  return {
    savedAt: parsed.captured_at || parsed.capturedAt || row?.created_at,
    transactionType: String(row?.entry_type || parsed.action || "").trim().toUpperCase(),
    latitude: gps.latitude,
    longitude: gps.longitude,
  };
}

export function timelineRowFromCollectionVisit(row) {
  return {
    savedAt: row?.saved_at || row?.savedAt,
    transactionType: "COLLECTION_VISIT",
    latitude: row?.latitude,
    longitude: row?.longitude,
  };
}

function rowTimestamp(row) {
  const ts = Date.parse(row?.savedAt || row?.saved_at || "");
  return Number.isFinite(ts) ? ts : 0;
}

export function findPreviousVisitDistanceAnchors(rows = [], savedAt = "") {
  const currentTs = Date.parse(savedAt);
  const cutoff = Number.isFinite(currentTs) ? currentTs : Date.now();
  const previousRows = (Array.isArray(rows) ? rows : [])
    .filter((row) => rowTimestamp(row) > 0 && rowTimestamp(row) < cutoff)
    .sort((left, right) => rowTimestamp(left) - rowTimestamp(right));

  let previousGpsRow = null;
  let previousVisitRow = null;
  previousRows.forEach((row) => {
    if (!hasGpsCoordinates(row)) return;
    previousGpsRow = row;
    // Match Collection Report: waiting anchors skip idle GPS pings and require GPS.
    if (!isIdleGpsPingTimelineRow(row)) previousVisitRow = row;
  });

  return { previousGpsRow, previousVisitRow };
}

export async function loadTodayVisitTimelineRows(supabase, userId) {
  if (!supabase || !userId) return [];

  const { startIso, endIso } = todayAttendanceBounds();
  const rows = [];

  try {
    const { data, error } = await supabase
      .from("daily_activity_logs")
      .select("id,user_id,entry_type,note,created_at")
      .eq("user_id", userId)
      .in("entry_type", VISIT_DISTANCE_ACTIVITY_ENTRY_TYPES)
      .gte("created_at", startIso)
      .lte("created_at", endIso)
      .order("created_at", { ascending: true })
      .limit(200);
    if (!error) {
      (data || []).forEach((row) => rows.push(timelineRowFromActivityLog(row)));
    }
  } catch {
    // Ignore missing tables or RLS errors; WhatsApp still includes the fields as "-".
  }

  try {
    const { data, error } = await supabase
      .from("collection_visits")
      .select("id,saved_at,latitude,longitude,created_by")
      .eq("created_by", userId)
      .gte("saved_at", startIso)
      .lte("saved_at", endIso)
      .order("saved_at", { ascending: true })
      .limit(200);
    if (!error) {
      (data || []).forEach((row) => rows.push(timelineRowFromCollectionVisit(row)));
    }
  } catch {
    // Ignore missing tables or RLS errors.
  }

  return rows.sort((left, right) => rowTimestamp(left) - rowTimestamp(right));
}

export async function loadVisitDistanceMetrics({
  supabase,
  userId,
  location = null,
  customer = {},
  savedAt = "",
  // Field collection saves should not wait on activity-timeline reads.
  // Distance-from-customer still works from GPS + customer coords; the
  // payment-collections API recomputes previous-visit distance on sync.
  skipTimeline = false,
  timelineTimeoutMs = 0,
} = {}) {
  const capturedAt = savedAt || new Date().toISOString();
  let previousGpsRow = null;
  let previousVisitRow = null;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!offline && !skipTimeline) {
    try {
      const timelinePromise = loadTodayVisitTimelineRows(supabase, userId);
      const timeline = timelineTimeoutMs > 0
        ? await Promise.race([
          timelinePromise,
          new Promise((resolve) => {
            setTimeout(() => resolve([]), timelineTimeoutMs);
          }),
        ])
        : await timelinePromise;
      ({ previousGpsRow, previousVisitRow } = findPreviousVisitDistanceAnchors(timeline, capturedAt));
    } catch {
      previousGpsRow = null;
      previousVisitRow = null;
    }
  }

  return resolveVisitDistanceMetrics({
    location,
    customer,
    previousGpsRow,
    previousVisitRow,
    savedAt: capturedAt,
  });
}
