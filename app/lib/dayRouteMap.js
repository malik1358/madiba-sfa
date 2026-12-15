import { isAcceptedCustomerGpsUpdate } from "./acceptedCustomerGpsUpdate.js";
import { CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM } from "./customerLocation.js";
import { hasGpsCoordinates, haversineDistanceKm } from "./geo.js";
import { formatIdleDuration, formatNarrativeTime } from "./collectionDaySummary.js";
import { formatKsaTime, formatWorkingHours, getKsaDateTimeParts } from "./workdayActivity.js";

/** Day-route working hours count only non-far customer stops from this KSA hour onward. */
export const DAY_ROUTE_WORKING_HOURS_START_HOUR = 8;
export const DAY_ROUTE_LONG_IDLE_BREAK_THRESHOLD_MINUTES = 120;
/** Idle bubble shows a customer name when the idle pin is this close to a known customer. */
export const IDLE_NEAR_CUSTOMER_METERS = Math.round(CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM * 1000);

const NEAR_CUSTOMER_TRANSACTION_TYPES = new Set([
  "VISIT_REPORT",
  "PROSPECT_FOLLOW_UP",
  "COLLECTION_VISIT",
  "ORDER_SUBMITTED",
]);
// An accepted customer GPS update (including Order edited) is also a near stop.
// Prospect follow-ups are field visits (Daily Visit Report remaps them to VISIT_REPORT).

const KIND_COLORS = {
  stop: "#2563eb",
  idle: "#f59e0b",
  unlogged: "#dc2626",
};

function entryTimestamp(entry) {
  const ts = Date.parse(String(entry?.savedAt || entry?.saved_at || ""));
  return Number.isFinite(ts) ? ts : 0;
}

function entryType(entry) {
  return String(entry?.transactionType || entry?.transaction_type || "").trim().toUpperCase();
}

export function isLoggedWorkEntry(entry) {
  const type = entryType(entry);
  return Boolean(type) && type !== "GPS_PING";
}

export function isTimestampInIdleGaps(ts, idleGaps = []) {
  if (!ts) return false;
  return (idleGaps || []).some((gap) => {
    const start = Date.parse(gap.fromAt);
    const end = Date.parse(gap.toAt);
    return Number.isFinite(start) && Number.isFinite(end) && ts >= start && ts <= end;
  });
}

export function buildDayRoutePoints(entries = [], idleGaps = []) {
  return (entries || [])
    .filter((entry) => hasGpsCoordinates({
      latitude: entry.entryLatitude ?? entry.latitude,
      longitude: entry.entryLongitude ?? entry.longitude,
    }))
    .map((entry, index) => {
      const latitude = Number(entry.entryLatitude ?? entry.latitude);
      const longitude = Number(entry.entryLongitude ?? entry.longitude);
      const ts = entryTimestamp(entry);
      const type = entryType(entry);
      const inUnlogged = isTimestampInIdleGaps(ts, idleGaps);
      let kind = "stop";
      if (type === "GPS_PING") {
        kind = inUnlogged ? "unlogged" : "idle";
      }

      return {
        index,
        latitude,
        longitude,
        ts,
        kind,
        type,
        label: entry.transactionLabel || type || "Stop",
        savedAt: entry.savedAt || entry.saved_at,
        customerName: String(entry.customerName || "").trim(),
        customerCode: String(entry.customerCode || entry.customer_code || "").trim(),
        customerLatitude: Number(entry.customerLatitude ?? entry.customer_latitude),
        customerLongitude: Number(entry.customerLongitude ?? entry.customer_longitude),
        area: String(entry.area || "").trim(),
        street: String(entry.street || "").trim(),
        isFarFromCustomer: Boolean(entry.isFarFromCustomer),
        gpsLocationUpdateAccepted: isAcceptedCustomerGpsUpdate(entry),
        transactionType: type,
      };
    });
}

function customerDisplayName(point) {
  const name = String(point?.customerName || "").trim();
  const code = String(point?.customerCode || "").trim();
  if (name && code) return `${name} (${code})`;
  return name || code;
}

function placeHint(point) {
  return [point?.street, point?.area].filter(Boolean).join(", ");
}

