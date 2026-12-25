import { distanceFromCustomerKm, isFarFromCustomer } from "./customerLocation.js";
import { isAtMadibaStore } from "./madibaStoreLocation.js";
import { hydrateOutstandingInvoices, OUTSTANDING_DATASET_KEY } from "./outstanding.js";
import { formatWorkingHours, getKsaDateString, isKsaOrderDay, ksaDayBounds } from "./workdayActivity.js";
import { buildDailyVisitReport } from "./dailyVisitReportServer.js";
import { buildDailyWorkingHoursRow } from "./dailyWorkingHoursReport.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { buildCollectorIncentiveEmailSection } from "./salesmanIncentiveEmail.js";
import {
  buildSalesmanIncentiveReportFromDb,
  listIncentiveCollectorProfiles,
} from "./salesmanIncentiveServer.js";
import {
  COLLECTOR_VISIT_PLAN_ACTUAL_EMAIL_CLAIM_PREFIX,
  COLLECTOR_VISIT_PLAN_CYCLE_KEY,
  COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY,
  COLLECTOR_VISIT_PLAN_QUALIFICATION,
  COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY,
  COLLECTOR_VISIT_ZONE_COUNT,
  applyCollectionToBuckets,
  applyCollectionToInvoices,
  buildCollectorCycle,
  buildCollectorPlanActualEmail,
  buildCollectorVisitPlanEmail,
  collectionAmountSince,
  collectorDayFingerprint,
  collectorPlanActualDateList,
  collectorScreenVisitDate,
  collectorVisitBranch,
  collectorPlanActualCollections,
  compareCollectorPlanVisits,
  formatCollectorFarDistance,
  formatCollectorOutcome,
  formatCollectorVisitClock,
  resolveCollectorPlanActualScreenDate,
  cycleNeedsRebuild,
  nextCollectorVisitDate,
  over60FromBuckets,
  over90FromBuckets,
  planCollectorDays,
  qualifiesForCollectorOver60Fill,
  rememberCollectorPlanSentDay,
  resolveCollectorNightRun,
  resolveCollectorPlanActualRun,
  resolveCollectorVisitPlanRecipients,
  summarizeCollectorInvoices,
  summarizeCollectorPlanCoverage,
} from "./collectorVisitPlan.js";

const RECEIPT_REGISTER_KEY = "receipt_register_dataset_v1";

function parseSetting(value) {
  let current = value;
  for (let attempt = 0; attempt < 2 && typeof current === "string"; attempt += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      break;
    }
  }
  return current && typeof current === "object" ? current : {};
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

async function readSetting(admin, key) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", key)
    .maybeSingle();
  if (error) throw error;
  return parseSetting(data?.setting_value);
}

async function writeSetting(admin, key, value) {
  const { error } = await admin.from("system_settings").upsert({
    setting_key: key,
    setting_value: JSON.stringify(value),
  }, { onConflict: "setting_key" });
  if (error) throw error;
}

async function selectPages(buildQuery) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

function ksaDateFromTimestamp(value) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return "";
  return getKsaDateString(new Date(parsed));
}

