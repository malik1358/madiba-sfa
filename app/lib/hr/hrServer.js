import { createClient } from "@supabase/supabase-js";
import { isMissingRelationError } from "../schemaGuards.js";
import { isMonthlyAttendanceSubject } from "../monthlyAttendanceReport.js";
import { getKsaDateString, ksaDayBounds, ksaEventDate } from "../workdayActivity.js";
import {
  buildMonthlyAttendanceReportForUser,
  loadAverageWorkingHoursForUsers,
} from "../monthlyAttendanceReportServer.js";
import { checkHrAccess } from "./hrAccess.js";
import { rowToEmployee } from "./hrEmployees.js";
import { approvedLeaveDatesInRange, rowToLeave } from "./hrLeave.js";
import {
  applyMasterPayAndAbsence,
  buildAttendanceFromLedger,
  computeAbsenceDeduction,
  countHrAbsentDays,
  countHrPresentDays,
  countHrWorkingAndHolidayDays,
  hrPayrollDatesThroughToday,
  hrPayrollMonthForDate,
  hrPayrollPeriodForMonth,
  listHrPayrollPeriodDates,
  mergeMonthlyRecord,
  rowToMonthlyRecord,
} from "./hrMonthlyFeed.js";

export class HrHttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const HR_MIGRATION_MESSAGE =
  "HR tables are not migrated yet. Apply supabase/migrations/20261120120000_hr_management.sql (and 20261123140000_hr_employee_iqama_holidays.sql for iqama expiry / half days).";

export function createHrAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HrHttpError(500, "Server configuration is incomplete");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Verify the caller's bearer token, load the profile, and enforce the HR gate. */
export async function authenticateHr(request, need = "read") {
  const header = request.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) throw new HrHttpError(401, "No authorization header provided");

  const admin = createHrAdminClient();
  const { data: { user }, error: userError } = await admin.auth.getUser(header.slice(7));
  if (userError || !user) throw new HrHttpError(401, "Unable to verify user session");

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,email")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) throw new HrHttpError(403, "No profile found for this user");

  const gate = checkHrAccess(profile.role, need);
  if (!gate.ok) throw new HrHttpError(gate.status, gate.error);
  return { admin, user, profile };
}

export function hrErrorResponse(error) {
  if (error instanceof HrHttpError) {
    return Response.json({ success: false, error: error.message }, { status: error.status });
  }
  if (isMissingRelationError(error)) {
    return Response.json({ success: false, error: HR_MIGRATION_MESSAGE, migrationRequired: true }, { status: 503 });
  }
  return Response.json(
    { success: false, error: error?.message || "HR request failed" },
    { status: 400 },
  );
}

export async function readJsonBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    throw new HrHttpError(400, "Invalid JSON body");
  }
}

export async function loadHrEmployees(admin, { includeInactive = true } = {}) {
  let query = admin.from("hr_employees").select("*").order("employee_code", { ascending: true });
  if (!includeInactive) query = query.eq("status", "ACTIVE");
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map(rowToEmployee);
}

export async function loadHrMonthlyRecords(admin, { month = "", fromMonth = "", toMonth = "" } = {}) {
  let query = admin.from("hr_monthly_records").select("*").order("month", { ascending: true });
  if (month) query = query.eq("month", month);
  if (fromMonth) query = query.gte("month", fromMonth);
  if (toMonth) query = query.lte("month", toMonth);
  const { data, error } = await query.limit(20000);
  if (error) throw error;
  return (data || []).map(rowToMonthlyRecord);
}

export async function loadHrLeaveEntries(admin, { employeeId = "", fromDate = "", toDate = "" } = {}) {
  let query = admin.from("hr_leave_entries").select("*").order("start_date", { ascending: false });
  if (employeeId) query = query.eq("employee_id", employeeId);
  // Overlap with [fromDate, toDate].
  if (fromDate) query = query.gte("end_date", fromDate);
  if (toDate) query = query.lte("start_date", toDate);
  const { data, error } = await query.limit(5000);
  if (error) throw error;
  return (data || []).map(rowToLeave);
}

