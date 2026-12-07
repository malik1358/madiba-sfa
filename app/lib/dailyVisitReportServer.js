import {
  CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM,
  customerHasSavedLocation,
  distanceFromCustomerKm,
  isFarFromCustomer,
} from "./customerLocation.js";
import {
  enrichVisitsWithDistances,
  extractAreaFromActivityNote,
  extractStreetFromActivityNote,
  formatCollectorDisplayName,
  formatGpsCapturePlatformLabel,
  computeSpeedKmh,
  resolveWaitingMinutesFromPreviousVisit,
  resolveDistanceFromPreviousVisitKm,
  computeEstimatedTransitHours,
  haversineDistanceKm,
  findPreviousWaitingAnchorRow,
  hasGpsCoordinates,
  inferGpsCapturePlatformFromNote,
  parseGpsFromActivityNote,
  summarizeRouteDistanceKm,
} from "./geo.js";
import { isMissingSchemaColumn } from "./performanceKpis.js";
import { sumOrderLineValue } from "./collectionDaySummary.js";
import { loadCollectionDaySummaryForUser } from "./collectionDaySummaryServer.js";
import { buildDayRoutePoints } from "./dayRouteMap.js";
import { assignOnSiteVisitNumbers, attachAcceptedGpsUpdateMarkers, buildVisitDaySplit, hideDuplicateVisitEntries, hideSupersededOrderDrafts, loginLogoutLocationNotes, markVisitsWithAcceptedGpsHistory, shouldMarkVisitFarFromCustomer } from "./dailyVisitReportStats.js";
import { filterLogsByKsaEventDate, ksaDayBounds } from "./workdayActivity.js";
import { normalizeMultiSelectValues } from "./multiSelect.js";
import {
  isPlaceholderProspectName,
  parseOfflineProspectIdFromCustomerCode,
  parseProspectIdFromCustomerCode,
  prospectCustomerCodes,
  prospectDisplayName,
  resolveProspectCustomerCode,
} from "./prospects.js";

const PROSPECT_FOLLOW_UP_OUTCOME = "Order not received";

const ACTIVITY_ENTRY_TYPES = [
  "VISIT_REPORT",
  "PROSPECT_FOLLOW_UP",
  "ORDER_DRAFT",
  "ORDER_EDITED",
  "ORDER_SUBMITTED",
  "GPS_PING",
  "MORNING_ATTENDANCE",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
  "END_OF_DAY",
];

const WORKDAY_GPS_ENTRY_TYPES = new Set([
  "GPS_PING",
  "MORNING_ATTENDANCE",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
  "END_OF_DAY",
]);

const TRANSACTION_LABELS = {
  COLLECTION_VISIT: "Collection visit",
  VISIT_REPORT: "Visit report",
  ORDER_DRAFT: "Order draft",
  ORDER_EDITED: "Order edited",
  ORDER_SUBMITTED: "Order submitted",
  MORNING_ATTENDANCE: "Login",
  END_OF_DAY: "Logout",
  LUNCH_BREAK_OUT: "Lunch out",
  LUNCH_BREAK_IN: "Lunch in",
  GPS_PING: "Idle GPS ping",
};

const ENTRY_COUNT_EXCLUDED_TYPES = new Set(["GPS_PING", "VISIT_REPORT"]);

const FIELD_CUSTOMER_TYPES = new Set([
  "COLLECTION_VISIT",
  "VISIT_REPORT",
  "ORDER_DRAFT",
  "ORDER_EDITED",
  "ORDER_SUBMITTED",
]);