export function routePointLabel(point) {
  const customer = customerDisplayName(point);
  const place = placeHint(point);
  const time = formatNarrativeTime(point?.savedAt || point?.ts);
  const parts = [time, point?.label || "Stop"];
  if (customer) parts.push(customer);
  else if (place) parts.push(place);
  return parts.filter(Boolean).join(" · ");
}

export function buildGooglePlaceUrl(point = {}) {
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return "";
  const coords = `${latitude},${longitude}`;
  const label = String(point.mapLabel || routePointLabel(point) || "").trim();
  if (label) {
    return `https://www.google.com/maps?q=${encodeURIComponent(`${coords} (${label})`)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords)}`;
}

function pointInsideGap(point, gap) {
  const ts = Number(point?.ts || 0);
  const start = Date.parse(gap?.fromAt);
  const end = Date.parse(gap?.toAt);
  return ts && Number.isFinite(start) && Number.isFinite(end) && ts >= start && ts <= end;
}

function pinForIdleGap(points = [], gap) {
  const inside = (points || []).filter((point) => pointInsideGap(point, gap));
  const gps = [...inside].reverse().find((point) => point.kind === "unlogged" || point.kind === "idle");
  if (gps) return gps;
  if (inside.length) return inside[inside.length - 1];
  const gapStart = Date.parse(gap?.fromAt);
  const before = [...(points || [])].reverse().find((point) => point.ts && point.ts <= gapStart);
  const after = (points || []).find((point) => point.ts && point.ts >= Date.parse(gap?.toAt));
  return gps || before || after || null;
}

function customerAnchorLocation(point) {
  const saved = {
    latitude: Number(point?.customerLatitude ?? point?.customer_latitude),
    longitude: Number(point?.customerLongitude ?? point?.customer_longitude),
  };
  if (hasGpsCoordinates(saved)) return saved;
  // Near visit GPS is a usable stand-in when the customer has no saved pin (prospects).
  if (point?.kind === "stop" && point?.customerName && !point?.isFarFromCustomer) {
    const visit = { latitude: Number(point.latitude), longitude: Number(point.longitude) };
    if (hasGpsCoordinates(visit)) return visit;
  }
  return null;
}

/** Nearest day-route customer within maxMeters of the idle pin (default 500 m). */
export function findNearestCustomerWithinMeters(
  points = [],
  pin,
  maxMeters = IDLE_NEAR_CUSTOMER_METERS,
) {
  const pinLat = Number(pin?.latitude);
  const pinLng = Number(pin?.longitude);
  if (!Number.isFinite(pinLat) || !Number.isFinite(pinLng)) return null;

  const seen = new Set();
  let best = null;
  for (const point of points || []) {
    const name = String(point?.customerName || "").trim();
    const code = String(point?.customerCode || "").trim().toUpperCase();
    if (!name && !code) continue;
    const key = code || name.toUpperCase();
    if (seen.has(key)) continue;
    const anchor = customerAnchorLocation(point);
    if (!anchor) continue;
    seen.add(key);
    const distanceKm = haversineDistanceKm(pinLat, pinLng, anchor.latitude, anchor.longitude);
    if (!Number.isFinite(distanceKm)) continue;
    const distanceMeters = distanceKm * 1000;
    if (distanceMeters > Number(maxMeters)) continue;
    if (!best || distanceMeters < best.distanceMeters) {
      best = {
        customerName: name,
        customerCode: String(point?.customerCode || "").trim(),
        latitude: anchor.latitude,
        longitude: anchor.longitude,
        distanceMeters,
      };
    }
  }
  return best;
}

export function idlePlaceForGap(points = [], gap) {
  const pin = pinForIdleGap(points, gap);
  const nextStop = (points || []).find((point) => (
    point.kind === "stop" && point.customerName && point.ts >= Date.parse(gap?.toAt)
  ));
  const previousStop = [...(points || [])].reverse().find((point) => (
    point.kind === "stop" && point.customerName && point.ts <= Date.parse(gap?.fromAt)
  ));
  const nearbyCustomer = findNearestCustomerWithinMeters(points, pin);
  const nearCustomer = customerDisplayName(nearbyCustomer);
  const place = placeHint(pin) || placeHint(nextStop) || placeHint(previousStop);
  const labelParts = [
    formatIdleGapLabel(gap),
    nearCustomer || place,
  ].filter(Boolean);
  const mapLabel = labelParts.join(" · ");
  return {
    kind: "idle",
    ts: Date.parse(gap?.fromAt) || pin?.ts || 0,
    minutes: Number(gap?.minutes || 0),
    fromAt: gap?.fromAt,
    toAt: gap?.toAt,
    latitude: pin?.latitude,
    longitude: pin?.longitude,
    area: pin?.area || nextStop?.area || previousStop?.area || "",
    customerName: nearbyCustomer?.customerName || "",
    customerCode: nearbyCustomer?.customerCode || "",
    distanceMeters: nearbyCustomer?.distanceMeters ?? null,
    label: mapLabel,
    mapLabel,
    mapsUrl: pin ? buildGooglePlaceUrl({ ...pin, mapLabel }) : "",
  };
}

export function longestIdlePlace(points = [], idleGaps = []) {
  const ranked = [...(idleGaps || [])].sort((left, right) => Number(right.minutes || 0) - Number(left.minutes || 0));
  if (!ranked.length) return null;
  return idlePlaceForGap(points, ranked[0]);
}

const WORKDAY_STOP_TYPES = new Set([
  "MORNING_ATTENDANCE",
  "END_OF_DAY",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
]);

const WORKDAY_ONCE_TYPES = new Set([
  "MORNING_ATTENDANCE",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
]);

export function buildWorkdayRouteStops(points = [], idleGaps = []) {
  const stops = [];
  const seenOnce = new Set();
  let lastEndOfDay = null;

  // One Login / Lunch out / Lunch in; last Logout only (extra morning punches are not separate sessions).
  [...(points || [])]
    .sort((left, right) => Number(left.ts || 0) - Number(right.ts || 0))
    .forEach((point) => {
      const type = String(point.type || "").toUpperCase();
      if (!WORKDAY_STOP_TYPES.has(type)) return;
      if (type === "END_OF_DAY") {
        lastEndOfDay = point;
        return;
      }
      if (WORKDAY_ONCE_TYPES.has(type)) {
        if (seenOnce.has(type)) return;
        seenOnce.add(type);
      }
      const mapLabel = routePointLabel(point);
      stops.push({
        kind: "workday",
        ts: point.ts,
        label: mapLabel,
        mapsUrl: buildGooglePlaceUrl({ ...point, mapLabel }),
      });
    });

  if (lastEndOfDay) {
    const mapLabel = routePointLabel(lastEndOfDay);
    stops.push({
      kind: "workday",
      ts: lastEndOfDay.ts,
      label: mapLabel,
      mapsUrl: buildGooglePlaceUrl({ ...lastEndOfDay, mapLabel }),
    });
  }

  (idleGaps || []).forEach((gap) => {
    stops.push(idlePlaceForGap(points, gap));
  });
  return stops.sort((left, right) => left.ts - right.ts);
}

function workdayEventIso(item) {
  if (item?.savedAt) return item.savedAt;
  if (item?.saved_at) return item.saved_at;
  const ts = Number(item?.ts);
  return Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : null;
}

function workdayEventType(item) {
  return String(item?.transactionType || item?.transaction_type || item?.type || "").trim().toUpperCase();
}

function isNearCustomerTransaction(item) {
  if (item?.isFarFromCustomer) return false;
  if (NEAR_CUSTOMER_TRANSACTION_TYPES.has(workdayEventType(item))) return true;
  return isAcceptedCustomerGpsUpdate(item);
}

function isAtOrAfterDayRouteWorkingHoursStart(ts) {
  if (!Number.isFinite(ts)) return false;
  const { hour } = getKsaDateTimeParts(new Date(ts));
  return hour >= DAY_ROUTE_WORKING_HOURS_START_HOUR;
}

export function extractWorkdayTimesFromRoute(source = []) {
  const ordered = [...(source || [])]
    .map((item) => {
      const at = workdayEventIso(item);
      const ts = Date.parse(String(at || ""));
      return { type: workdayEventType(item), at, ts };
    })
    .filter((item) => item.at && Number.isFinite(item.ts))
    .sort((left, right) => left.ts - right.ts);

  const times = { loginAt: null, lunchOutAt: null, lunchInAt: null, logoutAt: null };
  ordered.forEach((item) => {
    if (item.type === "MORNING_ATTENDANCE" && !times.loginAt) times.loginAt = item.at;
    if (item.type === "LUNCH_BREAK_OUT" && !times.lunchOutAt) times.lunchOutAt = item.at;
    if (item.type === "LUNCH_BREAK_IN" && !times.lunchInAt) times.lunchInAt = item.at;
    if (item.type === "END_OF_DAY") times.logoutAt = item.at;
  });
  return times;
}

function nearCustomerTransactions(source = []) {
  return (source || [])
    .map((item) => {
      const at = workdayEventIso(item);
      const ts = Date.parse(String(at || ""));
      return {
        ...item,
        transactionType: workdayEventType(item),
        at,
        ts,
      };
    })
    .filter((item) => (
      item.at
      && Number.isFinite(item.ts)
      && isNearCustomerTransaction(item)
      && isAtOrAfterDayRouteWorkingHoursStart(item.ts)
    ))
    .sort((left, right) => left.ts - right.ts);
}

function spanMinutesBetween(startAt, endAt) {
  const start = Date.parse(String(startAt || ""));
  const end = Date.parse(String(endAt || ""));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 60000);
}