async function loadVisitActivity(admin, beforeDate = "") {
  const visits = new Map();
  const rows = await selectPages(() => admin
    .from("collection_visits")
    .select("customer_code, saved_at, latitude, longitude, amount_received, visit_outcome")
    .order("saved_at", { ascending: true }));
  rows.forEach((row) => {
    const code = normalizeCode(row.customer_code);
    const date = ksaDateFromTimestamp(row.saved_at);
    if (!code || !date) return;
    if (beforeDate && date >= beforeDate) return;
    const current = visits.get(code) || { lastVisit: "", lastCollection: "", lastOutcome: "", amounts: [] };
    const atStore = isAtMadibaStore({ latitude: row.latitude, longitude: row.longitude });
    if (!atStore && date >= current.lastVisit) {
      current.lastVisit = date;
      current.lastOutcome = String(row.visit_outcome || "");
    }
    const amount = Number(row.amount_received) || 0;
    if (amount > 0) {
      if (date >= current.lastCollection) current.lastCollection = date;
      current.amounts.push({ date, amount });
    }
    visits.set(code, current);
  });

  const reports = await selectPages(() => admin
    .from("system_settings")
    .select(beforeDate ? "setting_key, updated_at, setting_value" : "setting_key, updated_at")
    .like("setting_key", "visit_report_latest:%"));
  reports.forEach((row) => {
    const code = normalizeCode(String(row.setting_key || "").replace("visit_report_latest:", ""));
    let date = ksaDateFromTimestamp(row.updated_at);
    if (beforeDate) {
      const parsed = parseSetting(row.setting_value);
      date = ksaDateFromTimestamp(parsed.captured_at || parsed.saved_at || "") || date;
    }
    if (!code || !date) return;
    if (beforeDate && date >= beforeDate) return;
    const current = visits.get(code) || { lastVisit: "", lastCollection: "", lastOutcome: "", amounts: [] };
    if (date >= current.lastVisit) current.lastVisit = date;
    visits.set(code, current);
  });
  return visits;
}

function receiptActivity(dataset, beforeDate = "") {
  const byCode = new Map();
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  rows.forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    const date = String(row?.receipt_date || "").slice(0, 10);
    const amount = Number(row?.amount) || 0;
    const type = String(row?.vch_type || "");
    if (!code || !date || amount <= 0 || /credit/i.test(type) || /^payment\b/i.test(type)) return;
    if (beforeDate && date >= beforeDate) return;
    const current = byCode.get(code) || { lastCollection: "", receipts: [] };
    if (date >= current.lastCollection) current.lastCollection = date;
    current.receipts.push({ date, amount, type });
    byCode.set(code, current);
  });
  return byCode;
}

async function loadCustomers(admin) {
  const rows = await selectPages(() => admin
    .from("customers")
    .select("customer_code, customer_name, city, area, latitude, longitude"));
  const byCode = new Map();
  rows.forEach((row) => {
    const code = normalizeCode(row.customer_code);
    if (!code) return;
    byCode.set(code, row);
  });
  return byCode;
}

async function loadLegalCodes(admin) {
  const rows = await selectPages(() => admin
    .from("legal_transfers")
    .select("customer_code, is_transferred"));
  const codes = new Set();
  rows.forEach((row) => {
    if (row.is_transferred === false) return;
    const code = normalizeCode(row.customer_code);
    if (code) codes.add(code);
  });
  return codes;
}

async function loadCollectorEmail(admin) {
  const { data, error } = await admin
    .from("profiles")
    .select("salesman_code, email, report_email")
    .eq("role", "collector")
    .eq("is_active", true);
  if (error) throw error;
  const rows = data || [];
  const preferred = rows.find((row) => normalizeCode(row.salesman_code) === "SM001") || rows[0];
  return preferred?.report_email || preferred?.email || "";
}

/**
 * Month-to-date collector incentive for the night plan email.
 * A failure here must not stop the visit list going out.
 */
async function loadCollectorIncentiveSection(admin, now) {
  try {
    const month = getKsaDateString(now).slice(0, 7);
    const collectors = await listIncentiveCollectorProfiles(admin);
    const collector = collectors.find((row) => normalizeCode(row.salesman_code) === "SM001") || collectors[0];
    if (!collector?.salesman_code) return null;
    const report = await buildSalesmanIncentiveReportFromDb(admin, {
      month,
      salesmanCodes: [collector.salesman_code],
      includeCollectors: true,
    });
    const summary = (report?.collectors || []).find((row) => (
      normalizeCode(row.salesman_code) === normalizeCode(collector.salesman_code)
    )) || report?.collectors?.[0];
    if (!summary) return null;
    return buildCollectorIncentiveEmailSection(summary, {
      month: report.month || month,
      rates: report.collectorRates,
      tierKeys: report.collectorTierKeys,
    });
  } catch (error) {
    console.error("Unable to load collector incentive for the visit plan email:", error);
    return null;
  }
}