export function buildFieldVisitStats(entries = []) {
  const byCode = new Map();
  (entries || []).forEach((entry) => {
    const type = String(entry?.transactionType || entry?.transaction_type || "").trim().toUpperCase();
    if (!FIELD_CUSTOMER_TYPES.has(type)) return;
    const code = normalizeCode(entry?.customerCode || entry?.customer_code);
    if (!code) return;
    const existing = byCode.get(code) || {
      customerCode: code,
      customerName: "",
      amountCollected: 0,
    };
    const name = String(entry?.customerName || entry?.customer_name || "").trim();
    if (name) existing.customerName = existing.customerName || name;
    if (type === "COLLECTION_VISIT") {
      const amount = Number(entry?.amountReceived ?? entry?.amount_received ?? 0);
      if (Number.isFinite(amount) && amount > 0) existing.amountCollected += amount;
    }
    byCode.set(code, existing);
  });

  const customers = [...byCode.values()].sort((left, right) => (
    left.customerName.localeCompare(right.customerName) || left.customerCode.localeCompare(right.customerCode)
  ));

  return {
    uniqueCustomers: customers.length,
    customers,
  };
}

export function countsTowardDailyVisitEntryStats(entry) {
  const type = String(entry?.transactionType || entry?.transaction_type || "").trim().toUpperCase();
  return !ENTRY_COUNT_EXCLUDED_TYPES.has(type);
}

export function countDailyVisitEntries(entries) {
  return (entries || []).filter(countsTowardDailyVisitEntryStats).length;
}

export function countFarFromCustomerEntries(entries) {
  return (entries || []).filter((entry) => (
    countsTowardDailyVisitEntryStats(entry) && Boolean(entry?.isFarFromCustomer)
  )).length;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

export function resolveVisitCustomerName(customer, entry) {
  const code = normalizeCode(entry?.customer_code || entry?.customerCode || customer?.customer_code);
  const candidates = [
    customer?.customer_name,
    entry?.meta?.customerName,
    entry?.customer_name,
    entry?.customerName,
  ];
  for (const candidate of candidates) {
    const name = String(candidate || "").trim();
    if (name && !isPlaceholderProspectName(name, code)) return name;
  }
  return code || "";
}

export function mergeProspectsIntoCustomerMap(customerMap, prospects = []) {
  (prospects || []).forEach((prospect) => {
    const name = prospectDisplayName(prospect);
    prospectCustomerCodes(prospect).forEach((code) => {
      const existing = customerMap.get(code) || {};
      const existingName = String(existing.customer_name || "").trim();
      const keepExistingName = existingName && !isPlaceholderProspectName(existingName, code);
      customerMap.set(code, {
        ...existing,
        customer_code: existing.customer_code || code,
        customer_name: keepExistingName ? existingName : (name || existingName || code),
        latitude: existing.latitude ?? prospect.latitude ?? null,
        longitude: existing.longitude ?? prospect.longitude ?? null,
        area: existing.area || prospect.area || prospect.city || "",
      });
    });
  });
  return customerMap;
}

function prospectCodesNeedingLookup(customerCodes, customerMap) {
  return (customerCodes || []).filter((code) => {
    if (!parseProspectIdFromCustomerCode(code) && !parseOfflineProspectIdFromCustomerCode(code)) {
      return false;
    }
    const existingName = String(customerMap.get(code)?.customer_name || "").trim();
    return !existingName || isPlaceholderProspectName(existingName, code);
  });
}

async function loadProspectsForCustomerCodes(admin, customerCodes) {
  const ids = [...new Set(
    (customerCodes || []).map((code) => parseProspectIdFromCustomerCode(code)).filter(Boolean),
  )];
  const offlineIds = [...new Set(
    (customerCodes || []).map((code) => parseOfflineProspectIdFromCustomerCode(code)).filter(Boolean),
  )];
  if (!ids.length && !offlineIds.length) return [];

  const rows = [];

  async function load(column, values, selects) {
    if (!values.length) return;
    let lastError = null;
    for (const select of selects) {
      const result = await admin.from("prospects").select(select).in(column, values);
      if (!result.error) {
        rows.push(...(result.data || []));
        return;
      }
      lastError = result.error;
      if (isMissingTableError(result.error)) return;
      if (!isMissingColumnError(result.error) && !isMissingSchemaColumn(result.error)) {
        throw result.error;
      }
    }
    if (column === "offline_id") return;
    if (lastError) throw lastError;
  }

  await load("id", ids, [
    "id,company_name,remarks,latitude,longitude,city,area",
    "id,company_name,remarks,city,area",
  ]);
  await load("offline_id", offlineIds, [
    "id,company_name,offline_id,remarks,latitude,longitude,city,area",
    "id,company_name,offline_id,remarks",
  ]);
  return rows;
}

function isMissingTableError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || message.includes("could not find the table")
    || (message.includes("relation") && message.includes("does not exist"));
}