function excludeLongIdleBreaks(ranges = [], idleGaps = []) {
  const longBreaks = (idleGaps || [])
    .map((gap) => ({ start: Date.parse(gap?.fromAt), end: Date.parse(gap?.toAt) }))
    .filter(({ start, end }) => (
      Number.isFinite(start)
      && Number.isFinite(end)
      && end - start > DAY_ROUTE_LONG_IDLE_BREAK_THRESHOLD_MINUTES * 60000
    ))
    .sort((left, right) => left.start - right.start);

  return ranges.flatMap((range) => {
    let segments = [{ start: Date.parse(range.fromAt), end: Date.parse(range.toAt) }];
    longBreaks.forEach((breakRange) => {
      segments = segments.flatMap((segment) => {
        if (breakRange.end <= segment.start || breakRange.start >= segment.end) return [segment];
        return [
          { start: segment.start, end: Math.min(segment.end, breakRange.start) },
          { start: Math.max(segment.start, breakRange.end), end: segment.end },
        ].filter((part) => part.end > part.start);
      });
    });
    return segments.map((segment) => ({
      fromAt: new Date(segment.start).toISOString(),
      toAt: new Date(segment.end).toISOString(),
    }));
  });
}

/**
 * Prefer non-far customer stops around lunch:
 * - morning: first near → last near strictly before lunch out
 * - afternoon: first near strictly after lunch in → last near of the day
 * Without lunch out: first near → last near of the day.
 * Without lunch in: auto lunch-in at the first non-far stop after lunch out
 *   (afternoon = first→last near after lunch out). Far stops never trigger it.
 */