function laterDate(left, right) {
  if (!left) return right || "";
  if (!right) return left;
  return left >= right ? left : right;
}

function bucketTotal(buckets) {
  return Math.round((
    Number(buckets?.["0-30"] || 0)
    + Number(buckets?.["31-60"] || 0)
    + Number(buckets?.["61-90"] || 0)
    + Number(buckets?.["91-120"] || 0)
    + Number(buckets?.[">120"] || 0)
  ) * 100) / 100;
}

export async function loadCollectorCustomers(admin, asOfDate, { activityBeforeDate = "" } = {}) {
  const [outstanding, receiptDataset, masters, legal, activity] = await Promise.all([
    readSetting(admin, OUTSTANDING_DATASET_KEY),
    readSetting(admin, RECEIPT_REGISTER_KEY),
    loadCustomers(admin),
    loadLegalCodes(admin),
    loadVisitActivity(admin, activityBeforeDate),
  ]);
  const uploadDate = outstanding?.uploadedAt ? ksaDateFromTimestamp(outstanding.uploadedAt) : "";
  const invoices = hydrateOutstandingInvoices(outstanding);
  const salesmanByCode = new Map();
  (Array.isArray(outstanding?.rows) ? outstanding.rows : []).forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    if (code && row?.salesman) salesmanByCode.set(code, String(row.salesman));
  });
  const invoicesByCode = new Map();
  invoices.forEach((invoice) => {
    const code = normalizeCode(invoice?.customer_code);
    if (!code) return;
    if (!invoicesByCode.has(code)) invoicesByCode.set(code, []);
    invoicesByCode.get(code).push(invoice);
    if (!salesmanByCode.has(code) && invoice?.salesman) {
      salesmanByCode.set(code, String(invoice.salesman));
    }
  });
  const receipts = receiptActivity(receiptDataset, activityBeforeDate);
  const customers = [];
  const seen = new Set();
  (Array.isArray(outstanding?.rows) ? outstanding.rows : []).forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    if (!code || seen.has(code)) return;
    seen.add(code);
    const master = masters.get(code) || {};
    const visit = activity.get(code) || {};
    const receipt = receipts.get(code) || {};
    const collected = collectionAmountSince({
      receipts: receipt.receipts || [],
      visits: visit.amounts || [],
      uploadDate,
    });
    const buckets = applyCollectionToBuckets(row?.buckets, collected);
    const over60 = over60FromBuckets(buckets);
    const over90 = over90FromBuckets(buckets);
    const open = applyCollectionToInvoices(invoicesByCode.get(code) || [], collected);
    const summary = summarizeCollectorInvoices(open, asOfDate);
    const salesman = salesmanByCode.get(code) || "";
    customers.push({
      code,
      name: master.customer_name || row?.customer_name || code,
      salesman,
      city: master.city || "",
      area: master.area || "",
      lat: master.latitude == null ? null : Number(master.latitude),
      lng: master.longitude == null ? null : Number(master.longitude),
      legal: legal.has(code),
      branch: collectorVisitBranch(salesman, master.city || ""),
      lastVisit: visit.lastVisit || "",
      lastCollection: laterDate(visit.lastCollection, receipt.lastCollection),
      lastOutcome: visit.lastOutcome || "",
      invoices: summary.invoices,
      total: bucketTotal(buckets) || summary.total,
      over60,
      over90,
      bucket3160: buckets["31-60"] || 0,
      bucket6190: buckets["61-90"] || 0,
      bucket91120: buckets["91-120"] || 0,
      bucket120: buckets[">120"] || 0,
    });
  });
  return {
    customers,
    uploadDate,
    asOfDate,
  };
}

