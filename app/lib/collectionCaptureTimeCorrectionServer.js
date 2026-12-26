import { getKsaDateString } from "./workdayActivity.js";
import { planCollectionCaptureTimeCorrections } from "./collectionCaptureTimeCorrection.js";
import {
  applyMasterPayAndAbsence,
  computeMonthlyTotals,
  monthlyRecordToRow,
  rowToMonthlyRecord,
} from "./hr/hrMonthlyFeed.js";
import { buildHrAttendancePrefill, loadHrEmployees } from "./hr/hrServer.js";
import { loadHrLeaveEntries, loadHrMonthlyRecords } from "./hr/hrServer.js";

const PAGE = 1000;

async function loadCollectionVisits(admin) {
  const rows = [];
  for (let from = 0; from <= 200000; from += PAGE) {
    const { data, error } = await admin
      .from("collection_visits")
      .select("id,created_by,customer_code,saved_at,summary_text,visit_number_for_day")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function loadProfileNames(admin, userIds) {
  const names = new Map();
  const ids = [...new Set((userIds || []).filter(Boolean))];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    const { data, error } = await admin
      .from("profiles")
      .select("id,salesman_code,salesman_name")
      .in("id", chunk);
    if (error) throw error;
    (data || []).forEach((profile) => {
      names.set(profile.id, {
        code: profile.salesman_code || "",
        name: profile.salesman_name || profile.salesman_code || profile.id,
      });
    });
  }
  return names;
}

async function renumberVisitDays(admin, userDates) {
  let updated = 0;
  for (const key of userDates) {
    const [userId, date] = key.split("|");
    const start = new Date(`${date}T00:00:00+03:00`).toISOString();
    const end = new Date(`${date}T23:59:59.999+03:00`).toISOString();
    const { data, error } = await admin
      .from("collection_visits")
      .select("id,saved_at,visit_number_for_day")
      .eq("created_by", userId)
      .gte("saved_at", start)
      .lte("saved_at", end)
      .order("saved_at", { ascending: true });
    if (error) throw error;
    const ordered = data || [];
    for (let index = 0; index < ordered.length; index += 1) {
      const nextNumber = index + 1;
      if (Number(ordered[index].visit_number_for_day) === nextNumber) continue;
      const { error: updateError } = await admin
        .from("collection_visits")
        .update({ visit_number_for_day: nextNumber })
        .eq("id", ordered[index].id);
      if (updateError) throw updateError;
      updated += 1;
    }
  }
  return updated;
}

async function refreshDraftHalfDays(admin, month) {
  const [employees, records, leaveEntries] = await Promise.all([
    loadHrEmployees(admin),
    loadHrMonthlyRecords(admin, { month }),
    loadHrLeaveEntries(admin, {}),
  ]);
  const byEmployee = new Map(records.map((record) => [record.employeeId, record]));
  const changed = [];
  const finalSkipped = [];
  for (const employee of employees) {
    const existing = byEmployee.get(employee.id);
    if (!existing) continue;
    if (existing.status === "FINAL") {
      finalSkipped.push({ employeeId: employee.id, name: employee.fullName || employee.employeeCode || employee.id });
      continue;
    }
    const prefill = await buildHrAttendancePrefill(admin, employee, month, leaveEntries);
    if (!prefill.ok) continue;
    const nextHalf = Number(prefill.attendance.halfDays || 0);
    if (Number(existing.halfDays || 0) === nextHalf
      && Number(existing.presentDays || 0) === Number(prefill.attendance.presentDays || 0)
      && Number(existing.absentDays || 0) === Number(prefill.attendance.absentDays || 0)) {
      continue;
    }
    const patched = applyMasterPayAndAbsence(employee, {
      ...existing,
      workingDays: prefill.attendance.workingDays,
      presentDays: prefill.attendance.presentDays,
      absentDays: prefill.attendance.absentDays,
      halfDays: nextHalf,
      leaveDays: prefill.attendance.leaveDays,
      holidayDays: prefill.attendance.holidayDays,
    });
    const totals = computeMonthlyTotals(patched);
    const row = monthlyRecordToRow(employee.id, month, { ...patched, ...totals, status: "DRAFT" });
    const { error } = await admin
      .from("hr_monthly_records")
      .update({
        working_days: row.working_days,
        present_days: row.present_days,
        absent_days: row.absent_days,
        half_days: row.half_days,
        leave_days: row.leave_days,
        holiday_days: row.holiday_days,
        absence_deduction: row.absence_deduction,
        gross_earnings: row.gross_earnings,
        total_deductions: row.total_deductions,
        net_pay: row.net_pay,
      })
      .eq("id", existing.id)
      .eq("status", "DRAFT");
    if (error) throw error;
    changed.push({
      employeeId: employee.id,
      name: employee.fullName || employee.employeeCode || employee.id,
      halfDaysBefore: Number(existing.halfDays || 0),
      halfDaysAfter: nextHalf,
    });
  }
  return { month, updated: changed.length, changed, finalSkipped };
}

export async function runCollectionCaptureTimeCorrection(admin, { apply = false, payrollMonth = "2026-12" } = {}) {
  const rows = await loadCollectionVisits(admin);
  const plans = planCollectionCaptureTimeCorrections(rows);
  const names = await loadProfileNames(admin, plans.map((plan) => plan.createdBy));
  const byUser = new Map();
  plans.forEach((plan) => {
    const profile = names.get(plan.createdBy) || { code: "", name: plan.createdBy || "unknown" };
    const key = plan.createdBy || "unknown";
    const current = byUser.get(key) || {
      userId: key,
      code: profile.code,
      name: profile.name,
      visits: 0,
    };
    current.visits += 1;
    byUser.set(key, current);
  });

  let updated = 0;
  let renumbered = 0;
  let hr = null;
  if (apply && plans.length) {
    for (const plan of plans) {
      const { error } = await admin
        .from("collection_visits")
        .update({ saved_at: plan.capturedAt })
        .eq("id", plan.id)
        .eq("saved_at", plan.savedAt);
      if (error) throw error;
      updated += 1;
    }
    const userDates = new Set();
    plans.forEach((plan) => {
      if (plan.createdBy && plan.savedDate) userDates.add(`${plan.createdBy}|${plan.savedDate}`);
      if (plan.createdBy && plan.capturedDate) userDates.add(`${plan.createdBy}|${plan.capturedDate}`);
    });
    renumbered = await renumberVisitDays(admin, userDates);
    hr = await refreshDraftHalfDays(admin, payrollMonth);
  }

  return {
    scanned: rows.length,
    matched: plans.length,
    applied: apply,
    updated,
    renumbered,
    employees: [...byUser.values()].sort((left, right) => right.visits - left.visits || left.name.localeCompare(right.name)),
    samples: plans.slice(0, 20).map((plan) => ({
      id: plan.id,
      customerCode: plan.customerCode,
      savedAt: plan.savedAt,
      capturedAt: plan.capturedAt,
      delayMinutes: plan.delayMinutes,
      employee: names.get(plan.createdBy)?.name || plan.createdBy,
    })),
    hr,
    asOf: getKsaDateString(),
  };
}