/** Linked profiles that could be attached to a staff row (management picks from this). */
export async function loadLinkableProfiles(admin) {
  const { data, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,email,is_active")
    .order("salesman_name", { ascending: true })
    .limit(2000);
  if (error) throw error;
  return (data || []).map((profile) => ({
    id: profile.id,
    role: profile.role || "",
    salesmanCode: profile.salesman_code || "",
    name: profile.salesman_name || profile.email || profile.id,
    email: profile.email || "",
    isActive: profile.is_active !== false,
  }));
}

/**
 * Attendance + master pay for a linked employee over the 26th–25th payroll period.
 * Returns { ok: true, attendance } (includes basic/transport/absenceDeduction) or
 * { ok: false, reason } so one employee never blocks a bulk prefill.
 */
export async function buildHrAttendancePrefill(admin, employee, month, leaveEntries = []) {
  if (!employee?.profileId) return { ok: false, reason: "No linked profile." };
  try {
    const period = hrPayrollPeriodForMonth(month);
    const monthKeys = [...new Set([period.fromDate.slice(0, 7), period.toDate.slice(0, 7)])];
    const reportRows = [];
    for (const calendarMonth of monthKeys) {
      const report = await buildMonthlyAttendanceReportForUser(admin, {
        userId: employee.profileId,
        month: calendarMonth,
        today: period.toDate,
      });
      for (const row of report.rows || []) {
        const date = String(row?.date || "");
        if (date >= period.fromDate && date <= period.toDate) reportRows.push(row);
      }
    }
    const attendance = buildAttendanceFromLedger({
      fromDate: period.fromDate,
      toDate: period.toDate,
      reportRows,
      leaveDates: approvedLeaveDatesInRange(leaveEntries, period.fromDate, period.toDate),
    });
    return {
      ok: true,
      attendance: applyMasterPayAndAbsence(employee, attendance),
      period,
    };
  } catch (error) {
    return { ok: false, reason: error?.message || "Attendance is not available." };
  }
}

async function fetchHrActivityLogs(admin, userIds, startIso, endIso) {
  const rows = [];
  for (let index = 0; index < userIds.length; index += 20) {
    const chunk = userIds.slice(index, index + 20);
    let from = 0;
    while (from <= 20000) {
      const { data, error } = await admin
        .from("daily_activity_logs")
        .select("user_id,entry_type,note,created_at")
        .in("user_id", chunk)
        .neq("entry_type", "GPS_PING")
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
      from += 1000;
    }
  }
  return rows;
}

async function fetchHrCollectionDays(admin, userIds, startIso, endIso) {
  const rows = [];
  for (let index = 0; index < userIds.length; index += 20) {
    const chunk = userIds.slice(index, index + 20);
    let from = 0;
    while (from <= 20000) {
      const { data, error } = await admin
        .from("collection_visits")
        .select("created_by,saved_at")
        .in("created_by", chunk)
        .gte("saved_at", startIso)
        .lte("saved_at", endIso)
        .range(from, from + 999);
      if (error) {
        if (isMissingRelationError(error)) return rows;
        throw error;
      }
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
      from += 1000;
    }
  }
  return rows;
}

function addDateToUser(map, userId, date) {
  if (!userId || !date) return;
  if (!map.has(userId)) map.set(userId, new Set());
  map.get(userId).add(date);
}

/**
 * Present days so far in the payroll cycle: one per non-Friday Login punch, through today.
 * Absent days are completed non-Friday days with no Login and no other action, minus approved leave.
 * Staff with no linked login are omitted. A linked login with no punches is 0 present.
 */
export async function loadHrPresentDays(admin, employees = [], month, today = getKsaDateString(), {
  includeTodayInAbsences = false,
} = {}) {
  const dates = hrPayrollDatesThroughToday(month, today);
  if (!dates.length) return [];
  const linked = (employees || []).filter((employee) => String(employee?.profileId || "").trim());
  if (!linked.length) return [];
  const profileIds = [...new Set(linked.map((employee) => String(employee.profileId)))];
  const dateSet = new Set(dates);
  const period = hrPayrollPeriodForMonth(month);
  const cycleDates = listHrPayrollPeriodDates(period.fromDate, period.toDate);
  const { workingDays, holidayDays } = countHrWorkingAndHolidayDays(cycleDates);
  const { startIso } = ksaDayBounds(dates[0]);
  const { endIso } = ksaDayBounds(dates[dates.length - 1]);
  const widenedStart = new Date(startIso);
  widenedStart.setUTCDate(widenedStart.getUTCDate() - 1);
  const widenedEnd = new Date(endIso);
  widenedEnd.setUTCDate(widenedEnd.getUTCDate() + 1);

  let logs = [];
  let collections = [];
  try {
    [logs, collections] = await Promise.all([
      fetchHrActivityLogs(
        admin,
        profileIds,
        widenedStart.toISOString(),
        widenedEnd.toISOString(),
      ),
      fetchHrCollectionDays(
        admin,
        profileIds,
        startIso,
        endIso,
      ),
    ]);
  } catch (error) {
    if (isMissingRelationError(error)) return [];
    throw error;
  }

  let leaveEntries = [];
  try {
    leaveEntries = await loadHrLeaveEntries(admin, {
      fromDate: period.fromDate,
      toDate: period.toDate,
    });
  } catch (error) {
    if (!isMissingRelationError(error)) throw error;
  }
  const leaveByEmployee = new Map();
  for (const entry of leaveEntries) {
    const employeeId = String(entry?.employeeId || "");
    if (!employeeId) continue;
    if (!leaveByEmployee.has(employeeId)) leaveByEmployee.set(employeeId, []);
    leaveByEmployee.get(employeeId).push(entry);
  }

  const loginDatesByUser = new Map();
  const workedDatesByUser = new Map();
  for (const row of logs) {
    const date = ksaEventDate(row);
    const userId = String(row?.user_id || "");
    if (!userId || !dateSet.has(date)) continue;
    addDateToUser(workedDatesByUser, userId, date);
    if (String(row?.entry_type || "").trim().toUpperCase() === "MORNING_ATTENDANCE") {
      addDateToUser(loginDatesByUser, userId, date);
    }
  }
  for (const row of collections) {
    const userId = String(row?.created_by || "");
    const savedAt = Date.parse(String(row?.saved_at || ""));
    const date = Number.isFinite(savedAt) ? getKsaDateString(new Date(savedAt)) : "";
    if (!userId || !dateSet.has(date)) continue;
    addDateToUser(workedDatesByUser, userId, date);
  }

  return linked.map((employee) => {
    const profileId = String(employee.profileId);
    const leaveDates = approvedLeaveDatesInRange(
      leaveByEmployee.get(employee.id) || [],
      period.fromDate,
      period.toDate,
    );
    return {
      employeeId: employee.id,
      presentDays: countHrPresentDays([...(loginDatesByUser.get(profileId) || [])], dates),
      absentDays: countHrAbsentDays({
        workedDates: [...(workedDatesByUser.get(profileId) || [])],
        leaveDates,
        periodDates: dates,
        today,
        includeToday: includeTodayInAbsences,
      }),
      workingDays,
      holidayDays,
      leaveDays: [...leaveDates].filter((date) => dates.includes(date)).length,
    };
  });
}

/**
 * Write today's present-day and absent-day counts onto existing DRAFT rows.
 * FINAL rows and missing rows stay put. Absence deduction is recalculated from the new absent count.
 */
export async function syncHrDraftPresentDays(admin, { today = getKsaDateString() } = {}) {
  const month = hrPayrollMonthForDate(today);
  const employees = await loadHrEmployees(admin);
  const [counts, records] = await Promise.all([
    loadHrPresentDays(admin, employees, month, today, { includeTodayInAbsences: true }),
    loadHrMonthlyRecords(admin, { month }),
  ]);
  const byEmployee = new Map(records.map((record) => [record.employeeId, record]));
  let updated = 0;
  for (const row of counts) {
    const existing = byEmployee.get(row.employeeId);
    if (!existing || existing.status === "FINAL") continue;
    const workingDays = Number(row.workingDays || existing.workingDays || 0);
    const absenceDeduction = computeAbsenceDeduction({
      basicSalary: existing.basicSalary,
      workingDays,
      absentDays: row.absentDays,
      halfDays: existing.halfDays,
    });
    const unchanged = Number(existing.presentDays) === Number(row.presentDays)
      && Number(existing.absentDays) === Number(row.absentDays)
      && Number(existing.workingDays) === workingDays
      && Number(existing.holidayDays) === Number(row.holidayDays || 0)
      && Number(existing.leaveDays) === Number(row.leaveDays || 0)
      && Number(existing.absenceDeduction) === Number(absenceDeduction);
    if (unchanged) continue;
    const merged = mergeMonthlyRecord(existing, {
      presentDays: row.presentDays,
      absentDays: row.absentDays,
      workingDays,
      holidayDays: row.holidayDays,
      leaveDays: row.leaveDays,
      absenceDeduction,
    });
    const { error } = await admin
      .from("hr_monthly_records")
      .update({
        present_days: merged.presentDays,
        absent_days: merged.absentDays,
        working_days: merged.workingDays,
        holiday_days: merged.holidayDays,
        leave_days: merged.leaveDays,
        absence_deduction: merged.absenceDeduction,
        gross_earnings: merged.grossEarnings,
        total_deductions: merged.totalDeductions,
        net_pay: merged.netPay,
      })
      .eq("id", existing.id)
      .eq("status", "DRAFT");
    if (error) throw error;
    updated += 1;
  }
  return { month, today, counted: counts.length, updated };
}

async function loadProfilesForAverageHours(admin, profileIds) {
  const rows = [];
  for (let index = 0; index < profileIds.length; index += 100) {
    const chunk = profileIds.slice(index, index + 100);
    const { data, error } = await admin
      .from("profiles")
      .select("id,role,salesman_code")
      .in("id", chunk);
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

/**
 * Live average field working hours for linked salesman and collector logins.
 * Not stored. Office staff and promoters stay off this figure.
 */
export async function loadHrAverageWorkingHours(admin, employees = [], month, today) {
  const dates = hrPayrollDatesThroughToday(month, today);
  if (!dates.length) return [];
  const profileIds = [...new Set(
    (employees || []).map((employee) => String(employee?.profileId || "").trim()).filter(Boolean),
  )];
  if (!profileIds.length) return [];

  const profiles = await loadProfilesForAverageHours(admin, profileIds);
  const subjectIds = profiles
    .filter((profile) => isMonthlyAttendanceSubject(profile))
    .map((profile) => profile.id);
  if (!subjectIds.length) return [];

  const summaries = await loadAverageWorkingHoursForUsers(admin, {
    userIds: subjectIds,
    dates,
    today,
  });
  const byUser = new Map(summaries.map((row) => [row.userId, row]));
  const results = [];
  for (const employee of employees || []) {
    const summary = byUser.get(String(employee?.profileId || ""));
    if (!summary || (!summary.dayCount && !summary.fullDays && !summary.halfDays)) continue;
    results.push({
      employeeId: employee.id,
      minutes: summary.minutes,
      dayCount: summary.dayCount,
      fullDays: Number(summary.fullDays || 0),
      halfDays: Number(summary.halfDays || 0),
    });
  }
  return results;
}