export function riyadhCollectorPool(customers) {
  return (customers || []).filter((customer) => (
    customer.branch === "riyadh"
    && customer.over90 > 0
    && !customer.legal
  ));
}

function markFarStops(planned) {
  (planned || []).forEach((day) => {
    const farCodes = new Set(day?.farCodes || []);
    (day.stops || []).forEach((stop) => {
      if (!stop.added) stop.far = farCodes.has(stop.code);
    });
  });
}

function slimCollectorStop(stop) {
  return {
    code: stop.code,
    name: stop.name || "",
    area: stop.area || "",
    city: stop.city || "",
    salesman: stop.salesman || "",
    lat: Number.isFinite(Number(stop.lat)) ? Number(stop.lat) : null,
    lng: Number.isFinite(Number(stop.lng)) ? Number(stop.lng) : null,
    far: Boolean(stop.far),
    added: Boolean(stop.added),
    lastVisit: stop.lastVisit || "",
    lastCollection: stop.lastCollection || "",
    total: Number(stop.total) || 0,
    over90: Number(stop.over90) || 0,
    over60: Number(stop.over60) || 0,
    addedReason: stop.addedReason || "",
    invoices: (stop.invoices || []).map((invoice) => ({
      refNo: invoice.refNo || "",
      invoiceDate: invoice.invoiceDate || "",
      overdueDays: Number(invoice.overdueDays) || 0,
      pending: Number(invoice.pending) || 0,
    })),
  };
}

async function assembleCollectorVisitPlan(admin, date, {
  persistCycle = false,
  now = new Date(),
  activityBeforeDate = "",
} = {}) {
  const loaded = await loadCollectorCustomers(admin, date, { activityBeforeDate });
  const pool = riyadhCollectorPool(loaded.customers);
  const byCode = new Map(
    (loaded.customers || [])
      .filter((customer) => (
        customer.branch === "riyadh"
        && !customer.legal
        && (
          Number(customer.over90) > 0
          || Number(customer.over60) > 0
          || qualifiesForCollectorOver60Fill(customer)
        )
      ))
      .map((customer) => [customer.code, customer]),
  );
  let cycle = await readSetting(admin, COLLECTOR_VISIT_PLAN_CYCLE_KEY);
  let rebuilt = false;
  if (cycleNeedsRebuild(cycle, date)) {
    cycle = {
      ...buildCollectorCycle(pool, date, COLLECTOR_VISIT_ZONE_COUNT),
      qualification: COLLECTOR_VISIT_PLAN_QUALIFICATION,
      builtAt: now.toISOString(),
      outstandingAsOf: loaded.uploadDate,
    };
    rebuilt = true;
    if (persistCycle) await writeSetting(admin, COLLECTOR_VISIT_PLAN_CYCLE_KEY, cycle);
  }
  const planned = planCollectorDays({
    days: cycle.days || [],
    customersByCode: byCode,
    claimFromDate: date,
  });
  markFarStops(planned);
  return { loaded, pool, cycle, planned, rebuilt };
}

export async function loadCollectorVisitPlanView(admin, { now = new Date(), visitDate = "" } = {}) {
  const today = getKsaDateString(now);
  const requested = String(visitDate || "").trim();
  const date = requested || collectorScreenVisitDate(now);
  const { loaded, cycle, planned } = await assembleCollectorVisitPlan(admin, date, { persistCycle: false, now });
  const selected = planned.find((day) => day.date === date) || planned[0];
  const coverage = summarizeCollectorPlanCoverage(loaded.customers, cycle, planned);
  return {
    success: true,
    visitDate: selected?.date || date,
    today,
    outstandingAsOf: loaded.uploadDate,
    area: selected?.area || "",
    zone: selected?.zone ?? null,
    notConsideredAbove60: coverage.notConsideredAbove60,
    notConsideredAbove90: coverage.notConsideredAbove90,
    riyadhAbove60: coverage.above60,
    riyadhAbove90: coverage.above90,
    week: planned.map((day) => ({
      date: day.date,
      area: day.area || "",
      zone: day.zone,
      assigned: day.assigned,
      due: day.due,
      stops: (day.stops || []).map(slimCollectorStop),
    })),
  };
}

