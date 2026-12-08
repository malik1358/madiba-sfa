import { activeScheduledVisitDate } from "./nextVisitDate.js";

export const MY_DAY_VISIT_LOOKBACK_DAYS = 120;
export const MY_DAY_VISIT_REPORT_LIMIT = 400;
export const MY_DAY_VISIT_SCHEDULE_BATCH_SIZE = 80;
export const MY_DAY_ATTENDANCE_ENTRY_TYPES = [
  "MORNING_ATTENDANCE",
  "LUNCH_BREAK_OUT",
  "LUNCH_BREAK_IN",
  "END_OF_DAY",
  "NOTE",
];

function normalizeCustomerCode(value) {
  return String(value || "").trim().toUpperCase();
}

export function visitReportLatestSettingKey(customerCode) {
  return `visit_report_latest:${normalizeCustomerCode(customerCode)}`;
}

export function visitReportsSinceIso(now = new Date(), days = MY_DAY_VISIT_LOOKBACK_DAYS) {
  const lookbackDays = Number(days) > 0 ? Number(days) : MY_DAY_VISIT_LOOKBACK_DAYS;
  return new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();
}

function parseSettingObject(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

/**
 * Build an active visit-schedule record from a visit_report_latest setting payload.
 * Salesmen cannot read system_settings from the browser (management RLS), so My Day
 * must receive these fields from a service-role API.
 */
export function parseVisitReportLatestSchedule(settingValue, customerCode = "") {
  const parsed = parseSettingObject(settingValue);
  if (!parsed || typeof parsed !== "object") return null;

  const code = normalizeCustomerCode(parsed.customer_code || customerCode);
  if (!code) return null;

  const visitAt = String(parsed.captured_at || parsed.saved_at || "").trim() || null;
  const nextVisitAt = activeScheduledVisitDate(parsed.next_visit_at, visitAt) || null;
  const scheduledByUserId = String(
    parsed.saved_by_user_id || parsed.created_by || "",
  ).trim() || null;

  return {
    customer_code: code,
    latest_visit_report_at: visitAt,
    next_visit_at: nextVisitAt,
    scheduled_by_user_id: scheduledByUserId,
    scheduled_at: nextVisitAt ? (visitAt || null) : null,
  };
}

export function seedScheduleMapsFromLatestReports(
  latestVisitByCustomer,
  nextVisitByCustomer,
  scheduleMetaByCustomer,
  schedules = [],
  getSortTimestamp = (value) => {
    const parsed = Date.parse(String(value || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  },
) {
  (schedules || []).forEach((schedule) => {
    const customerCode = normalizeCustomerCode(schedule?.customer_code);
    if (!customerCode) return;

    const visitAt = schedule?.latest_visit_report_at || schedule?.scheduled_at || null;
    const rawNextVisit = schedule?.next_visit_at || null;
    if (!visitAt && !rawNextVisit) return;

    const current = latestVisitByCustomer.get(customerCode);
    if (current && getSortTimestamp(visitAt) <= getSortTimestamp(current)) return;

    if (visitAt) latestVisitByCustomer.set(customerCode, visitAt);
    const nextVisitAt = activeScheduledVisitDate(rawNextVisit, visitAt) || null;
    nextVisitByCustomer.set(customerCode, nextVisitAt);
    if (scheduleMetaByCustomer) {
      scheduleMetaByCustomer.set(customerCode, {
        scheduled_by_user_id: schedule?.scheduled_by_user_id || null,
        scheduled_at: nextVisitAt ? (schedule?.scheduled_at || visitAt || null) : null,
        next_visit_at: nextVisitAt,
      });
    }
  });
}

export function applyLatestVisitFromLogRow(
  latestVisitByCustomer,
  nextVisitByCustomer,
  row,
  getSortTimestamp,
  scheduleMetaByCustomer = null,
) {
  if (!row?.note) return;

  try {
    const parsed = JSON.parse(row.note);
    const customerCode = normalizeCustomerCode(parsed?.customer_code);
    if (!customerCode) return;

    const visitAt = parsed?.captured_at || row.created_at;
    const current = latestVisitByCustomer.get(customerCode);
    if (!current || getSortTimestamp(visitAt) > getSortTimestamp(current)) {
      latestVisitByCustomer.set(customerCode, visitAt);
      const nextVisitAt = activeScheduledVisitDate(parsed?.next_visit_at, visitAt) || null;
      nextVisitByCustomer.set(customerCode, nextVisitAt);
      if (scheduleMetaByCustomer) {
        const scheduledByUserId = String(
          row.user_id || parsed?.saved_by_user_id || parsed?.created_by || "",
        ).trim();
        scheduleMetaByCustomer.set(customerCode, {
          scheduled_by_user_id: scheduledByUserId || null,
          scheduled_at: visitAt || row.created_at || null,
          next_visit_at: nextVisitAt,
        });
      }
    }
  } catch {
    // Ignore malformed notes.
  }
}

/** Merge service-role schedule rows onto My Day visit-status rows (in place copy). */
export function applySchedulesToVisitStatusRows(rows = [], schedules = []) {
  const scheduleByCode = new Map(
    (schedules || [])
      .map((schedule) => [normalizeCustomerCode(schedule?.customer_code), schedule])
      .filter(([code]) => Boolean(code)),
  );
  if (!scheduleByCode.size) return rows || [];

  return (rows || []).map((row) => {
    const code = normalizeCustomerCode(row?.customer_code);
    const schedule = scheduleByCode.get(code);
    if (!schedule) return row;
    return {
      ...row,
      next_visit_at: schedule.next_visit_at || null,
      scheduled_by_user_id: schedule.scheduled_by_user_id || row.scheduled_by_user_id || null,
      scheduled_at: schedule.scheduled_at || row.scheduled_at || null,
      latest_visit_report_at: schedule.latest_visit_report_at || row.latest_visit_report_at || null,
    };
  });
}

export async function loadVisitSchedulesFromLatestReports(admin, customers = []) {
  const codes = [...new Set(
    (customers || [])
      .map((row) => normalizeCustomerCode(row?.customer_code || row))
      .filter(Boolean),
  )];
  if (!codes.length || !admin) return [];

  const schedules = [];
  for (let start = 0; start < codes.length; start += MY_DAY_VISIT_SCHEDULE_BATCH_SIZE) {
    const batch = codes.slice(start, start + MY_DAY_VISIT_SCHEDULE_BATCH_SIZE);
    const keys = batch.map((code) => visitReportLatestSettingKey(code));
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", keys);
    if (error) throw error;

    (data || []).forEach((row) => {
      const key = String(row?.setting_key || "");
      const code = normalizeCustomerCode(key.replace(/^visit_report_latest:/i, ""));
      const schedule = parseVisitReportLatestSchedule(row?.setting_value, code);
      if (schedule) schedules.push(schedule);
    });
  }

  return schedules;
}