function workingMinutesFromNearLunchSegments(near, lunchOutAt, lunchInAt) {
  if (!near.length) return { applied: false, minutes: null };

  const lunchOut = Date.parse(String(lunchOutAt || ""));
  const lunchIn = Date.parse(String(lunchInAt || ""));

  if (!Number.isFinite(lunchOut)) {
    if (near.length < 2) return { applied: true, minutes: null };
    const mins = spanMinutesBetween(near[0].at, near[near.length - 1].at);
    return {
      applied: true,
      minutes: mins > 0 ? mins : null,
      ranges: mins > 0 ? [{ fromAt: near[0].at, toAt: near[near.length - 1].at }] : [],
    };
  }

  const beforeLunch = near.filter((item) => item.ts < lunchOut);
  // Explicit lunch in: stops after that punch. Missing lunch in: first near after
  // lunch out counts as auto lunch-in, so afternoon includes that stop onward.
  const afterLunch = Number.isFinite(lunchIn)
    ? near.filter((item) => item.ts > lunchIn)
    : near.filter((item) => item.ts > lunchOut);

  if (!beforeLunch.length && !afterLunch.length) {
    return { applied: false, minutes: null };
  }

  let total = 0;
  const ranges = [];
  if (beforeLunch.length >= 2) {
    const fromAt = beforeLunch[0].at;
    const toAt = beforeLunch[beforeLunch.length - 1].at;
    total += spanMinutesBetween(fromAt, toAt);
    ranges.push({ fromAt, toAt });
  }
  if (afterLunch.length >= 2) {
    const fromAt = afterLunch[0].at;
    const toAt = afterLunch[afterLunch.length - 1].at;
    total += spanMinutesBetween(fromAt, toAt);
    ranges.push({ fromAt, toAt });
  }
  return { applied: true, minutes: total > 0 ? total : null, ranges };
}