function weekSummary(planned) {
  return (planned || []).map((day) => ({
    date: day.date,
    area: day.area,
    zone: day.zone,
    assigned: day.assigned,
    due: day.due,
  }));
}

export async function runCollectorVisitPlanEmail(admin, {
  now = new Date(),
  force = false,
  dryRun = false,
  visitDate = "",
  to = "",
  env = process.env,
} = {}) {
  const night = resolveCollectorNightRun(now);
  const date = String(visitDate || "").trim()
    || (force || dryRun ? nextCollectorVisitDate(now) : night.visitDate);
  if (!force && !dryRun && !night.send) {
    return { success: true, skipped: true, emailed: false, reason: night.reason, visitDate: date };
  }
  if (!date) {
    return { success: true, skipped: true, emailed: false, reason: "friday_off" };
  }

  const { loaded, pool, cycle, planned, rebuilt } = await assembleCollectorVisitPlan(admin, date, {
    persistCycle: !dryRun,
    now,
  });
  const day = planned.find((entry) => entry.date === date) || planned[0];
  const fingerprint = collectorDayFingerprint(day?.stops || []);
  const previous = await readSetting(admin, COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY);
  if (!force && !dryRun && previous?.visitDate === date && previous?.fingerprint === fingerprint) {
    if (day?.date) await saveCollectorPlanSentDay(admin, day, now);
    return {
      success: true,
      skipped: true,
      emailed: false,
      reason: "already_sent",
      visitDate: date,
      stopCount: (day?.stops || []).length,
    };
  }

  const plannedCodes = new Set((cycle.days || []).flatMap((entry) => entry.customerCodes || []));
  const outsideCycle = pool.filter((customer) => !plannedCodes.has(customer.code)).length;
  const incentiveSection = await loadCollectorIncentiveSection(admin, now);
  const message = buildCollectorVisitPlanEmail({
    visitDate: date,
    area: day?.area || "Riyadh",
    zone: day?.zone || "",
    stops: day?.stops || [],
    held: day?.held || [],
    week: weekSummary(planned),
    outstandingAsOf: loaded.uploadDate,
    outsideCycle,
    incentiveSection,
  });
  const profileEmail = await loadCollectorEmail(admin);
  const recipients = to
    ? String(to).split(/[,\s;]+/).map((value) => value.trim()).filter(Boolean)
    : resolveCollectorVisitPlanRecipients(env, profileEmail);

  const summary = {
    success: true,
    visitDate: date,
    zone: day?.zone || null,
    area: day?.area || "",
    rebuilt,
    pool: pool.length,
    assigned: (day?.customerCodes || []).length,
    stopCount: (day?.stops || []).length,
    heldCount: (day?.held || []).length,
    outsideCycle,
    outstandingAsOf: loaded.uploadDate,
    stops: (day?.stops || []).map((stop) => ({
      code: stop.code,
      name: stop.name,
      total: stop.total,
      over60: stop.over60,
      over90: stop.over90,
      invoices: (stop.invoices || []).length,
      lastVisit: stop.lastVisit || "",
    })),
    week: weekSummary(planned),
  };

  if (dryRun) {
    return { ...summary, emailed: false, dryRun: true, to: recipients };
  }
  if (!isEmailConfigured(getMailerConfig(env))) {
    return { ...summary, success: false, emailed: false, reason: "email_not_configured" };
  }
  await sendEmail({
    to: recipients,
    subject: message.subject,
    html: message.html,
    text: message.text,
  }, env);
  if (day?.date) await saveCollectorPlanSentDay(admin, day, now);
  await writeSetting(admin, COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY, {
    visitDate: date,
    fingerprint,
    sentAt: now.toISOString(),
    stopCount: (day?.stops || []).length,
    to: recipients,
  });
  return { ...summary, emailed: true, to: recipients };
}

