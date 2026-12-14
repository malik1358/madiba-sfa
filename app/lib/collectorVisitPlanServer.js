import { isAtMadibaStore } from "./madibaStoreLocation.js";
import { hydrateOutstandingInvoices, OUTSTANDING_DATASET_KEY } from "./outstanding.js";
import { getKsaDateString } from "./workdayActivity.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import {
  COLLECTOR_VISIT_PLAN_CYCLE_KEY,
  COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY,
  COLLECTOR_VISIT_PLAN_QUALIFICATION,
  COLLECTOR_VISIT_ZONE_COUNT,
  applyCollectionToBuckets,
  applyCollectionToInvoices,
  buildCollectorCycle,
  buildCollectorVisitPlanEmail,
  collectionAmountSince,
  collectorDayFingerprint,
  collectorScreenVisitDate,
  collectorVisitBranch,
  cycleNeedsRebuild,
  nextCollectorVisitDate,
  over60FromBuckets,
  over90FromBuckets,
  planCollectorDays,
  resolveCollectorNightRun,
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

async function loadVisitActivity(admin) {
  const visits = new Map();
  const rows = await selectPages(() => admin
    .from("collection_visits")
    .select("customer_code, saved_at, latitude, longitude, amount_received, visit_outcome")
    .order("saved_at", { ascending: true }));
  rows.forEach((row) => {
    const code = normalizeCode(row.customer_code);
    const date = ksaDateFromTimestamp(row.saved_at);
    if (!code || !date) return;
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
    .select("setting_key, updated_at")
    .like("setting_key", "visit_report_latest:%"));
  reports.forEach((row) => {
    const code = normalizeCode(String(row.setting_key || "").replace("visit_report_latest:", ""));
    const date = ksaDateFromTimestamp(row.updated_at);
    if (!code || !date) return;
    const current = visits.get(code) || { lastVisit: "", lastCollection: "", lastOutcome: "", amounts: [] };
    if (date >= current.lastVisit) current.lastVisit = date;
    visits.set(code, current);
  });
  return visits;
}

function receiptActivity(dataset) {
  const byCode = new Map();
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  rows.forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    const date = String(row?.receipt_date || "").slice(0, 10);
    const amount = Number(row?.amount) || 0;
    const type = String(row?.vch_type || "");
    if (!code || !date || amount <= 0 || /credit/i.test(type) || /^payment\b/i.test(type)) return;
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

export async function loadCollectorCustomers(admin, asOfDate) {
  const [outstanding, receiptDataset, masters, legal, activity] = await Promise.all([
    readSetting(admin, OUTSTANDING_DATASET_KEY),
    readSetting(admin, RECEIPT_REGISTER_KEY),
    loadCustomers(admin),
    loadLegalCodes(admin),
    loadVisitActivity(admin),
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
  const receipts = receiptActivity(receiptDataset);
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

async function assembleCollectorVisitPlan(admin, date, { persistCycle = false, now = new Date() } = {}) {
  const loaded = await loadCollectorCustomers(admin, date);
  const pool = riyadhCollectorPool(loaded.customers);
  const byCode = new Map(
    (loaded.customers || [])
      .filter((customer) => (
        customer.branch === "riyadh"
        && !customer.legal
        && (Number(customer.over90) > 0 || Number(customer.over60) > 0)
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
  const message = buildCollectorVisitPlanEmail({
    visitDate: date,
    area: day?.area || "Riyadh",
    zone: day?.zone || "",
    stops: day?.stops || [],
    held: day?.held || [],
    week: weekSummary(planned),
    outstandingAsOf: loaded.uploadDate,
    outsideCycle,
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
  await writeSetting(admin, COLLECTOR_VISIT_PLAN_EMAIL_LAST_SENT_KEY, {
    visitDate: date,
    fingerprint,
    sentAt: now.toISOString(),
    stopCount: (day?.stops || []).length,
    to: recipients,
  });
  return { ...summary, emailed: true, to: recipients };
}
