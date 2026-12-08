import { haversineDistanceMeters } from "./homeLocation.js";
import { isProductPromoterRole, isSalesmanRole } from "./moduleAccess.js";

export const PROMOTER_SALESMAN_OVERLAP_GAP_MINUTES = 60;
export const PROMOTER_SALESMAN_OVERLAP_ENTRY_TYPES = [
  "VISIT_REPORT",
  "PROSPECT_FOLLOW_UP",
  "ORDER_DRAFT",
  "ORDER_SUBMITTED",
  "ORDER_EDITED",
];

function asText(value) {
  return String(value ?? "").trim();
}

export function normalizeCustomerCode(value) {
  return asText(value).toUpperCase();
}

export function parseActivityNote(note) {
  if (!note) return null;
  if (typeof note === "object") return note;
  try {
    return JSON.parse(String(note));
  } catch {
    return null;
  }
}

export function extractCustomerFromNote(note) {
  const parsed = parseActivityNote(note);
  if (!parsed || typeof parsed !== "object") {
    return { customerCode: "", customerName: "", outcome: "", latitude: null, longitude: null };
  }
  const location = parsed.location && typeof parsed.location === "object" ? parsed.location : parsed;
  const latitude = Number(location?.latitude ?? location?.lat);
  const longitude = Number(location?.longitude ?? location?.lng ?? location?.lon);
  return {
    customerCode: normalizeCustomerCode(parsed.customer_code || parsed.customerCode),
    customerName: asText(parsed.customer_name || parsed.customerName),
    outcome: asText(parsed.outcome),
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
  };
}

export function isOverlapEligibleEntryType(entryType) {
  return PROMOTER_SALESMAN_OVERLAP_ENTRY_TYPES.includes(asText(entryType).toUpperCase());
}

export function isPromoterSideRole(role) {
  return isProductPromoterRole(role);
}

export function isSalesmanSideRole(role) {
  return isSalesmanRole(role) && !isProductPromoterRole(role);
}

export function formatKsaClock(iso, timeZone = "Asia/Riyadh") {
  const date = new Date(iso || "");
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Pair each promoter customer activity with the closest salesman activity
 * on the same customer within maxGapMinutes. One row per
 * (promoter, salesman, customer) for the report day.
 */
export function findPromoterSalesmanOverlaps(events = [], {
  maxGapMinutes = PROMOTER_SALESMAN_OVERLAP_GAP_MINUTES,
} = {}) {
  const gapLimitMs = Math.max(0, Number(maxGapMinutes) || 0) * 60 * 1000;
  const promoters = [];
  const salesmen = [];

  (events || []).forEach((raw) => {
    const entryType = asText(raw.entryType || raw.entry_type).toUpperCase();
    if (!isOverlapEligibleEntryType(entryType)) return;
    const createdAt = raw.createdAt || raw.created_at;
    const at = new Date(createdAt || "");
    if (Number.isNaN(at.getTime())) return;

    const fromNote = extractCustomerFromNote(raw.note);
    const customerCode = normalizeCustomerCode(raw.customerCode || raw.customer_code || fromNote.customerCode);
    if (!customerCode) return;

    const role = raw.role;
    const row = {
      userId: asText(raw.userId || raw.user_id),
      salesmanCode: asText(raw.salesmanCode || raw.salesman_code).toUpperCase(),
      salesmanName: asText(raw.salesmanName || raw.salesman_name) || asText(raw.salesmanCode || raw.salesman_code),
      role,
      entryType,
      createdAt: at.toISOString(),
      createdAtMs: at.getTime(),
      customerCode,
      customerName: asText(raw.customerName || raw.customer_name) || fromNote.customerName,
      outcome: asText(raw.outcome) || fromNote.outcome,
      latitude: Number.isFinite(Number(raw.latitude)) ? Number(raw.latitude) : fromNote.latitude,
      longitude: Number.isFinite(Number(raw.longitude)) ? Number(raw.longitude) : fromNote.longitude,
    };

    if (isPromoterSideRole(role)) promoters.push(row);
    else if (isSalesmanSideRole(role)) salesmen.push(row);
  });

  const best = new Map();
  promoters.forEach((promoter) => {
    salesmen.forEach((salesman) => {
      if (salesman.customerCode !== promoter.customerCode) return;
      if (salesman.userId && promoter.userId && salesman.userId === promoter.userId) return;
      const gapMs = Math.abs(salesman.createdAtMs - promoter.createdAtMs);
      if (gapMs > gapLimitMs) return;

      const key = [
        promoter.userId || promoter.salesmanCode,
        salesman.userId || salesman.salesmanCode,
        promoter.customerCode,
      ].join("|");
      const gapMinutes = Math.round(gapMs / 60000);
      const distanceMeters = haversineDistanceMeters(
        { latitude: promoter.latitude, longitude: promoter.longitude },
        { latitude: salesman.latitude, longitude: salesman.longitude },
      );
      const candidate = {
        customerCode: promoter.customerCode,
        customerName: promoter.customerName || salesman.customerName || "",
        promoterCode: promoter.salesmanCode,
        promoterName: promoter.salesmanName,
        promoterTime: formatKsaClock(promoter.createdAt),
        promoterEntryType: promoter.entryType,
        promoterOutcome: promoter.outcome,
        salesmanCode: salesman.salesmanCode,
        salesmanName: salesman.salesmanName,
        salesmanTime: formatKsaClock(salesman.createdAt),
        salesmanEntryType: salesman.entryType,
        salesmanOutcome: salesman.outcome,
        gapMinutes,
        distanceMeters: distanceMeters == null ? null : Math.round(distanceMeters),
        promoterAt: promoter.createdAt,
        salesmanAt: salesman.createdAt,
      };
      const previous = best.get(key);
      if (!previous || candidate.gapMinutes < previous.gapMinutes) {
        best.set(key, candidate);
      }
    });
  });

  return [...best.values()].sort((left, right) => {
    const gap = left.gapMinutes - right.gapMinutes;
    if (gap) return gap;
    const salesman = asText(left.salesmanName).localeCompare(asText(right.salesmanName));
    if (salesman) return salesman;
    return asText(left.customerCode).localeCompare(asText(right.customerCode));
  });
}