async function saveCollectorPlanSentDay(admin, day, now) {
  const current = await readSetting(admin, COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY);
  const next = rememberCollectorPlanSentDay(current, {
    date: day.date,
    area: day.area || "",
    zone: day.zone ?? null,
    sentAt: now.toISOString(),
    stops: day.stops || [],
  });
  await writeSetting(admin, COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY, next);
}

function splitRecipientOverride(value) {
  return String(value || "").split(/[,\s;]+/).map((item) => item.trim()).filter(Boolean);
}

async function loadCollectorUserIds(admin) {
  const { data, error } = await admin
    .from("profiles")
    .select("id")
    .eq("role", "collector")
    .eq("is_active", true);
  if (error) throw error;
  return new Set((data || []).map((row) => row.id).filter(Boolean));
}

async function loadCollectorDayVisits(admin, reportDate, masters, knownCollectorIds = null) {
  const { startIso, endIso } = ksaDayBounds(reportDate);
  const collectorIds = knownCollectorIds || await loadCollectorUserIds(admin);
  const rows = await selectPages(() => admin
    .from("collection_visits")
    .select("customer_code, saved_at, latitude, longitude, amount_received, visit_outcome, created_by")
    .gte("saved_at", startIso)
    .lte("saved_at", endIso)
    .order("saved_at", { ascending: true }));
  let farIgnored = 0;
  const visits = [];
  rows.forEach((row) => {
    const code = normalizeCode(row.customer_code);
    if (!code) return;
    if (collectorIds.size && row.created_by && !collectorIds.has(row.created_by)) return;
    const master = masters.get(code) || {};
    const entryLocation = { latitude: row.latitude, longitude: row.longitude };
    const customerLocation = { latitude: master.latitude, longitude: master.longitude };
    const far = isFarFromCustomer(entryLocation, customerLocation);
    if (far) farIgnored += 1;
    visits.push({
      code,
      name: master.customer_name || "",
      area: master.area || "",
      city: master.city || "",
      far,
      atStore: isAtMadibaStore(entryLocation),
      distanceKm: distanceFromCustomerKm(entryLocation, customerLocation),
      savedAt: row.saved_at || "",
      outcome: row.visit_outcome || "",
      amount: Number(row.amount_received) || 0,
    });
  });
  return { visits, farIgnored, collectorCount: collectorIds.size };
}

async function loadPlannedCollectorDay(admin, reportDate, now) {
  const sent = await readSetting(admin, COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY);
  const stored = sent?.days?.[reportDate];
  if (stored && Array.isArray(stored.stops)) {
    return {
      source: "sent",
      area: stored.area || "",
      zone: stored.zone ?? null,
      stops: stored.stops,
    };
  }
  const { planned } = await assembleCollectorVisitPlan(admin, reportDate, {
    persistCycle: false,
    now,
    activityBeforeDate: reportDate,
  });
  const day = (planned || []).find((entry) => entry.date === reportDate);
  return {
    source: "rebuilt",
    area: day?.area || "",
    zone: day?.zone ?? null,
    stops: day?.stops || [],
  };
}

