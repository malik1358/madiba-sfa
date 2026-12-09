import { loadExpectedCollectionReport } from "./expectedCollectionReportServer.js";
import { splitExpectedCollectionCurrentMonthLates } from "./expectedCollectionReport.js";
import {
  LATE_EXPECTED_COLLECTION_EMAIL_CLAIM_PREFIX,
  LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS,
  buildLateExpectedCollectionCustomerRows,
  buildLateExpectedCollectionEmail,
  resolveLateExpectedCollectionEmailRecipients,
} from "./lateExpectedCollectionEmail.js";
import { sendEmail } from "./mailer.js";
import { normalizeCode } from "./outstanding.js";
import { getKsaDateString } from "./workdayActivity.js";

function toKsaDateFromTimestamp(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
  return getKsaDateString(parsed);
}

function recordLatestVisit(map, customerCode, dateIso) {
  const code = normalizeCode(customerCode);
  const date = String(dateIso || "").slice(0, 10);
  if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const prev = map.get(code) || "";
  if (!prev || date > prev) map.set(code, date);
}

async function loadLastVisitDatesByCustomer(admin, customerCodes = []) {
  const lastVisitByCode = new Map();
  const expanded = new Set();
  (customerCodes || []).forEach((raw) => {
    const code = normalizeCode(raw);
    if (!code) return;
    expanded.add(code);
    const bare = code.replace(/C$/, "");
    if (bare) {
      expanded.add(bare);
      expanded.add(`${bare}C`);
    }
  });
  const codeList = [...expanded];
  if (!codeList.length) return lastVisitByCode;

  const [cvRes, vrRes] = await Promise.all([
    admin
      .from("collection_visits")
      .select("customer_code,saved_at")
      .in("customer_code", codeList),
    admin
      .from("system_settings")
      .select("setting_key,updated_at")
      .in("setting_key", codeList.map((code) => `visit_report_latest:${code}`)),
  ]);

  if (!cvRes.error && Array.isArray(cvRes.data)) {
    cvRes.data.forEach((row) => {
      recordLatestVisit(lastVisitByCode, row?.customer_code, toKsaDateFromTimestamp(row?.saved_at));
    });
  }

  if (!vrRes.error && Array.isArray(vrRes.data)) {
    vrRes.data.forEach((row) => {
      const code = String(row?.setting_key || "").replace(/^visit_report_latest:/i, "");
      recordLatestVisit(lastVisitByCode, code, toKsaDateFromTimestamp(row?.updated_at));
    });
  }

  return lastVisitByCode;
}

async function readClaim(admin, claimKey) {
  const { data } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", claimKey)
    .maybeSingle();
  if (!data?.setting_value) return null;
  try {
    return JSON.parse(data.setting_value);
  } catch {
    return { raw: data.setting_value };
  }
}

async function writeClaim(admin, claimKey, payload) {
  await admin
    .from("system_settings")
    .upsert(
      {
        setting_key: claimKey,
        setting_value: JSON.stringify(payload),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "setting_key" },
    );
}

export async function runLateExpectedCollectionEmailCycle(admin, {
  date = "",
  force = false,
  trigger = "cron",
  env = process.env,
} = {}) {
  const reportDate = String(date || getKsaDateString()).slice(0, 10);
  const { to, isTest } = resolveLateExpectedCollectionEmailRecipients(env);
  const claimKey = `${LATE_EXPECTED_COLLECTION_EMAIL_CLAIM_PREFIX}${reportDate}`;

  if (!force && !isTest) {
    const existing = await readClaim(admin, claimKey);
    if (existing?.status === "sent") {
      return {
        date: reportDate,
        skipped: true,
        reason: "already_sent",
        sentCount: 0,
        customerCount: Number(existing.customerCount || 0),
      };
    }
  }

  const report = await loadExpectedCollectionReport(admin, {
    month: reportDate.slice(0, 7),
    todayIso: reportDate,
  });

  const currentMonthKey = reportDate.slice(0, 7);
  const currentMonthRows = (report.rows || []).filter(
    (row) => String(row.expectedMonthKey) === currentMonthKey,
  );
  const { lateRows } = splitExpectedCollectionCurrentMonthLates(currentMonthRows, {
    asOf: report.asOf || reportDate,
    currentMonthKey,
    currentMonthEnd: report.monthEnd,
  });

  const lastVisitByCode = await loadLastVisitDatesByCustomer(
    admin,
    lateRows.map((row) => row.customerCode),
  );

  const summary = buildLateExpectedCollectionCustomerRows(lateRows, {
    asOf: report.asOf || reportDate,
    paidWithinDays: LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS,
    lastVisitByCode,
  });

  const message = buildLateExpectedCollectionEmail({
    reportDate: report.asOf || reportDate,
    customers: summary.customers,
    excludedRecentPayersCount: summary.excludedRecentPayersCount,
    excludedRecentPayersSar: summary.excludedRecentPayersSar,
    totalInvoices: summary.totalInvoices,
    totalLateSar: summary.totalLateSar,
    paidWithinDays: LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS,
    isTest,
  });

  await sendEmail({
    to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });

  if (!isTest) {
    await writeClaim(admin, claimKey, {
      status: "sent",
      sentAt: new Date().toISOString(),
      trigger,
      to,
      customerCount: summary.customers.length,
      totalInvoices: summary.totalInvoices,
      totalLateSar: summary.totalLateSar,
    });
  }

  return {
    date: report.asOf || reportDate,
    skipped: false,
    sentCount: 1,
    to,
    isTest,
    customerCount: summary.customers.length,
    totalInvoices: summary.totalInvoices,
    totalLateSar: summary.totalLateSar,
    excludedRecentPayersCount: summary.excludedRecentPayersCount,
  };
}