function formatDayRouteWorkingHoursValue(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0h";
  return formatWorkingHours(minutes);
}

/** Same text as the Daily Visit Report line, e.g. `4h 30m (17:19 - 21:49)`. */
export function formatDayRouteWorkingHoursLabel(hours = {}) {
  const value = String(hours?.value || "0h").trim() || "0h";
  const ranges = (hours?.ranges || [])
    .map((range) => {
      const from = formatKsaTime(range?.fromAt);
      const to = formatKsaTime(range?.toAt);
      if (!from || from === "-" || !to || to === "-") return "";
      return `${from} - ${to}`;
    })
    .filter(Boolean)
    .join("; ");
  return ranges ? `${value} (${ranges})` : value;
}

export function resolveDayRouteWorkingHours(source = [], idleGaps = []) {
  const near = nearCustomerTransactions(source);
  const { lunchOutAt, lunchInAt } = extractWorkdayTimesFromRoute(source);

  if (near.length) {
    const nearResult = workingMinutesFromNearLunchSegments(near, lunchOutAt, lunchInAt);
    if (nearResult.applied) {
      const ranges = excludeLongIdleBreaks(nearResult.ranges || [], idleGaps);
      const minutes = ranges.reduce((total, range) => (
        total + spanMinutesBetween(range.fromAt, range.toAt)
      ), 0);
      return {
        minutes: minutes > 0 ? minutes : 0,
        value: formatDayRouteWorkingHoursValue(minutes),
        ranges,
      };
    }
  }

  // No non-far customer stops after 08:00 KSA → zero (login/logout/GPS alone do not count).
  return { minutes: 0, value: "0h", ranges: [] };
}

export function buildNamedRouteStops(points = [], idleGaps = []) {
  const stops = [];
  let lastCustomer = "";
  (points || []).forEach((point) => {
    if (point.kind !== "stop") return;
    const customerKey = String(point.customerCode || "").trim().toUpperCase();
    if (customerKey && customerKey === lastCustomer) return;
    lastCustomer = customerKey;
    const mapLabel = routePointLabel(point);
    stops.push({
      kind: "stop",
      ts: point.ts,
      label: mapLabel,
      mapsUrl: buildGooglePlaceUrl({ ...point, mapLabel }),
    });
  });
  (idleGaps || []).forEach((gap) => {
    stops.push(idlePlaceForGap(points, gap));
  });
  return stops.sort((left, right) => left.ts - right.ts);
}

export function idleBubbleRadius(minutes) {
  const value = Math.max(0, Number(minutes) || 0);
  const t = Math.min(1, value / 240);
  return Math.round(16 + 34 * Math.sqrt(t));
}

export function buildIdleBubbles(points = [], idleGaps = []) {
  return (idleGaps || [])
    .map((gap) => idlePlaceForGap(points, gap))
    .filter((place) => (
      Number(place.minutes) > 0
      && Number.isFinite(Number(place.latitude))
      && Number.isFinite(Number(place.longitude))
    ))
    .sort((left, right) => Number(right.minutes) - Number(left.minutes));
}