export async function runCollectorVisitPlanActualEmail(admin, {
  now = new Date(),
  force = false,
  dryRun = false,
  reportDate = "",
  to = "",
  env = process.env,
} = {}) {
  const night = resolveCollectorPlanActualRun(now);
  const requested = String(reportDate || "").trim();
  const date = requested || ((force || dryRun) ? getKsaDateString(now) : night.reportDate);
  if (!requested && !force && !dryRun && !night.send) {
    return { success: true, skipped: true, emailed: false, reason: night.reason, reportDate: date };
  }
  if (!date || !isKsaOrderDay(date)) {
    return { success: true, skipped: true, emailed: false, reason: "friday_off", reportDate: date || "" };
  }

  const claimKey = `${COLLECTOR_VISIT_PLAN_ACTUAL_EMAIL_CLAIM_PREFIX}${date}`;
  const testTo = splitRecipientOverride(to);
  if (!force && !dryRun && !testTo.length) {
    const existing = await readSetting(admin, claimKey);
    if (existing?.status === "sent") {
      return {
        success: true,
        skipped: true,
        emailed: false,
        reason: "already_sent",
        reportDate: date,
        visited: Number(existing.visited || 0),
        missed: Number(existing.missed || 0),
        unplanned: Number(existing.unplanned || 0),
      };
    }
  }

  const [plannedDay, masters, profileEmail] = await Promise.all([
    loadPlannedCollectorDay(admin, date, now),
    loadCustomers(admin),
    loadCollectorEmail(admin),
  ]);
  const actual = await loadCollectorDayVisits(admin, date, masters);
  const compared = compareCollectorPlanVisits(plannedDay.stops, actual.visits);
  const message = buildCollectorPlanActualEmail({
    reportDate: date,
    area: plannedDay.area,
    zone: plannedDay.zone,
    source: plannedDay.source,
    visited: compared.visited,
    missed: compared.missed,
    unplanned: compared.unplanned,
    far: compared.far,
  });
  const recipients = testTo.length
    ? testTo
    : resolveCollectorVisitPlanRecipients(env, profileEmail);
  const summary = {
    success: true,
    reportDate: date,
    source: plannedDay.source,
    area: plannedDay.area,
    zone: plannedDay.zone,
    planned: compared.visited.length + compared.missed.length,
    visited: compared.visited.length,
    missed: compared.missed.length,
    unplanned: compared.unplanned.length,
    far: compared.far.length,
    farIgnored: actual.farIgnored,
    collectorCount: actual.collectorCount,
    visitedCodes: compared.visited.map((stop) => stop.code),
    missedCodes: compared.missed.map((stop) => stop.code),
    unplannedCodes: compared.unplanned.map((stop) => stop.code),
    farCodes: compared.far.map((stop) => stop.code),
  };

  if (dryRun) {
    return { ...summary, emailed: false, dryRun: true, to: recipients };
  }
  if (!isEmailConfigured(getMailerConfig(env))) {
    return { ...summary, success: false, emailed: false, reason: "email_not_configured" };
  }
  await sendEmail({
    to: recipients,
    subject: message.subject,
    html: message.html,
    text: message.text,
  }, env);
  if (!testTo.length) {
    await writeSetting(admin, claimKey, {
      status: "sent",
      sentAt: now.toISOString(),
      to: recipients,
      source: plannedDay.source,
      planned: summary.planned,
      visited: summary.visited,
      missed: summary.missed,
      unplanned: summary.unplanned,
      far: summary.far,
      farIgnored: summary.farIgnored,
    });
  }
  return { ...summary, emailed: true, to: recipients };
}

function slimActualVisit(stop) {
  return {
    code: stop.code || "",
    name: stop.name || "",
    area: stop.area || stop.city || "",
    total: Number(stop.total) || 0,
    over90: Number(stop.over90) || 0,
    lastVisit: stop.lastVisit || "",
    savedAt: stop.savedAt || "",
    time: formatCollectorVisitClock(stop.savedAt),
    outcome: formatCollectorOutcome(stop.outcome),
    amount: Number(stop.amount) || 0,
    distance: formatCollectorFarDistance(stop),
    planned: Boolean(stop.planned),
  };
}

function dayStatus(date, today) {
  if (date < today) return "past";
  if (date === today) return "today";
  return "upcoming";
}

function formatCollectorTimeOnField(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0h";
  return formatWorkingHours(minutes);
}

