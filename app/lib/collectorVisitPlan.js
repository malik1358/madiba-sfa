import { haversineDistanceMeters } from "./homeLocation.js";
import { isExcludedStaleOverdueSalesman } from "./staleOverdueExcludedSalesmen.js";
import {
  addKsaCalendarDays,
  getKsaDateString,
  getKsaDateTimeParts,
  getKsaWeekdayIndexForDateString,
  isKsaOrderDay,
} from "./workdayActivity.js";

export const COLLECTOR_VISIT_PLAN_CYCLE_KEY = "collector_visit_plan_cycle_v1";
export const COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY = "collector_visit_plan_email_last_sent_v1";
/** Stops actually mailed, keyed by the visit date, so the night scorecard matches that list. */
export const COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY = "collector_visit_plan_sent_days_v1";
export const COLLECTOR_VISIT_PLAN_ACTUAL_EMAIL_CLAIM_PREFIX = "collector_visit_plan_actual_email:";
export const COLLECTOR_PLAN_SENT_DAY_LIMIT = 24;
/** Above-90 zones. A morning still under 13 visits then adds 61–90 customers. */
export const COLLECTOR_VISIT_PLAN_QUALIFICATION = "over90-only-min13-city";
export const COLLECTOR_VISIT_MIN_STOPS = 13;
/** Below this above-90 balance the customer is still visited, but does not count toward the 13. */
export const COLLECTOR_VISIT_MIN_OUTSTANDING = 1000;
export const COLLECTOR_VISIT_ZONE_COUNT = 6;
export const COLLECTOR_VISIT_GAP_DAYS = 8;
export const COLLECTOR_VISIT_FAR_ZONE_KM = 40;
export const DEFAULT_COLLECTOR_VISIT_PLAN_EMAIL_TO = "ahmed.hadia@noorshukran.com";
export const COLLECTOR_VISIT_PLAN_COPY_TO = [
  "malik@pinasz.com",
  "sohail.budhiya@noorshukran.com",
  "fazlur.rahiman@noorshukran.com",
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EASTERN_CITY = /(dammam|khobar|khubar|jubayl|jubail|dhahran|qatif|saih)/i;
const JEDDAH_CITY = /(jeddah|jiddah)/i;

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function distanceKm(left, right) {
  const meters = haversineDistanceMeters(
    { latitude: left?.lat, longitude: left?.lng },
    { latitude: right?.lat, longitude: right?.lng },
  );
  return meters == null ? Number.POSITIVE_INFINITY : meters / 1000;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(value) {
  return round2(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatCollectorPlanDate(isoDate) {
  const match = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(isoDate || "");
  const weekday = WEEKDAYS[getKsaWeekdayIndexForDateString(isoDate)] || "";
  return `${weekday} ${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

export function ksaDateDiffDays(later, earlier) {
  const end = String(later || "").slice(0, 10);
  const start = String(earlier || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const startMs = Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs)) return null;
  return Math.round((endMs - startMs) / 86400000);
}

/** Riyadh field book. Building material, Dammam, and Jeddah stay off this plan. */
export function collectorVisitBranch(salesman, city = "") {
  const name = String(salesman || "").toUpperCase();
  const place = String(city || "");
  if (isExcludedStaleOverdueSalesman({
    salesman_name: salesman,
    current_salesman_code: salesman,
  })) {
    return "building-material";
  }
  // City wins over salesman: Mom/Moinudin Dammam accounts booked under Osama (etc.)
  // must not enter the Riyadh collector plan (e.g. Noon Top, Wow five).
  if (EASTERN_CITY.test(place)) return "dammam";
  if (JEDDAH_CITY.test(place)) return "jeddah";
  if (name.includes("MOINUD")) return "dammam";
  if (name.includes("BASHEER") || name.includes("FAWZI")) return "jeddah";
  return "riyadh";
}

/** Days from the invoice date to the plan date. The due date is not used. */
export function invoiceOverdueDays(invoice, asOfDate) {
  const invoiceDate = String(invoice?.invoice_date || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
    const age = ksaDateDiffDays(asOfDate, invoiceDate);
    if (age != null) return age;
  }
  const due = String(invoice?.due_date || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    const days = ksaDateDiffDays(asOfDate, due);
    if (days != null) return days;
  }
  return Number(invoice?.overdue_days) || 0;
}

const AGING_BUCKET_KEYS = [">120", "91-120", "61-90", "31-60", "0-30"];

export function applyCollectionToBuckets(buckets, amount) {
  const next = {};
  AGING_BUCKET_KEYS.forEach((key) => {
    next[key] = Math.max(0, Number(buckets?.[key]) || 0);
  });
  let remaining = Math.max(0, Number(amount) || 0);
  AGING_BUCKET_KEYS.forEach((key) => {
    if (remaining <= 0) return;
    const used = Math.min(next[key], remaining);
    next[key] = round2(next[key] - used);
    remaining = round2(remaining - used);
  });
  return next;
}

export function over60FromBuckets(buckets) {
  return round2(
    (Number(buckets?.["61-90"]) || 0)
    + (Number(buckets?.["91-120"]) || 0)
    + (Number(buckets?.[">120"]) || 0),
  );
}

/** Collector book. 61–90 stays off the list; 91–120 and above 120 stay on it. */
export function over90FromBuckets(buckets) {
  return round2(
    (Number(buckets?.["91-120"]) || 0)
    + (Number(buckets?.[">120"]) || 0),
  );
}

/**
 * Riyadh non-legal customers with aging above 60 / above 90 who are not on any
 * morning this week. Zone members count as covered, and so does anyone added to
 * a visit list because a morning was short of 13.
 */
export function summarizeCollectorPlanCoverage(customers, cycle, plannedDays) {
  const plannedCodes = new Set(
    (cycle?.days || []).flatMap((day) => (day.customerCodes || []).map((code) => normalizeCode(code))),
  );
  (plannedDays || []).forEach((day) => {
    (day?.stops || []).forEach((stop) => {
      const code = normalizeCode(stop?.code);
      if (code) plannedCodes.add(code);
    });
  });
  let above60 = 0;
  let above90 = 0;
  let notConsideredAbove60 = 0;
  let notConsideredAbove90 = 0;
  (customers || []).forEach((customer) => {
    if (customer?.branch !== "riyadh" || customer?.legal) return;
    const code = normalizeCode(customer.code);
    if (!code) return;
    const has60 = Number(customer.over60) > 0;
    const has90 = Number(customer.over90) > 0;
    if (has60) above60 += 1;
    if (has90) above90 += 1;
    if (!plannedCodes.has(code)) {
      if (has60) notConsideredAbove60 += 1;
      if (has90) notConsideredAbove90 += 1;
    }
  });
  return {
    above60,
    above90,
    planned: plannedCodes.size,
    notConsideredAbove60,
    notConsideredAbove90,
  };
}

export function applyCollectionToInvoices(invoices, amount) {
  const sorted = [...(invoices || [])].sort((left, right) => (
    String(left?.invoice_date || "").localeCompare(String(right?.invoice_date || ""))
    || String(left?.ref_no || "").localeCompare(String(right?.ref_no || ""))
  ));
  let remaining = Math.max(0, Number(amount) || 0);
  return sorted.map((invoice) => {
    const pending = Math.max(0, Number(invoice?.pending_amount) || 0);
    if (remaining <= 0 || pending <= 0) {
      return { ...invoice, pending_amount: round2(pending) };
    }
    const used = Math.min(pending, remaining);
    remaining = round2(remaining - used);
    return { ...invoice, pending_amount: round2(pending - used) };
  }).filter((invoice) => invoice.pending_amount > 0.009);
}

export function collectionAmountSince({ receipts = [], visits = [], uploadDate = "" } = {}) {
  const cutoff = String(uploadDate || "").slice(0, 10);
  const freshReceipts = (receipts || []).filter((row) => {
    const date = String(row?.date || "").slice(0, 10);
    const type = String(row?.type || "");
    return Number(row?.amount) > 0
      && (!cutoff || date > cutoff)
      && !/credit/i.test(type)
      && !/^payment\b/i.test(type);
  });
  const receiptKeys = new Set(freshReceipts.map((row) => (
    `${String(row.date).slice(0, 10)}|${round2(row.amount).toFixed(2)}`
  )));
  const receiptTotal = freshReceipts.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const visitTotal = (visits || []).reduce((sum, row) => {
    const date = String(row?.date || "").slice(0, 10);
    const amount = Number(row?.amount) || 0;
    if (amount <= 0 || (cutoff && date <= cutoff)) return sum;
    const key = `${date}|${round2(amount).toFixed(2)}`;
    if (receiptKeys.has(key)) return sum;
    return sum + amount;
  }, 0);
  return round2(receiptTotal + visitTotal);
}

export function summarizeCollectorInvoices(invoices, asOfDate) {
  let total = 0;
  let over60 = 0;
  let bucket6190 = 0;
  let bucket91120 = 0;
  const open = (invoices || [])
    .map((invoice) => {
      const pending = round2(invoice?.pending_amount);
      const overdueDays = invoiceOverdueDays(invoice, asOfDate);
      return {
        refNo: String(invoice?.ref_no || "").trim(),
        invoiceDate: String(invoice?.invoice_date || "").slice(0, 10),
        dueDate: String(invoice?.due_date || "").slice(0, 10),
        pending,
        overdueDays,
      };
    })
    .filter((invoice) => invoice.pending > 0.009);

  open.forEach((invoice) => {
    total += invoice.pending;
    if (invoice.overdueDays > 120) over60 += invoice.pending;
    else if (invoice.overdueDays > 90) {
      over60 += invoice.pending;
      bucket91120 += invoice.pending;
    } else if (invoice.overdueDays > 60) {
      over60 += invoice.pending;
      bucket6190 += invoice.pending;
    }
  });

  open.sort((left, right) => right.overdueDays - left.overdueDays || right.pending - left.pending);
  return {
    invoices: open,
    total: round2(total),
    over60: round2(over60),
    bucket6190: round2(bucket6190),
    bucket91120: round2(bucket91120),
  };
}

function outcomeBoost(outcome) {
  const value = String(outcome || "").toUpperCase();
  if (value.includes("PROMISE")) return 18;
  if (value.includes("PARTIAL")) return 12;
  if (value.includes("LATER") || value.includes("COME")) return 6;
  return 0;
}

export function collectorPayChanceScore(customer, visitDate) {
  const days = customer?.lastCollection
    ? ksaDateDiffDays(visitDate, customer.lastCollection)
    : null;
  let score = 0;
  if (days != null && days >= 8 && days <= 45) score += 35;
  else if (days != null && days > 45 && days <= 90) score += 22;
  else if (days != null && days > 90 && days <= 180) score += 10;
  const over60 = Number(customer?.over60) || 0;
  if (over60 > 0) {
    score += Math.round(25 * (Number(customer.bucket6190) || 0) / over60);
    score += Math.round(12 * (Number(customer.bucket91120) || 0) / over60);
  }
  score += outcomeBoost(customer?.lastOutcome);
  return score;
}

export function isDueForCollectorVisit(customer, visitDate) {
  const cutoff = addKsaCalendarDays(visitDate, -COLLECTOR_VISIT_GAP_DAYS);
  const visitOk = !customer?.lastVisit || customer.lastVisit <= cutoff;
  const collectionOk = !customer?.lastCollection || customer.lastCollection <= cutoff;
  return visitOk && collectionOk;
}

export function compareCollectorStops(visitDate) {
  return (left, right) => {
    const waitLeft = left.lastVisit ? ksaDateDiffDays(visitDate, left.lastVisit) : 9999;
    const waitRight = right.lastVisit ? ksaDateDiffDays(visitDate, right.lastVisit) : 9999;
    if (waitRight !== waitLeft) return waitRight - waitLeft;
    const scoreLeft = collectorPayChanceScore(left, visitDate);
    const scoreRight = collectorPayChanceScore(right, visitDate);
    if (scoreRight !== scoreLeft) return scoreRight - scoreLeft;
    return (right.over60 || 0) - (left.over60 || 0);
  };
}

function farthestSeeds(points, zoneCount) {
  const start = points.reduce((best, point) => (
    point.lat > best.lat || (point.lat === best.lat && point.lng < best.lng) ? point : best
  ));
  const seeds = [start];
  while (seeds.length < zoneCount) {
    let pick = null;
    let bestDistance = -1;
    points.forEach((point) => {
      if (seeds.some((seed) => seed.code === point.code)) return;
      const nearest = Math.min(...seeds.map((seed) => distanceKm(point, seed)));
      if (nearest > bestDistance) {
        bestDistance = nearest;
        pick = point;
      }
    });
    if (!pick) break;
    seeds.push(pick);
  }
  return seeds;
}

function centroidOf(points, assignment, zone) {
  const members = points.filter((point) => assignment.get(point.code) === zone);
  if (!members.length) return null;
  return {
    lat: members.reduce((sum, point) => sum + point.lat, 0) / members.length,
    lng: members.reduce((sum, point) => sum + point.lng, 0) / members.length,
  };
}

function balanceZones(points, assignment, zoneCount) {
  const target = Math.ceil(points.length / zoneCount);
  for (let guard = 0; guard < points.length; guard += 1) {
    const sizes = Array.from({ length: zoneCount }, () => 0);
    assignment.forEach((zone) => {
      sizes[zone] += 1;
    });
    let largest = 0;
    for (let zone = 1; zone < zoneCount; zone += 1) {
      if (sizes[zone] > sizes[largest]) largest = zone;
    }
    if (sizes[largest] <= target) return;
    const centers = Array.from({ length: zoneCount }, (_, zone) => centroidOf(points, assignment, zone));
    let move = null;
    let moveDistance = Number.POSITIVE_INFINITY;
    points.forEach((point) => {
      if (assignment.get(point.code) !== largest) return;
      for (let zone = 0; zone < zoneCount; zone += 1) {
        if (zone === largest || sizes[zone] >= target || !centers[zone]) continue;
        const dist = distanceKm(point, centers[zone]);
        if (dist < moveDistance) {
          moveDistance = dist;
          move = { code: point.code, zone };
        }
      }
    });
    if (!move) return;
    assignment.set(move.code, move.zone);
  }
}

function dominantArea(customers) {
  const counts = new Map();
  customers.forEach((customer) => {
    const area = String(customer.area || customer.city || "").trim();
    if (!area) return;
    counts.set(area, (counts.get(area) || 0) + 1);
  });
  let best = "";
  let bestCount = 0;
  counts.forEach((count, area) => {
    if (count > bestCount) {
      best = area;
      bestCount = count;
    }
  });
  return best || "Riyadh";
}

export function assignCollectorZones(customers, zoneCount = COLLECTOR_VISIT_ZONE_COUNT) {
  const byCode = new Map();
  (customers || []).forEach((customer) => {
    const code = normalizeCode(customer?.code);
    if (!code) return;
    byCode.set(code, { ...customer, code });
  });
  const unique = [...byCode.values()];
  const located = [];
  const unpinned = [];
  unique.forEach((customer) => {
    const lat = Number(customer.lat);
    const lng = Number(customer.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) located.push({ ...customer, lat, lng });
    else unpinned.push(customer);
  });

  if (!located.length) {
    const label = dominantArea(unpinned);
    return unpinned.map((customer) => ({ ...customer, zone: 1, far: false, areaLabel: label }));
  }

  const latitudes = located.map((point) => point.lat).sort((left, right) => left - right);
  const longitudes = located.map((point) => point.lng).sort((left, right) => left - right);
  const middle = {
    lat: latitudes[Math.floor(latitudes.length / 2)],
    lng: longitudes[Math.floor(longitudes.length / 2)],
  };
  const core = located.filter((point) => distanceKm(point, middle) <= COLLECTOR_VISIT_FAR_ZONE_KM);
  const outliers = core.length
    ? located.filter((point) => distanceKm(point, middle) > COLLECTOR_VISIT_FAR_ZONE_KM)
    : [];
  const seeding = core.length ? core : located;
  const count = Math.min(zoneCount, seeding.length);
  const seeds = farthestSeeds(seeding, count);
  const assignment = new Map();
  seeding.forEach((point) => {
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    seeds.forEach((seed, index) => {
      const dist = distanceKm(point, seed);
      if (dist < bestDistance) {
        bestDistance = dist;
        best = index;
      }
    });
    assignment.set(point.code, best);
  });
  balanceZones(seeding, assignment, count);
  const centroids = Array.from({ length: count }, (_, zone) => centroidOf(seeding, assignment, zone));
  outliers.forEach((point) => {
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    centroids.forEach((center, index) => {
      if (!center) return;
      const dist = distanceKm(point, center);
      if (dist < bestDistance) {
        bestDistance = dist;
        best = index;
      }
    });
    assignment.set(point.code, best);
  });
  const order = centroids
    .map((center, zone) => ({ zone, lat: center?.lat ?? 0, lng: center?.lng ?? 0 }))
    .sort((left, right) => right.lat - left.lat || left.lng - right.lng);
  const renumber = new Map(order.map((entry, index) => [entry.zone, index + 1]));
  const outlierCodes = new Set(outliers.map((point) => point.code));
  const placed = located.map((point) => {
    const rawZone = assignment.get(point.code);
    const center = centroids[rawZone];
    return {
      ...point,
      zone: renumber.get(rawZone),
      far: outlierCodes.has(point.code) || (center ? distanceKm(point, center) > COLLECTOR_VISIT_FAR_ZONE_KM : false),
    };
  });
  const sizes = new Map();
  placed.forEach((point) => sizes.set(point.zone, (sizes.get(point.zone) || 0) + 1));
  unpinned.forEach((point) => {
    let zone = 1;
    let size = Number.POSITIVE_INFINITY;
    for (let number = 1; number <= count; number += 1) {
      const current = sizes.get(number) || 0;
      if (current < size) {
        size = current;
        zone = number;
      }
    }
    sizes.set(zone, (sizes.get(zone) || 0) + 1);
    placed.push({ ...point, zone, far: false });
  });
  const labels = new Map();
  for (let number = 1; number <= count; number += 1) {
    labels.set(number, dominantArea(placed.filter((customer) => customer.zone === number)));
  }
  return placed.map((customer) => ({
    ...customer,
    areaLabel: labels.get(customer.zone) || "Riyadh",
  }));
}

export function nextWorkingDates(startDate, count) {
  const dates = [];
  let cursor = startDate;
  while (dates.length < count) {
    if (isKsaOrderDay(cursor)) dates.push(cursor);
    cursor = addKsaCalendarDays(cursor, 1);
  }
  return dates;
}

export function nextCollectorVisitDate(now = new Date()) {
  let cursor = addKsaCalendarDays(getKsaDateString(now), 1);
  while (!isKsaOrderDay(cursor)) cursor = addKsaCalendarDays(cursor, 1);
  return cursor;
}

/** The on-screen plan opens on today. Friday opens on Saturday. */
export function collectorScreenVisitDate(now = new Date()) {
  const today = getKsaDateString(now);
  if (isKsaOrderDay(today)) return today;
  return nextCollectorVisitDate(now);
}

/**
 * Night job at 10 PM KSA. A run just after midnight still belongs to the previous evening.
 * Thursday night does not send, because Friday is off. Friday night sends Saturday.
 */
export function resolveCollectorNightRun(now = new Date()) {
  const today = getKsaDateString(now);
  const { hour, minute } = getKsaDateTimeParts(now);
  const minutes = (Number(hour) * 60) + Number(minute);
  const lateEvening = minutes >= (21 * 60 + 30);
  const afterMidnight = minutes < 60;
  if (!lateEvening && !afterMidnight) {
    return { send: false, visitDate: "", reason: "before_10pm" };
  }
  const baseDay = afterMidnight ? addKsaCalendarDays(today, -1) : today;
  const tomorrow = addKsaCalendarDays(baseDay, 1);
  if (!isKsaOrderDay(tomorrow)) {
    return { send: false, visitDate: "", reason: "friday_off" };
  }
  return { send: true, visitDate: tomorrow, reason: "" };
}

/**
 * 10 PM KSA scorecard for the working day that just finished.
 * A run just after midnight still belongs to the previous evening.
 * Friday is off, so that night does not send. Thursday night does send,
 * because Thursday itself was a working day.
 */
export function resolveCollectorPlanActualRun(now = new Date()) {
  const today = getKsaDateString(now);
  const { hour, minute } = getKsaDateTimeParts(now);
  const minutes = (Number(hour) * 60) + Number(minute);
  const lateEvening = minutes >= (21 * 60 + 30);
  const afterMidnight = minutes < 60;
  if (!lateEvening && !afterMidnight) {
    return { send: false, reportDate: "", reason: "before_10pm" };
  }
  const reportDate = afterMidnight ? addKsaCalendarDays(today, -1) : today;
  if (!isKsaOrderDay(reportDate)) {
    return { send: false, reportDate: "", reason: "friday_off" };
  }
  return { send: true, reportDate, reason: "" };
}

/** Working days that can be opened on the plan-vs-visits screen. */
export function collectorPlanActualDateList({ sentDates = [], weekDates = [] } = {}) {
  const dates = new Set();
  [...sentDates, ...weekDates].forEach((value) => {
    const date = String(value || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && isKsaOrderDay(date)) dates.add(date);
  });
  return [...dates].sort();
}

function sumVisitAmounts(rows) {
  return Math.round((rows || []).reduce((sum, row) => sum + (Number(row?.amount) || 0), 0) * 100) / 100;
}

/** Near visits count as visited collection. Far visit amounts stay in their own total. */
export function collectorPlanActualCollections(compared) {
  const visited = sumVisitAmounts(compared?.visited) + sumVisitAmounts(compared?.unplanned);
  return {
    collected: Math.round(visited * 100) / 100,
    farCollected: sumVisitAmounts(compared?.far),
  };
}

/** Requested day if it is on the list, otherwise today, otherwise the latest day already reached. */
export function resolveCollectorPlanActualScreenDate(dates, requested, today) {
  const list = Array.isArray(dates) ? dates : [];
  const wanted = String(requested || "").slice(0, 10);
  if (list.includes(wanted)) return wanted;
  const day = String(today || "").slice(0, 10);
  if (list.includes(day)) return day;
  const reached = list.filter((date) => date <= day);
  return reached[reached.length - 1] || list[0] || "";
}

export function rememberCollectorPlanSentDay(store, entry) {
  const date = String(entry?.date || "").slice(0, 10);
  const days = { ...(store?.days && typeof store.days === "object" ? store.days : {}) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { days };
  const previous = days[date];
  days[date] = {
    date,
    area: entry?.area || "",
    zone: entry?.zone ?? null,
    sentAt: previous?.sentAt || entry?.sentAt || "",
    stops: (entry?.stops || []).map((stop) => ({
      code: normalizeCode(stop?.code),
      name: stop?.name || "",
      area: stop?.area || "",
      city: stop?.city || "",
      salesman: stop?.salesman || "",
      total: round2(stop?.total),
      over90: round2(stop?.over90),
      lastVisit: stop?.lastVisit || "",
    })).filter((stop) => stop.code),
  };
  const dates = Object.keys(days).filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key)).sort();
  while (dates.length > COLLECTOR_PLAN_SENT_DAY_LIMIT) {
    delete days[dates.shift()];
  }
  return { days };
}

function visitDistanceKm(visit) {
  if (visit?.distanceKm == null || visit.distanceKm === "") return null;
  const km = Number(visit.distanceKm);
  return Number.isFinite(km) ? km : null;
}

function rememberCollectorVisit(bucket, visit) {
  const code = normalizeCode(visit?.code);
  if (!code) return;
  const amount = Number(visit.amount) || 0;
  const current = bucket.get(code);
  if (!current) {
    bucket.set(code, {
      code,
      name: visit.name || "",
      area: visit.area || "",
      city: visit.city || "",
      savedAt: visit.savedAt || "",
      outcome: visit.outcome || "",
      amount: round2(amount),
      distanceKm: visitDistanceKm(visit),
      atStore: Boolean(visit.atStore),
    });
    return;
  }
  current.amount = round2(current.amount + amount);
  const nextDistance = visitDistanceKm(visit);
  if (nextDistance != null && (current.distanceKm == null || nextDistance > current.distanceKm)) {
    current.distanceKm = nextDistance;
  }
  if (visit.atStore) current.atStore = true;
  const nextAt = String(visit.savedAt || "");
  if (nextAt && (!current.savedAt || nextAt < current.savedAt)) {
    current.savedAt = nextAt;
    if (visit.outcome) current.outcome = visit.outcome;
    if (visit.name) current.name = visit.name;
  }
}

/**
 * Far visits stay out of the score. A planned customer with only a far visit
 * stays missed. A far visit to someone else does not become an extra stop.
 * Far rows are returned separately so the email can list them.
 */
export function compareCollectorPlanVisits(plannedStops, actualVisits) {
  const planned = [];
  const seen = new Set();
  (plannedStops || []).forEach((stop) => {
    const code = normalizeCode(stop?.code);
    if (!code || seen.has(code)) return;
    seen.add(code);
    planned.push({ ...stop, code });
  });
  const near = new Map();
  const far = new Map();
  (actualVisits || []).forEach((visit) => {
    const code = normalizeCode(visit?.code);
    if (!code) return;
    rememberCollectorVisit(visit?.far ? far : near, visit);
  });
  const visited = [];
  const missed = [];
  planned.forEach((stop) => {
    const hit = near.get(stop.code);
    if (!hit) {
      missed.push(stop);
      return;
    }
    near.delete(stop.code);
    visited.push({
      ...stop,
      name: stop.name || hit.name,
      savedAt: hit.savedAt,
      outcome: hit.outcome,
      amount: hit.amount,
    });
  });
  const unplanned = [...near.values()].sort((left, right) => (
    String(left.savedAt).localeCompare(String(right.savedAt))
  ));
  const plannedCodes = new Set(planned.map((stop) => stop.code));
  const farVisits = [...far.values()]
    .map((stop) => ({ ...stop, planned: plannedCodes.has(stop.code) }))
    .sort((left, right) => String(left.savedAt).localeCompare(String(right.savedAt)));
  return { visited, missed, unplanned, far: farVisits };
}

export function formatCollectorFarDistance(stop) {
  if (stop?.atStore) return "MADIBA store";
  const km = visitDistanceKm(stop);
  if (km == null || km < 0) return "—";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

export function buildCollectorCycle(customers, startDate, zoneCount = COLLECTOR_VISIT_ZONE_COUNT) {
  const zoned = assignCollectorZones(customers, zoneCount);
  const dates = nextWorkingDates(startDate, zoneCount);
  const byZone = new Map();
  zoned.forEach((customer) => {
    if (!byZone.has(customer.zone)) byZone.set(customer.zone, []);
    byZone.get(customer.zone).push(customer);
  });
  const zoneNumbers = [...byZone.keys()].sort((left, right) => left - right);
  return {
    startDate,
    zoneCount,
    days: dates.map((date, index) => {
      const zone = zoneNumbers[Math.min(index, Math.max(zoneNumbers.length - 1, 0))] || 1;
      const members = byZone.get(zone) || [];
      return {
        date,
        zone,
        area: members[0]?.areaLabel || dominantArea(members),
        customerCodes: members.map((member) => member.code),
        farCodes: members.filter((member) => member.far).map((member) => member.code),
      };
    }),
  };
}

export function cycleCoversDate(cycle, visitDate) {
  return (cycle?.days || []).some((day) => day.date === visitDate);
}

export function cycleNeedsRebuild(cycle, visitDate) {
  if (cycle?.qualification !== COLLECTOR_VISIT_PLAN_QUALIFICATION) return true;
  return !cycleCoversDate(cycle, visitDate);
}

export function splitCollectorDay(customersByCode, codes, visitDate) {
  const stops = [];
  const held = [];
  (codes || []).forEach((code) => {
    const customer = customersByCode.get(normalizeCode(code));
    if (!customer || !(Number(customer.over90) > 0)) return;
    if (isDueForCollectorVisit(customer, visitDate)) stops.push(customer);
    else held.push(customer);
  });
  stops.sort(compareCollectorStops(visitDate));
  return { stops, held };
}

function centroidOfCodes(codes, customersByCode) {
  const pinned = (codes || [])
    .map((code) => customersByCode.get(normalizeCode(code)))
    .filter((customer) => Number.isFinite(Number(customer?.lat)) && Number.isFinite(Number(customer?.lng)));
  if (!pinned.length) return null;
  return {
    lat: pinned.reduce((sum, customer) => sum + Number(customer.lat), 0) / pinned.length,
    lng: pinned.reduce((sum, customer) => sum + Number(customer.lng), 0) / pinned.length,
  };
}

export function countsTowardCollectorMinimum(customer, minimum = COLLECTOR_VISIT_MIN_OUTSTANDING) {
  return Number(customer?.over90) >= minimum;
}

/** Days from the invoice date on the open invoices, same figure as the plan's Days column. */
export function oldestCollectorInvoiceDays(customer) {
  return (customer?.invoices || []).reduce((max, invoice) => {
    const days = Number(invoice?.overdueDays);
    return Number.isFinite(days) && days > max ? days : max;
  }, 0);
}

/** Short-morning fill. More than 60 days from the invoice date, and nothing above 90. */
export function qualifiesForCollectorOver60Fill(customer) {
  if (Number(customer?.over90) > 0) return false;
  return oldestCollectorInvoiceDays(customer) > 60;
}

function countedStops(stops, minimum) {
  return (stops || []).filter((stop) => countsTowardCollectorMinimum(stop, minimum)).length;
}

function takeDueCustomers(stops, candidates, claimed, visitDate, compare, accept, done) {
  const ranked = (candidates || [])
    .filter((customer) => (
      customer
      && !claimed.has(customer.code)
      && accept(customer)
      && isDueForCollectorVisit(customer, visitDate)
    ))
    .sort(compare);
  ranked.forEach((customer) => {
    if (done()) return;
    claimed.add(customer.code);
    stops.push(customer);
  });
}

/**
 * Due stops for the day's zone stay even above 13. An above-90 balance below
 * SAR 1,000 does not count toward the 13, even when the total outstanding is
 * higher. A shorter morning borrows the nearest unused customer whose above-90
 * balance is SAR 1,000 or more. If the visit list is still under 13, it adds
 * the nearest due customers whose oldest open invoice is more than 60 days
 * from its invoice date and who have nothing above 90 days.
 * Customers at 60 days from the invoice date or below stay off.
 */
export function planCollectorDays({
  days,
  customersByCode,
  minStops = COLLECTOR_VISIT_MIN_STOPS,
  minOutstanding = COLLECTOR_VISIT_MIN_OUTSTANDING,
  claimFromDate = "",
} = {}) {
  const centroids = (days || []).map((day) => centroidOfCodes(day.customerCodes, customersByCode));
  const above90Pool = [...(customersByCode?.values?.() || [])].filter((customer) => (
    Number(customer?.over90) > 0
  ));
  const claimed = new Set();
  const reserveFrom = String(claimFromDate || "").slice(0, 10);
  return (days || []).map((day, index) => {
    const split = splitCollectorDay(customersByCode, day.customerCodes, day.date);
    const stops = [...split.stops];
    // Days already finished stay on the week table, but a missed stop must
    // still be free to fill a later morning that is under 13.
    const reserve = !reserveFrom || String(day.date || "") >= reserveFrom;
    if (reserve) stops.forEach((stop) => claimed.add(stop.code));
    const center = centroids[index];
    const nearest = (left, right) => {
      const dist = distanceKm(left, center) - distanceKm(right, center);
      if (Math.abs(dist) > 0.05) return dist;
      return compareCollectorStops(day.date)(left, right);
    };
    if (countedStops(stops, minOutstanding) < minStops) {
      const beforeBorrow = stops.length;
      takeDueCustomers(
        stops,
        above90Pool,
        claimed,
        day.date,
        nearest,
        (customer) => Number(customer.over90) > 0 && countsTowardCollectorMinimum(customer, minOutstanding),
        () => countedStops(stops, minOutstanding) >= minStops,
      );
      for (let stopIndex = beforeBorrow; stopIndex < stops.length; stopIndex += 1) {
        stops[stopIndex] = { ...stops[stopIndex], added: true, addedReason: "over90" };
        if (!reserve) claimed.delete(stops[stopIndex].code);
      }
    }
    if (stops.length < minStops) {
      const beforeOver60 = stops.length;
      takeDueCustomers(
        stops,
        [...(customersByCode?.values?.() || [])],
        claimed,
        day.date,
        nearest,
        (customer) => qualifiesForCollectorOver60Fill(customer),
        () => stops.length >= minStops,
      );
      for (let stopIndex = beforeOver60; stopIndex < stops.length; stopIndex += 1) {
        stops[stopIndex] = { ...stops[stopIndex], added: true, addedReason: "over60" };
        if (!reserve) claimed.delete(stops[stopIndex].code);
      }
    }
    return {
      ...day,
      assigned: (day.customerCodes || []).length,
      stops,
      held: split.held,
      due: stops.length,
    };
  });
}

export function collectorDayFingerprint(stops) {
  return (stops || []).map((stop) => `${stop.code}:${Math.round(stop.total || 0)}`).join("|");
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function uniqueEmails(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const email = String(value || "").trim();
    const key = email.toLowerCase();
    if (!isEmail(email) || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

export function resolveCollectorVisitPlanRecipients(env = {}, profileEmail = "") {
  const configured = uniqueEmails(String(env.COLLECTOR_VISIT_PLAN_EMAIL_TO || "").split(/[,\s;]+/));
  if (configured.length) return configured;
  const primary = isEmail(profileEmail)
    ? String(profileEmail).trim()
    : DEFAULT_COLLECTOR_VISIT_PLAN_EMAIL_TO;
  return uniqueEmails([primary, ...COLLECTOR_VISIT_PLAN_COPY_TO]);
}

function waitLabel(date, visitDate) {
  if (!date) return "Never";
  const days = ksaDateDiffDays(visitDate, date);
  if (days == null) return date;
  return `${formatCollectorPlanDate(date)} (${days} days)`;
}

export function buildCollectorVisitPlanEmail({
  visitDate,
  area,
  zone,
  stops,
  held,
  week,
  outstandingAsOf,
  outsideCycle,
  incentiveSection = null,
}) {
  const titleDate = formatCollectorPlanDate(visitDate);
  const stopCount = (stops || []).length;
  const subject = `Collector visits for ${titleDate} — ${area || "Riyadh"} (${stopCount} stops)`;
  const weekRows = (week || []).map((day) => `
    <tr>
      <td style="padding:6px 8px;border-bottom:1px solid #d9e2e4;">${escapeHtml(formatCollectorPlanDate(day.date))}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #d9e2e4;">${escapeHtml(day.area || "")}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #d9e2e4;text-align:right;">${day.assigned || 0}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #d9e2e4;text-align:right;">${day.due || 0}</td>
    </tr>`).join("");
  const stopBlocks = (stops || []).map((stop, index) => {
    const invoiceRows = (stop.invoices || []).map((invoice) => `
      <tr>
        <td style="padding:4px 8px;border-bottom:1px solid #e6eeee;">${escapeHtml(invoice.refNo || "—")}</td>
        <td style="padding:4px 8px;border-bottom:1px solid #e6eeee;">${escapeHtml(invoice.invoiceDate || "—")}</td>
        <td style="padding:4px 8px;border-bottom:1px solid #e6eeee;text-align:right;">${invoice.overdueDays}</td>
        <td style="padding:4px 8px;border-bottom:1px solid #e6eeee;text-align:right;">${money(invoice.pending)}</td>
      </tr>`).join("") || `<tr><td colspan="4" style="padding:4px 8px;">Aging file only — invoice lines were not in the upload.</td></tr>`;
    const map = Number.isFinite(Number(stop.lat)) && Number.isFinite(Number(stop.lng))
      ? ` · <a href="https://maps.google.com/?q=${stop.lat},${stop.lng}">Map</a>`
      : "";
    const far = stop.far ? " · Pin is far from this zone — confirm the location before going." : "";
    return `
      <h3 style="margin:22px 0 6px;color:#0f4c5c;">${index + 1}. ${escapeHtml(stop.code)} ${escapeHtml(stop.name || "")}</h3>
      <p style="margin:0 0 8px;color:#334155;">
        ${escapeHtml(stop.area || stop.city || "Riyadh")} · ${escapeHtml(stop.salesman || "—")}
        ${map}<br>
        Last visit: ${escapeHtml(waitLabel(stop.lastVisit, visitDate))}
        · Last collection: ${escapeHtml(waitLabel(stop.lastCollection, visitDate))}<br>
        Outstanding <strong>SAR ${money(stop.total)}</strong>,
        of which above 90 days <strong>SAR ${money(stop.over90)}</strong>
        (61–90 ${money(stop.bucket6190)}, 91–120 ${money(stop.bucket91120)}, above 120 ${money(stop.bucket120)})${far}
        ${stop.addedReason === "over60" ? "<br>Oldest open invoice is more than 60 days from its invoice date, added because this morning still had fewer than 13 visits." : ""}
        ${stop.addedReason === "over90" || (stop.added && stop.addedReason !== "over60") ? "<br>Above 90 days of at least SAR 1,000, brought from another area so this morning has 13 such visits." : ""}
      </p>
      <table style="border-collapse:collapse;width:100%;max-width:640px;font-size:14px;">
        <thead>
          <tr style="background:#0f4c5c;color:#fff;">
            <th style="padding:6px 8px;text-align:left;">Invoice</th>
            <th style="padding:6px 8px;text-align:left;">Date</th>
            <th style="padding:6px 8px;text-align:right;">Days from invoice</th>
            <th style="padding:6px 8px;text-align:right;">Outstanding</th>
          </tr>
        </thead>
        <tbody>${invoiceRows}</tbody>
      </table>`;
  }).join("");
  const heldLines = (held || []).map((customer) => (
    `${customer.code} ${customer.name || ""} — visit ${customer.lastVisit || "never"}, collection ${customer.lastCollection || "never"}`
  ));
  const heldHtml = heldLines.length
    ? `<h3 style="margin:24px 0 6px;color:#0f4c5c;">In this zone, not tomorrow</h3>
      <p style="margin:0 0 8px;">Visited or collected in the last 7 days. They stay in this zone and come first once the gap has passed.</p>
      <ul>${heldLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
    : "";
  const outside = Number(outsideCycle) > 0
    ? `<p>${outsideCycle} other Riyadh customers above 90 days are not in this 6-day cycle. They join the next cycle.</p>`
    : "";
  const html = `<div style="font-family:Arial,sans-serif;color:#1f2933;">
    <p>Visit these customers on <strong>${escapeHtml(titleDate)}</strong>. Zone ${zone || ""} · ${escapeHtml(area || "Riyadh")}.</p>
    ${incentiveSection?.html || ""}
    <p>The 13 are customers whose balance above 90 days is SAR 1,000 or more. A smaller above-90 balance is still visited, even if the total outstanding is higher, but it does not count toward the 13. Nearby zones are used until there are 13 of SAR 1,000 or more above 90 days. If the list is still under 13 visits, customers whose oldest open invoice is more than 60 days from its invoice date are added until it reaches 13. Days are counted from the invoice date, not the due date. People seen or collected in the last 7 days wait. The longest wait is first.</p>
    <p style="color:#52606d;">Outstanding file ${escapeHtml(outstandingAsOf || "—")}, minus receipts and collections since that file, through 10 PM tonight.</p>
    <table style="border-collapse:collapse;width:100%;max-width:640px;font-size:14px;">
      <thead>
        <tr style="background:#0f4c5c;color:#fff;">
          <th style="padding:6px 8px;text-align:left;">Day</th>
          <th style="padding:6px 8px;text-align:left;">Zone</th>
          <th style="padding:6px 8px;text-align:right;">Above 90</th>
          <th style="padding:6px 8px;text-align:right;">To visit</th>
        </tr>
      </thead>
      <tbody>${weekRows}</tbody>
    </table>
    ${stopBlocks || "<p>No customer in tomorrow's zone is due. The ones recently visited are listed below.</p>"}
    ${heldHtml}
    ${outside}
  </div>`;
  const text = [
    `Collector visits for ${titleDate} — ${area || "Riyadh"} (${stopCount} stops)`,
    incentiveSection?.text || "",
    ...(stops || []).map((stop, index) => {
      const invoices = (stop.invoices || []).map((invoice) => (
        `  ${invoice.refNo || "—"} ${invoice.invoiceDate || ""} ${invoice.overdueDays} days SAR ${money(invoice.pending)}`
      )).join("\n");
      const fill = stop.addedReason === "over60" ? " | more than 60 days from the invoice date, added because this morning was under 13" : "";
      return `${index + 1}. ${stop.code} ${stop.name || ""} | SAR ${money(stop.total)} | above 90 SAR ${money(stop.over90)}${fill}\n${invoices}`;
    }),
    heldLines.length ? `Not tomorrow:\n${heldLines.join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return { subject, html, text };
}

const COLLECTOR_OUTCOME_LABELS = {
  FUNDS_RECEIVED: "Funds received",
  ASKED_COME_LATER: "Asked to come later",
  RESPONSIBLE_NOT_AVAILABLE: "Responsible not available",
  WRONG_CREDIT_DAYS: "Wrong credit days",
  NO_DUE_AS_PER_CUSTOMER: "No due according to customer",
  TRANSFER_TO_LEGAL: "Transfer to legal",
  PAID: "Paid",
  PARTIAL: "Partial",
  NOT_PAID: "Not Paid",
  PROMISED: "Promised To Pay",
};

export function formatCollectorOutcome(value) {
  const key = String(value || "").trim().toUpperCase();
  if (!key) return "—";
  if (COLLECTOR_OUTCOME_LABELS[key]) return COLLECTOR_OUTCOME_LABELS[key];
  return key.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatCollectorVisitClock(iso) {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  const parts = getKsaDateTimeParts(new Date(parsed));
  const hour = parts.hour === 24 ? 0 : parts.hour;
  return `${String(hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

function sumField(rows, field) {
  return round2((rows || []).reduce((sum, row) => sum + (Number(row?.[field]) || 0), 0));
}

function emailCells(headers, values, { background, color = "" } = {}) {
  return `<tr style="background:${background};">${values.map((value, index) => {
    const align = headers[index]?.align || "left";
    const tone = color ? `color:${color};` : "";
    return `<td style="padding:6px 8px;border-bottom:1px solid #d9e2e4;text-align:${align};${tone}">${escapeHtml(value)}</td>`;
  }).join("")}</tr>`;
}

function emailSectionTable({ headers, rows, zebra, total }) {
  if (!rows.length) return `<p style="margin:0 0 18px;">None.</p>`;
  const head = `<tr style="background:#0f4c5c;color:#fff;">${headers.map((header) => (
    `<th style="padding:6px 8px;text-align:${header.align || "left"};">${escapeHtml(header.label)}</th>`
  )).join("")}</tr>`;
  const body = rows.map((row, index) => emailCells(
    headers,
    row,
    { background: index % 2 ? zebra[1] : zebra[0] },
  )).join("");
  const footer = emailCells(headers, total, { background: "#ecfeff", color: "#0f4c5c" });
  return `<table style="border-collapse:collapse;width:100%;max-width:760px;font-size:14px;margin:0 0 18px;">
    <thead>${head}</thead><tbody>${body}${footer}</tbody></table>`;
}

export function buildCollectorPlanActualEmail({
  reportDate,
  area,
  zone,
  source,
  visited,
  missed,
  unplanned,
  far,
}) {
  const titleDate = formatCollectorPlanDate(reportDate);
  const plannedCount = (visited || []).length + (missed || []).length;
  const farCount = (far || []).length;
  const subject = plannedCount
    ? `Collector plan vs visits — ${titleDate} — ${visited.length} of ${plannedCount}`
    : `Collector plan vs visits — ${titleDate} — no planned stops`;
  const place = [zone ? `Zone ${zone}` : "", area || "Riyadh"].filter(Boolean).join(" · ");
  const sourceLine = source === "sent"
    ? "The planned list is the one sent at 10 PM."
    : "The planned list is rebuilt from this week’s zones, leaving out visits and receipts dated today.";
  const visitedRows = (visited || []).map((stop) => ([
    stop.code,
    stop.name || "",
    stop.area || stop.city || "",
    money(stop.total),
    money(stop.over90),
    formatCollectorVisitClock(stop.savedAt),
    formatCollectorOutcome(stop.outcome),
    money(stop.amount),
  ]));
  const missedRows = (missed || []).map((stop) => ([
    stop.code,
    stop.name || "",
    stop.area || stop.city || "",
    money(stop.total),
    money(stop.over90),
    stop.lastVisit ? formatCollectorPlanDate(stop.lastVisit) : "Never",
  ]));
  const extraRows = (unplanned || []).map((stop) => ([
    stop.code,
    stop.name || "",
    stop.area || stop.city || "",
    formatCollectorVisitClock(stop.savedAt),
    formatCollectorOutcome(stop.outcome),
    money(stop.amount),
  ]));
  const farRows = (far || []).map((stop) => ([
    stop.code,
    stop.name || "",
    stop.area || stop.city || "",
    formatCollectorFarDistance(stop),
    formatCollectorVisitClock(stop.savedAt),
    formatCollectorOutcome(stop.outcome),
    money(stop.amount),
    stop.planned ? "Yes" : "No",
  ]));
  const moneyHeaders = [
    { label: "Code" },
    { label: "Customer" },
    { label: "Area" },
    { label: "Outstanding", align: "right" },
    { label: "Above 90", align: "right" },
  ];
  const html = `<div style="font-family:Arial,sans-serif;color:#1f2933;">
    <p>Plan versus actual collector visits for <strong>${escapeHtml(titleDate)}</strong>. ${escapeHtml(place)}.</p>
    <p>
      Planned <strong>${plannedCount}</strong>.
      Visited on the plan <strong style="color:#166534;">${(visited || []).length}</strong>.
      Missed <strong style="color:#b91c1c;">${(missed || []).length}</strong>.
      Visited without a plan <strong style="color:#1d4ed8;">${(unplanned || []).length}</strong>.
      Far visits <strong style="color:#b45309;">${farCount}</strong> (not counted).
    </p>
    <p style="color:#52606d;">Far visits are listed separately and are not counted: more than 0.5 km from the customer pin, or at the MADIBA store. A planned customer with only a far visit stays missed. A visit with no GPS still counts. ${escapeHtml(sourceLine)}</p>
    <h2 style="margin:18px 0 8px;color:#166534;">Planned and visited</h2>
    ${emailSectionTable({
      headers: [
        ...moneyHeaders,
        { label: "Time" },
        { label: "Outcome" },
        { label: "Collected", align: "right" },
      ],
      rows: visitedRows,
      zebra: ["#f0fdf4", "#dcfce7"],
      total: [
        "Total",
        String((visited || []).length),
        "",
        money(sumField(visited, "total")),
        money(sumField(visited, "over90")),
        "",
        "",
        money(sumField(visited, "amount")),
      ],
    })}
    <h2 style="margin:18px 0 8px;color:#b91c1c;">Missed</h2>
    ${emailSectionTable({
      headers: [...moneyHeaders, { label: "Last visit" }],
      rows: missedRows,
      zebra: ["#fff1f2", "#fee2e2"],
      total: [
        "Total",
        String((missed || []).length),
        "",
        money(sumField(missed, "total")),
        money(sumField(missed, "over90")),
        "",
      ],
    })}
    <h2 style="margin:18px 0 8px;color:#1d4ed8;">Visited without a plan</h2>
    ${emailSectionTable({
      headers: [
        { label: "Code" },
        { label: "Customer" },
        { label: "Area" },
        { label: "Time" },
        { label: "Outcome" },
        { label: "Collected", align: "right" },
      ],
      rows: extraRows,
      zebra: ["#eff6ff", "#dbeafe"],
      total: ["Total", String((unplanned || []).length), "", "", "", money(sumField(unplanned, "amount"))],
    })}
    <h2 style="margin:18px 0 8px;color:#b45309;">Far visits (not counted)</h2>
    ${emailSectionTable({
      headers: [
        { label: "Code" },
        { label: "Customer" },
        { label: "Area" },
        { label: "Distance" },
        { label: "Time" },
        { label: "Outcome" },
        { label: "Collected", align: "right" },
        { label: "On plan" },
      ],
      rows: farRows,
      zebra: ["#fffbeb", "#fef3c7"],
      total: ["Total", String(farCount), "", "", "", "", money(sumField(far, "amount")), ""],
    })}
  </div>`;
  const line = (stop, extra) => `${stop.code} ${stop.name || ""}${extra ? ` | ${extra}` : ""}`;
  const text = [
    subject,
    `Planned ${plannedCount}. Visited on the plan ${(visited || []).length}. Missed ${(missed || []).length}. Visited without a plan ${(unplanned || []).length}. Far visits ${farCount} (not counted).`,
    "Far visits are listed separately and are not counted.",
    sourceLine,
    "Planned and visited:",
    visitedRows.length ? (visited || []).map((stop) => line(stop, `${formatCollectorVisitClock(stop.savedAt)} ${formatCollectorOutcome(stop.outcome)} SAR ${money(stop.amount)}`)).join("\n") : "None.",
    "Missed:",
    missedRows.length ? (missed || []).map((stop) => line(stop, `outstanding SAR ${money(stop.total)}`)).join("\n") : "None.",
    "Visited without a plan:",
    extraRows.length ? (unplanned || []).map((stop) => line(stop, `${formatCollectorVisitClock(stop.savedAt)} SAR ${money(stop.amount)}`)).join("\n") : "None.",
    "Far visits (not counted):",
    farRows.length ? (far || []).map((stop) => line(stop, `${formatCollectorFarDistance(stop)} ${formatCollectorVisitClock(stop.savedAt)} SAR ${money(stop.amount)}`)).join("\n") : "None.",
  ].join("\n\n");
  return { subject, html, text, plannedCount };
}