function isMissingColumnError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42703" || message.includes("column") && message.includes("does not exist");
}

function parseActivityNote(note) {
  if (!note) return null;
  try {
    return typeof note === "string" ? JSON.parse(note) : note;
  } catch {
    return null;
  }
}

function buildEntryBase({
  id,
  userId,
  savedAt,
  customerCode,
  transactionType,
  latitude,
  longitude,
  meta = {},
}) {
  return {
    id,
    user_id: userId,
    saved_at: savedAt,
    customer_code: normalizeCode(customerCode),
    transaction_type: transactionType,
    latitude,
    longitude,
    meta,
  };
}

/** `userIdFilter` is one user id or an array of ids; empty means every user. */
function applyUserIdFilter(query, column, userIdFilter) {
  const ids = normalizeMultiSelectValues(userIdFilter);
  if (ids.length === 1) return query.eq(column, ids[0]);
  if (ids.length > 1) return query.in(column, ids);
  return query;
}

async function loadCollectionVisitEntries(admin, startIso, endIso, userIdFilter) {
  let query = admin
    .from("collection_visits")
    .select("id,customer_code,visit_outcome,payment_status,amount_received,saved_at,latitude,longitude,created_by")
    .gte("saved_at", startIso)
    .lte("saved_at", endIso)
    .order("saved_at", { ascending: true });

  query = applyUserIdFilter(query, "created_by", userIdFilter);

  let { data, error } = await query;
  if (error && isMissingColumnError(error)) {
    ({ data, error } = await admin
      .from("collection_visits")
      .select("id,customer_code,visit_outcome,amount_received,saved_at,created_by")
      .gte("saved_at", startIso)
      .lte("saved_at", endIso)
      .order("saved_at", { ascending: true }));
  }

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  return (data || []).map((row) => buildEntryBase({
    id: `collection-${row.id}`,
    userId: row.created_by,
    savedAt: row.saved_at,
    customerCode: row.customer_code,
    transactionType: "COLLECTION_VISIT",
    latitude: row.latitude,
    longitude: row.longitude,
    meta: {
      visitOutcome: row.visit_outcome || row.payment_status,
      amountReceived: Number(row.amount_received || 0),
    },
  }));
}