/** Same near-stop Time on field as Daily Visit Report, summed across active collectors. */
async function loadCollectorTimeOnField(admin, date, collectorIds) {
  const ids = [...(collectorIds || [])].filter(Boolean);
  if (!ids.length) return { minutes: 0, label: "0h" };
  const report = await buildDailyVisitReport(admin, { date, userIdFilter: ids });
  const minutes = (report.users || [])
    .filter((user) => collectorIds.has(user.userId))
    .reduce((sum, user) => sum + Number(buildDailyWorkingHoursRow(user).workingHoursMinutes || 0), 0);
  return { minutes, label: formatCollectorTimeOnField(minutes) };
}

/**
 * Day-by-day plan versus collector visits for the plan screen.
 * Does not send mail and does not write the sent-day store or the email claim.
 */
export async function loadCollectorPlanActualView(admin, { now = new Date(), reportDate = "" } = {}) {
  const today = getKsaDateString(now);
  const [sent, cycle, masters, collectorIds] = await Promise.all([
    readSetting(admin, COLLECTOR_VISIT_PLAN_SENT_DAYS_KEY),
    readSetting(admin, COLLECTOR_VISIT_PLAN_CYCLE_KEY),
    loadCustomers(admin),
    loadCollectorUserIds(admin),
  ]);
  const sentDates = Object.keys(sent?.days || {});
  const weekDates = (cycle?.days || []).map((day) => day.date);
  const dates = collectorPlanActualDateList({ sentDates, weekDates });
  const selected = resolveCollectorPlanActualScreenDate(dates, reportDate, today);
  const needsWeek = dates.some((date) => date > today && !Array.isArray(sent?.days?.[date]?.stops));
  const weekPlan = needsWeek
    ? await loadCollectorVisitPlanView(admin, { now, visitDate: collectorScreenVisitDate(now) })
    : null;

  const days = [];
  let detail = null;
  for (const date of dates) {
    const stored = sent?.days?.[date];
    let planned;
    if (stored && Array.isArray(stored.stops)) {
      planned = {
        source: "sent",
        area: stored.area || "",
        zone: stored.zone ?? null,
        stops: stored.stops,
      };
    } else if (date > today) {
      const day = (weekPlan?.week || []).find((entry) => entry.date === date);
      planned = {
        source: "week",
        area: day?.area || "",
        zone: day?.zone ?? null,
        stops: day?.stops || [],
      };
    } else {
      planned = await loadPlannedCollectorDay(admin, date, now);
    }
    const status = dayStatus(date, today);
    const actual = status === "upcoming"
      ? { visits: [] }
      : await loadCollectorDayVisits(admin, date, masters, collectorIds);
    const timeOnField = status === "upcoming"
      ? { minutes: 0, label: "—" }
      : await loadCollectorTimeOnField(admin, date, collectorIds);
    const compared = compareCollectorPlanVisits(planned.stops, actual.visits);
    const pending = status === "past" ? [] : compared.missed;
    const missed = status === "past" ? compared.missed : [];
    const collections = collectorPlanActualCollections(compared);
    days.push({
      date,
      area: planned.area,
      zone: planned.zone,
      source: planned.source,
      status,
      planned: compared.visited.length + compared.missed.length,
      visited: compared.visited.length,
      missed: missed.length,
      pending: pending.length,
      unplanned: compared.unplanned.length,
      far: compared.far.length,
      timeOnFieldMinutes: timeOnField.minutes,
      timeOnField: timeOnField.label,
      collected: collections.collected,
      farCollected: collections.farCollected,
    });
    if (date === selected) {
      detail = {
        date,
        area: planned.area,
        zone: planned.zone,
        source: planned.source,
        status,
        visited: compared.visited.map(slimActualVisit),
        missed: missed.map(slimActualVisit),
        pending: pending.map(slimActualVisit),
        unplanned: compared.unplanned.map(slimActualVisit),
        far: compared.far.map(slimActualVisit),
      };
    }
  }

  return {
    success: true,
    today,
    reportDate: selected,
    days,
    detail,
  };
}