export function buildGoogleRouteUrl(points = []) {
  if (!Array.isArray(points) || points.length < 2) return "";
  const capped = points.slice(0, 25);
  const origin = `${capped[0].latitude},${capped[0].longitude}`;
  const destination = `${capped[capped.length - 1].latitude},${capped[capped.length - 1].longitude}`;
  const waypoints = capped.slice(1, -1).map((point) => `${point.latitude},${point.longitude}`).join("|");
  const params = new URLSearchParams({
    api: "1",
    origin,
    destination,
    travelmode: "driving",
  });
  if (waypoints) params.set("waypoints", waypoints);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mapBounds(points) {
  const lats = points.map((point) => Number(point.latitude));
  const lngs = points.map((point) => Number(point.longitude));
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    minLat,
    maxLat,
    minLng,
    maxLng,
    latSpan: Math.max(maxLat - minLat, 0.002),
    lngSpan: Math.max(maxLng - minLng, 0.002),
  };
}

function projectWithBounds(points, bounds, width, height, padding) {
  return points.map((point) => ({
    ...point,
    x: padding + ((Number(point.longitude) - bounds.minLng) / bounds.lngSpan) * (width - padding * 2),
    y: padding + ((bounds.maxLat - Number(point.latitude)) / bounds.latSpan) * (height - padding * 2),
  }));
}

function spreadOverlapping(points) {
  const seen = new Map();
  return points.map((point) => {
    const key = `${Math.round(point.x / 8)}:${Math.round(point.y / 8)}`;
    const count = seen.get(key) || 0;
    seen.set(key, count + 1);
    if (!count) return point;
    return {
      ...point,
      x: point.x + count * 14,
      y: point.y - count * 10,
    };
  });
}

export function buildDayRouteSvg(points = [], { width = 800, height = 360, idleGaps = [], showIdleLabels = true } = {}) {
  if (!points.length) return "";
  const padding = idleGaps.length ? 48 : 24;
  const bounds = mapBounds(points);
  const projected = projectWithBounds(points, bounds, width, height, padding);
  const bubbles = spreadOverlapping(
    projectWithBounds(buildIdleBubbles(points, idleGaps), bounds, width, height, padding),
  );

  const segments = [];
  for (let index = 1; index < projected.length; index += 1) {
    const from = projected[index - 1];
    const to = projected[index];
    const unlogged = from.kind === "unlogged" && to.kind === "unlogged";
    segments.push({
      d: `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
      color: unlogged ? KIND_COLORS.unlogged : "#64748b",
      width: unlogged ? 4 : 2.5,
    });
  }

  const pathMarkup = segments.map((segment) => (
    `<path d="${segment.d}" fill="none" stroke="${segment.color}" stroke-width="${segment.width}" stroke-linecap="round" />`
  )).join("");

  const bubbleMarkup = bubbles.map((bubble) => {
    const radius = idleBubbleRadius(bubble.minutes);
    const label = formatIdleDuration(bubble.minutes);
    const title = escapeXml(bubble.label);
    return `<g>
      <title>${title}</title>
      <circle cx="${bubble.x.toFixed(1)}" cy="${bubble.y.toFixed(1)}" r="${radius}" fill="rgba(220,38,38,0.18)" stroke="#dc2626" stroke-width="2" />
      ${showIdleLabels ? `<text x="${bubble.x.toFixed(1)}" y="${bubble.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#7f1d1d" font-size="11" font-weight="700">${escapeXml(label)}</text>` : ""}
    </g>`;
  }).join("");

  const markerMarkup = projected.map((point) => (
    `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${point.kind === "unlogged" ? 6 : 4.5}" fill="${KIND_COLORS[point.kind]}" stroke="#ffffff" stroke-width="1.5" />`
  )).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="width:100%;max-width:${width}px;height:auto;background:#f8fafc;border:1px solid #d5e1e4;border-radius:8px;" role="img" aria-label="Day route map">
    <rect width="${width}" height="${height}" fill="#f8fafc" />
    ${pathMarkup}
    ${bubbleMarkup}
    ${markerMarkup}
  </svg>`;
}

export function formatIdleGapLabel(gap) {
  return `Unlogged idle ${formatNarrativeTime(gap?.fromAt)} – ${formatNarrativeTime(gap?.toAt)} (${formatIdleDuration(gap?.minutes)})`;
}