async function loadActivityLogEntries(admin, startIso, endIso, userIdFilter, reportDate) {
  const widenedStart = new Date(startIso);
  widenedStart.setUTCDate(widenedStart.getUTCDate() - 1);
  const widenedEnd = new Date(endIso);
  widenedEnd.setUTCDate(widenedEnd.getUTCDate() + 1);

  let query = admin
    .from("daily_activity_logs")
    .select("id,user_id,entry_type,note,created_at")
    .in("entry_type", ACTIVITY_ENTRY_TYPES)
    .gte("created_at", widenedStart.toISOString())
    .lte("created_at", widenedEnd.toISOString())
    .order("created_at", { ascending: true });

  query = applyUserIdFilter(query, "user_id", userIdFilter);

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) return { entries: [], orderIds: [] };
    throw error;
  }

  const filteredLogs = filterLogsByKsaEventDate(data || [], reportDate);
  const orderIds = [];

  const entries = filteredLogs.map((row) => {
    const parsed = parseActivityNote(row.note) || {};
    const gps = parseGpsFromActivityNote(row.note) || {};
    const entryType = String(row.entry_type || parsed.action || "ACTIVITY").toUpperCase();
    // New-customer "Order not received" follow-ups are prospect visits without an order.
    const prospectFollowUp = entryType === "PROSPECT_FOLLOW_UP";
    const customerCode = parsed.customer_code || parsed.customerCode || (prospectFollowUp
      ? resolveProspectCustomerCode({ id: parsed.prospect_id, offline_id: parsed.offline_id })
      : "");
    const orderId = parsed.order_id || parsed.orderId || null;
    if (orderId) orderIds.push(Number(orderId));

    return buildEntryBase({
      id: `activity-${row.id}`,
      userId: row.user_id,
      savedAt: parsed.captured_at || parsed.capturedAt || row.created_at,
      customerCode,
      transactionType: prospectFollowUp ? "VISIT_REPORT" : entryType,
      latitude: gps.latitude,
      longitude: gps.longitude,
      meta: {
        orderId,
        outcome: parsed.outcome || (prospectFollowUp ? PROSPECT_FOLLOW_UP_OUTCOME : null),
        prospectFollowUp,
        followUpDate: parsed.follow_up_date || null,
        activityNote: row.note,
        autoClosed: Boolean(parsed.autoClosed),
        customerName: parsed.customer_name || parsed.customerName || "",
        gpsLocationUpdateAccepted: parsed.customer_gps_update_accepted === true
          || parsed.gps_location_update_accepted === true
          || parsed.action === "CUSTOMER_GPS_UPDATE_ACCEPTED",
        collectionVisitId: parsed.collection_visit_id || null,
      },
    });
  });

  return { entries, orderIds: [...new Set(orderIds.filter(Boolean))] };
}

// Older follow-up logs from offline prospects carry no prospect id or code.
export async function resolveCodelessProspectFollowUps(admin, entries = []) {
  const pending = (entries || []).filter((entry) => (
    entry?.meta?.prospectFollowUp && !entry.customer_code && entry.user_id && entry.meta?.followUpDate
  ));
  if (!pending.length) return entries;

  const userIds = [...new Set(pending.map((entry) => entry.user_id))];
  const dates = [...new Set(pending.map((entry) => String(entry.meta.followUpDate).slice(0, 10)))];
  const { data, error } = await admin
    .from("prospects")
    .select("id,offline_id,remarks,company_name,created_by,created_at,follow_up_date")
    .in("created_by", userIds)
    .in("follow_up_date", dates);
  if (error || !Array.isArray(data) || !data.length) return entries;

  const used = new Set();
  return entries.map((entry) => {
    if (!pending.includes(entry)) return entry;
    const entryMs = new Date(entry.saved_at).getTime();
    const match = data
      .filter((prospect) => (
        !used.has(prospect.id)
        && prospect.created_by === entry.user_id
        && String(prospect.follow_up_date || "").slice(0, 10) === String(entry.meta.followUpDate).slice(0, 10)
      ))
      .sort((left, right) => (
        Math.abs(new Date(left.created_at).getTime() - entryMs)
        - Math.abs(new Date(right.created_at).getTime() - entryMs)
      ))[0];
    if (!match) return entry;
    used.add(match.id);
    return {
      ...entry,
      customer_code: normalizeCode(resolveProspectCustomerCode(match)),
      meta: { ...entry.meta, customerName: entry.meta.customerName || prospectDisplayName(match) },
    };
  });
}

async function loadCustomerGpsHistoryForVisits(admin, customerCodes, userIds, startIso, endIso) {
  if (!customerCodes.length || !userIds.length) return [];

  const { data, error } = await admin
    .from("customer_gps_history")
    .select("customer_code,latitude,longitude,previous_latitude,previous_longitude,source,updated_by,created_at")
    .in("customer_code", customerCodes)
    .in("updated_by", userIds)
    .gte("created_at", startIso)
    .lte("created_at", endIso);

  if (error && (isMissingTableError(error) || isMissingColumnError(error))) return [];
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

async function hydrateOrderCustomers(admin, orderIds) {
  if (!orderIds.length) return new Map();

  const { data, error } = await admin
    .from("sales_orders")
    .select("id,customer_code,customer_name")
    .in("id", orderIds);

  if (error) {
    if (isMissingTableError(error)) return new Map();
    throw error;
  }

  return new Map((data || []).map((row) => [Number(row.id), row]));
}

async function hydrateOrderValues(admin, orderIds) {
  if (!orderIds.length) return new Map();

  const { data, error } = await admin
    .from("sales_order_items")
    .select("order_id,line_value,quantity,rate")
    .in("order_id", orderIds);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return new Map();
    throw error;
  }

  const values = new Map();
  (data || []).forEach((line) => {
    const orderId = Number(line?.order_id);
    if (!orderId) return;
    values.set(orderId, Number(values.get(orderId) || 0) + sumOrderLineValue([line]));
  });
  return values;
}

function enrichEntries(entries, customerMap, profileMap) {
  const sorted = [...entries].sort(
    (left, right) => new Date(left.saved_at).getTime() - new Date(right.saved_at).getTime(),
  );

  const withRoute = enrichVisitsWithDistances(sorted);
  const timelineForWaiting = withRoute.map((entry) => ({
    savedAt: entry.saved_at,
    saved_at: entry.saved_at,
    transactionType: entry.transaction_type,
    latitude: entry.latitude,
    longitude: entry.longitude,
  }));

  return withRoute.map((entry, index) => {
    const customer = customerMap.get(normalizeCode(entry.customer_code)) || {};
    const profile = profileMap.get(entry.user_id) || {};
    const entryLocation = { latitude: entry.latitude, longitude: entry.longitude };
    const distanceKm = distanceFromCustomerKm(entryLocation, customer);
    const gpsLocationUpdateAccepted = Boolean(entry.meta?.gpsLocationUpdateAccepted);
    const firstCustomerGpsCaptured = Boolean(entry.meta?.firstCustomerGpsCaptured);
    const farFromCustomer = shouldMarkVisitFarFromCustomer(
      entry,
      isFarFromCustomer(entryLocation, customer),
    );
    const previousAnchor = findPreviousWaitingAnchorRow(timelineForWaiting, index);
    const distanceFromPreviousKm = resolveDistanceFromPreviousVisitKm(withRoute, index);
    const speedFromAt = previousAnchor?.savedAt ?? previousAnchor?.saved_at
      ?? (index > 0 ? withRoute[index - 1]?.saved_at : null);
    const speedKmh = speedFromAt
      ? computeSpeedKmh(distanceFromPreviousKm, speedFromAt, entry.saved_at)
      : null;
    const waitingMinutesFromPrevious = resolveWaitingMinutesFromPreviousVisit(timelineForWaiting, index);
    const anchorDistanceKm = previousAnchor && hasGpsCoordinates(previousAnchor) && hasGpsCoordinates(entry)
      ? haversineDistanceKm(
        Number(previousAnchor.latitude),
        Number(previousAnchor.longitude),
        Number(entry.latitude),
        Number(entry.longitude),
      )
      : null;
    const estimatedTransitMinutesFromPrevious = anchorDistanceKm === null
      ? null
      : Math.round((computeEstimatedTransitHours(anchorDistanceKm) || 0) * 60);
    const area = String(customer.area || extractAreaFromActivityNote(entry.meta?.activityNote) || "").trim();
    const street = extractStreetFromActivityNote(entry.meta?.activityNote);
    const capturePlatform = entry.meta?.activityNote
      ? inferGpsCapturePlatformFromNote(entry.meta?.activityNote)
      : null;

    return {
      id: entry.id,
      visitSequence: entry.visitSequence,
      savedAt: entry.saved_at,
      userId: entry.user_id,
      userName: formatCollectorDisplayName(profile),
      customerCode: entry.customer_code,
      customerName: resolveVisitCustomerName(customer, entry),
      transactionType: entry.transaction_type,
      transactionLabel: entry.meta?.prospectFollowUp
        ? "Prospect visit"
        : TRANSACTION_LABELS[entry.transaction_type] || entry.transaction_type,
      visitOutcome: entry.meta?.visitOutcome || entry.meta?.outcome || null,
      amountReceived: Number(entry.meta?.amountReceived || 0),
      orderId: entry.meta?.orderId || null,
      orderValue: Number(entry.meta?.orderValue || 0),
      logoutAutoClosed: entry.transaction_type === "END_OF_DAY" && entry.meta?.autoClosed,
      entryLatitude: entry.latitude,
      entryLongitude: entry.longitude,
      customerLatitude: customer.latitude,
      customerLongitude: customer.longitude,
      hasEntryGps: hasGpsCoordinates(entry),
      hasCustomerLocation: customerHasSavedLocation(customer),
      distanceFromCustomerKm: distanceKm,
      distanceFromPreviousKm,
      speedKmh,
      waitingMinutesFromPrevious,
      estimatedTransitMinutesFromPrevious,
      area,
      street,
      capturePlatform,
      capturePlatformLabel: capturePlatform ? formatGpsCapturePlatformLabel(capturePlatform) : null,
      isFarFromCustomer: farFromCustomer,
      gpsLocationUpdateAccepted,
      firstCustomerGpsCaptured,
      farThresholdKm: CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM,
    };
  });
}

function emptyUserReport(userId, profile) {
  return {
    userId,
    userName: formatCollectorDisplayName(profile || {}),
    homeLocation: hasGpsCoordinates({
      latitude: profile?.home_latitude,
      longitude: profile?.home_longitude,
    }) ? {
      latitude: Number(profile.home_latitude),
      longitude: Number(profile.home_longitude),
    } : null,
    email: String(profile?.report_email || profile?.email || "").trim(),
    reportEmail: String(profile?.report_email || "").trim(),
    visitCount: 0,
    farFromCustomerCount: 0,
    totalRouteDistanceKm: 0,
    entries: [],
    idleGaps: [],
    routePoints: [],
    daySummary: null,
  };
}

async function loadProfilesById(admin, userIds, { includeActive = false } = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return [];

  const extra = includeActive ? ",is_active" : "";
  const full = `id,salesman_code,salesman_name,role,email,report_email,home_latitude,home_longitude${extra}`;
  const fallback = `id,salesman_code,salesman_name,role,email${extra}`;

  let result = await admin.from("profiles").select(full).in("id", ids);
  if (result.error && isMissingSchemaColumn(result.error)) {
    result = await admin.from("profiles").select(`id,salesman_code,salesman_name,role,email,report_email${extra}`).in("id", ids);
  }
  if (result.error && isMissingSchemaColumn(result.error)) {
    result = await admin.from("profiles").select(fallback).in("id", ids);
  }
  if (result.error) throw result.error;
  return result.data || [];
}

export async function buildDailyVisitReport(admin, { date, userIdFilter = "" } = {}) {
  const { startIso, endIso } = ksaDayBounds(date);
  const filterUserIds = normalizeMultiSelectValues(userIdFilter);

  const [collectionEntries, activityResult, allCollectionEntries, allActivityResult] = await Promise.all([
    loadCollectionVisitEntries(admin, startIso, endIso, filterUserIds),
    loadActivityLogEntries(admin, startIso, endIso, filterUserIds, date),
    loadCollectionVisitEntries(admin, startIso, endIso, null),
    loadActivityLogEntries(admin, startIso, endIso, null, date),
  ]);

  const [orderMap, orderValueMap] = await Promise.all([
    hydrateOrderCustomers(admin, activityResult.orderIds),
    hydrateOrderValues(admin, activityResult.orderIds),
  ]);
  const activityEntries = (await resolveCodelessProspectFollowUps(admin, activityResult.entries)).map((entry) => {
    const orderId = Number(entry.meta?.orderId);
    const order = orderId ? orderMap.get(orderId) : null;
    const orderValue = orderId ? Number(orderValueMap.get(orderId) || 0) : 0;
    return {
      ...entry,
      customer_code: entry.customer_code || order?.customer_code || "",
      meta: {
        ...entry.meta,
        customerName: entry.meta?.customerName || order?.customer_name,
        orderValue,
      },
    };
  });

  const historyCustomerCodes = [...new Set([...collectionEntries, ...activityEntries]
    .map((entry) => normalizeCode(entry.customer_code))
    .filter(Boolean))];
  const historyUserIds = [...new Set([...collectionEntries, ...activityEntries]
    .map((entry) => entry.user_id)
    .filter(Boolean))];
  const acceptedGpsHistory = await loadCustomerGpsHistoryForVisits(
    admin,
    historyCustomerCodes,
    historyUserIds,
    startIso,
    endIso,
  );
  const rawEntries = attachAcceptedGpsUpdateMarkers(
    markVisitsWithAcceptedGpsHistory([...collectionEntries, ...activityEntries], acceptedGpsHistory),
  ).filter((entry) => (
    entry.customer_code
    || WORKDAY_GPS_ENTRY_TYPES.has(entry.transaction_type)
    || entry.meta?.prospectFollowUp
  ));
  const userIds = [...new Set(rawEntries.map((entry) => entry.user_id).filter(Boolean))];
  const customerCodes = [...new Set(rawEntries.map((entry) => normalizeCode(entry.customer_code)).filter(Boolean))];

  const [profiles, customersResult] = await Promise.all([
    userIds.length ? loadProfilesById(admin, userIds) : Promise.resolve([]),
    customerCodes.length
      ? admin.from("customers").select("customer_code,customer_name,latitude,longitude,area").in("customer_code", customerCodes)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const { data: customers, error: customersError } = customersResult;
  if (customersError && !isMissingTableError(customersError)) throw customersError;

  const profileMap = new Map((profiles || []).map((row) => [row.id, row]));
  const customerMap = new Map((customers || []).map((row) => [normalizeCode(row.customer_code), row]));
  const prospectLookupCodes = prospectCodesNeedingLookup(customerCodes, customerMap);
  if (prospectLookupCodes.length) {
    mergeProspectsIntoCustomerMap(
      customerMap,
      await loadProspectsForCustomerCodes(admin, prospectLookupCodes),
    );
  }

  const grouped = new Map();
  rawEntries.forEach((entry) => {
    const key = entry.user_id || "unknown";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(entry);
  });
  grouped.forEach((rows, key) => {
    grouped.set(key, hideDuplicateVisitEntries(hideSupersededOrderDrafts(rows)));
  });

  const users = [...grouped.entries()].map(([entryUserId, rows]) => {
    const enrichedEntries = assignOnSiteVisitNumbers(enrichEntries(rows, customerMap, profileMap));
    const profile = profileMap.get(entryUserId) || {};
    return {
      userId: entryUserId,
      userName: formatCollectorDisplayName(profile),
      homeLocation: hasGpsCoordinates({
        latitude: profile.home_latitude,
        longitude: profile.home_longitude,
      }) ? {
        latitude: Number(profile.home_latitude),
        longitude: Number(profile.home_longitude),
      } : null,
      email: String(profile.email || "").trim(),
      reportEmail: String(profile.report_email || "").trim(),
      visitCount: countDailyVisitEntries(enrichedEntries),
      farFromCustomerCount: countFarFromCustomerEntries(enrichedEntries),
      totalRouteDistanceKm: summarizeRouteDistanceKm(rows),
      entries: enrichedEntries,
    };
  }).sort((left, right) => left.userName.localeCompare(right.userName));

  const allDayUserIds = [...new Set([
    ...allCollectionEntries.map((entry) => entry.user_id),
    ...allActivityResult.entries.map((entry) => entry.user_id),
    ...filterUserIds,
  ].filter(Boolean))];
  const dayProfiles = allDayUserIds.length
    ? await loadProfilesById(admin, allDayUserIds)
    : [];

  const dayProfileMap = new Map((dayProfiles || []).map((row) => [row.id, row]));
  const availableUsers = (dayProfiles || []).map((row) => ({
    userId: row.id,
    userName: formatCollectorDisplayName(row),
    reportEmail: String(row.report_email || "").trim(),
    email: String(row.email || "").trim(),
  })).sort((left, right) => left.userName.localeCompare(right.userName));

  const summaryUserIds = filterUserIds.length
    ? filterUserIds
    : [...new Set(users.map((entryUser) => entryUser.userId).filter(Boolean))];

  const summaryEntries = await Promise.all(
    summaryUserIds.map(async (entryUserId) => {
      const reportUser = users.find((entryUser) => entryUser.userId === entryUserId);
      const activities = (grouped.get(entryUserId) || [])
        .filter((row) => String(row.transaction_type || "").toUpperCase() !== "GPS_PING")
        .map((row) => ({ saved_at: row.saved_at }));
      const summaryPayload = await loadCollectionDaySummaryForUser(admin, entryUserId, date, {
        activities,
        fieldVisitStats: buildFieldVisitStats(reportUser?.entries || []),
      });
      return [entryUserId, summaryPayload.daySummary];
    }),
  );
  const summaryByUserId = new Map(summaryEntries);

  const usersWithSummary = users.map((entryUser) => {
    const daySummary = summaryByUserId.get(entryUser.userId) || null;
    const idleGaps = daySummary?.idleGaps || [];
    return {
      ...entryUser,
      daySummary,
      idleGaps,
      activitySplit: buildVisitDaySplit(entryUser.entries, daySummary?.stats || {}),
      locationNotes: loginLogoutLocationNotes(entryUser.entries),
      routePoints: buildDayRoutePoints(entryUser.entries, idleGaps),
    };
  });

  const missingFilterUserIds = filterUserIds.filter((id) => !usersWithSummary.some((entryUser) => entryUser.userId === id));
  if (missingFilterUserIds.length) {
    missingFilterUserIds.forEach((id) => {
      usersWithSummary.push({
        ...emptyUserReport(id, dayProfileMap.get(id) || {}),
        daySummary: summaryByUserId.get(id) || null,
      });
    });
    usersWithSummary.sort((left, right) => left.userName.localeCompare(right.userName));
  }

  const flatEntries = usersWithSummary.flatMap((entryUser) => entryUser.entries || []);

  return {
    date,
    thresholdKm: CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM,
    visitCount: countDailyVisitEntries(flatEntries),
    userCount: usersWithSummary.length,
    farFromCustomerCount: countFarFromCustomerEntries(flatEntries),
    totalRouteDistanceKm: usersWithSummary.reduce((sum, entryUser) => sum + Number(entryUser.totalRouteDistanceKm || 0), 0),
    daySummary: usersWithSummary.length === 1 ? usersWithSummary[0].daySummary : null,
    availableUsers,
    users: usersWithSummary,
  };
}

const FIELD_REPORT_ROLES = new Set(["salesman", "collector"]);

export function shouldEmailVisitReportForRole(role) {
  return FIELD_REPORT_ROLES.has(String(role || "").trim().toLowerCase());
}

export async function loadProfilesForVisitReportEmails(admin) {
  const extra = "id,role,salesman_code,salesman_name,email,report_email,is_active";
  const fallback = "id,role,salesman_code,salesman_name,email,is_active";
  let result = await admin.from("profiles").select(extra);
  if (result.error && isMissingSchemaColumn(result.error)) {
    result = await admin.from("profiles").select(fallback);
  }
  if (result.error) throw result.error;
  return (result.data || []).filter((row) => row.is_active !== false);
}
