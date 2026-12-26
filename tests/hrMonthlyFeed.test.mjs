import test from "node:test";
import assert from "node:assert/strict";

import {
  HR_MONTHLY_TEMPLATE_HEADERS,
  buildAttendanceFromLedger,
  buildHrMonthlyTemplateRows,
  canOverwriteMonthlyRecord,
  canPrefillHrPayrollMonth,
  computeAbsenceDeduction,
  computeMonthlyTotals,
  defaultMonthlyRecordForEmployee,
  countHrAbsentDays,
  countHrPresentDays,
  countHrWorkingAndHolidayDays,
  hrDayHadWork,
  hrMonthlyGridRows,
  hrMonthlyStaffLabel,
  hrPayrollDatesThroughToday,
  hrPayrollMonthForDate,
  hrPayrollPeriodForMonth,
  isValidHrMonth,
  listHrMonthsBack,
  listHrPayrollPeriodDates,
  mergeMonthlyRecord,
  monthlyRecordToRow,
  normalizeMonthlyRecordInput,
  parseHrMonthlyImportRows,
  resolveHrImportHeader,
  rowToMonthlyRecord,
  shownHrAbsentDays,
  shownHrFullDays,
  shownHrHalfDays,
  shownHrLeaveDays,
  shownHrWorkingDays,
  summarizePayrollByDepartment,
  summarizePayrollByMonth,
} from "../app/lib/hr/hrMonthlyFeed.js";
import { listKsaMonthDates } from "../app/lib/monthlyAttendanceReport.js";
import {
  daysUntilIqamaExpiry,
  listIqamaExpiringWithinDays,
} from "../app/lib/hr/hrIqamaExpiryEmail.js";
import { parseHrLeaveImportRows } from "../app/lib/hr/hrLeave.js";

const employees = [
  { id: "e1", employeeCode: "E001", fullName: "Ahmed", basicSalary: 4000, housingAllowance: 1000, transportAllowance: 500, otherAllowance: 0, department: "Sales" },
  { id: "e2", employeeCode: "E002", fullName: "Sara", basicSalary: 6000, housingAllowance: 1500, transportAllowance: 0, otherAllowance: 250, department: "Finance" },
];

test("net pay is the sum of earnings minus the sum of deductions", () => {
  const totals = computeMonthlyTotals({
    basicSalary: 4000,
    housingAllowance: 1000,
    transportAllowance: 500,
    overtimeAmount: 250.5,
    bonusAmount: 100,
    absenceDeduction: 133.33,
    loanDeduction: 500,
    penaltyDeduction: 50.25,
  });
  assert.equal(totals.grossEarnings, 5850.5);
  assert.equal(totals.totalDeductions, 683.58);
  assert.equal(totals.netPay, 5166.92);
});

test("net pay can go negative when deductions exceed earnings (no statutory engine)", () => {
  assert.equal(computeMonthlyTotals({ basicSalary: 100, loanDeduction: 250 }).netPay, -150);
});

test("a new month defaults basic + transport from master (no housing/other)", () => {
  const record = defaultMonthlyRecordForEmployee(employees[0]);
  assert.equal(record.basicSalary, 4000);
  assert.equal(record.transportAllowance, 500);
  assert.equal(record.housingAllowance, 0);
  assert.equal(record.otherAllowance, 0);
  assert.equal(record.status, "DRAFT");
  assert.equal(record.grossEarnings, 4500);
  assert.equal(record.netPay, 4500);
  assert.equal(record.workingDays, 0);
});

test("payroll month is 26th of previous month through 25th; prefill only after 25th", () => {
  assert.deepEqual(hrPayrollPeriodForMonth("2026-11"), {
    month: "2026-11",
    fromDate: "2026-10-26",
    toDate: "2026-11-25",
  });
  assert.equal(listHrPayrollPeriodDates("2026-10-26", "2026-11-25").length, 31);
  assert.equal(canPrefillHrPayrollMonth("2026-11", "2026-11-24").ok, false);
  assert.equal(canPrefillHrPayrollMonth("2026-11", "2026-11-25").ok, true);
  assert.equal(computeAbsenceDeduction({
    basicSalary: 3100,
    workingDays: 26,
    absentDays: 2,
    halfDays: 2,
  }), 357.69); // (2 + 1) * (3100/26)
});

test("record input rejects negative and non-numeric amounts; partial keeps only given keys", () => {
  const bad = normalizeMonthlyRecordInput({ basicSalary: "-1", bonusAmount: "abc" });
  assert.equal(bad.errors.length, 2);

  const partial = normalizeMonthlyRecordInput({ presentDays: "20", notes: " ok " }, { partial: true });
  assert.deepEqual(partial.errors, []);
  assert.deepEqual(partial.value, { presentDays: 20, notes: "ok" });

  const noNotes = normalizeMonthlyRecordInput({ presentDays: 1 }, { partial: true });
  assert.equal("notes" in noNotes.value, false);
});

test("merge recomputes totals and keeps untouched fields", () => {
  const base = defaultMonthlyRecordForEmployee(employees[0]);
  const merged = mergeMonthlyRecord(base, { loanDeduction: 500, presentDays: 25 });
  assert.equal(merged.basicSalary, 4000);
  assert.equal(merged.transportAllowance, 500);
  assert.equal(merged.presentDays, 25);
  assert.equal(merged.totalDeductions, 500);
  assert.equal(merged.netPay, 4000);
});

test("FINAL rows are protected from overwrite until reopened", () => {
  assert.equal(canOverwriteMonthlyRecord(null).ok, true);
  assert.equal(canOverwriteMonthlyRecord({ status: "DRAFT" }).ok, true);
  const final = canOverwriteMonthlyRecord({ status: "FINAL" });
  assert.equal(final.ok, false);
  assert.match(final.reason, /Reopen/);
});

test("monthly row mapping round-trips and stores computed totals", () => {
  const record = mergeMonthlyRecord(defaultMonthlyRecordForEmployee(employees[1]), { advanceDeduction: 750, source: "IMPORT" });
  const row = monthlyRecordToRow("e2", "2026-11", record);
  assert.equal(row.employee_id, "e2");
  assert.equal(row.month, "2026-11");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.source, "IMPORT");
  assert.equal(row.advance_deduction, 750);
  assert.equal(row.gross_earnings, 6000);
  assert.equal(row.net_pay, 5250);
  const back = rowToMonthlyRecord({ ...row, id: "r1" });
  assert.equal(back.netPay, 5250);
  assert.equal(back.advanceDeduction, 750);
  assert.equal(back.employeeId, "e2");
});

test("month validation and month-back listing", () => {
  assert.equal(isValidHrMonth("2026-11"), true);
  assert.equal(isValidHrMonth("2026-13"), false);
  assert.equal(isValidHrMonth("2026-1"), false);
  assert.deepEqual(listHrMonthsBack("2026-02", 4), ["2025-11", "2025-12", "2026-01", "2026-02"]);
});

test("import headers accept template labels, camelCase, snake_case and aliases", () => {
  assert.equal(resolveHrImportHeader("Employee Code"), "employeeCode");
  assert.equal(resolveHrImportHeader("emp code"), "employeeCode");
  assert.equal(resolveHrImportHeader("Basic salary"), "basicSalary");
  assert.equal(resolveHrImportHeader("loan_deduction"), "loanDeduction");
  assert.equal(resolveHrImportHeader("overtimeHours"), "overtimeHours");
  assert.equal(resolveHrImportHeader("Holidays (Fri)"), "holidayDays");
  assert.equal(resolveHrImportHeader("الراتب الأساسي"), "basicSalary");
  assert.equal(resolveHrImportHeader("Favourite colour"), null);
  for (const header of HR_MONTHLY_TEMPLATE_HEADERS) {
    assert.ok(resolveHrImportHeader(header), `template header ${header} must be importable`);
  }
});

test("template rows are pre-filled from the staff list and re-import cleanly", () => {
  const rows = buildHrMonthlyTemplateRows(employees);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]["Employee Code"], "E001");
  assert.equal(rows[0]["Basic salary"], 4000);
  const { items, errors } = parseHrMonthlyImportRows(rows, { employees });
  assert.deepEqual(errors, []);
  assert.equal(items.length, 2);
});

test("import maps rows to employees, skips blanks, and reports row errors", () => {
  const { items, errors } = parseHrMonthlyImportRows([
    { "Employee Code": "e001", "Bonus": "250", "Loan deduction": "100", "Present days": 24, Remarks: "Eid bonus" },
    { "Employee Code": "", Bonus: "" }, // spacer row
    { "Employee Code": "E999", Bonus: "5" },
    { "Employee Code": "E002", Bonus: "-5" },
    { "Employee Code": "E001", Bonus: "1" }, // duplicate
    { Bonus: "10" }, // no code but data
  ], { employees });

  assert.equal(items.length, 1);
  assert.equal(items[0].employeeId, "e1");
  assert.deepEqual(items[0].patch, { bonusAmount: 250, loanDeduction: 100, presentDays: 24, notes: "Eid bonus" });
  assert.equal(items[0].rowNumber, 2);

  assert.equal(errors.length, 4);
  assert.ok(errors.some((error) => /E999/.test(error.message)));
  assert.ok(errors.some((error) => error.employeeCode === "E002" && /non-negative/.test(error.message)));
  assert.ok(errors.some((error) => /more than once/.test(error.message)));
  assert.ok(errors.some((error) => /missing/i.test(error.message)));
});

test("imported patch only changes provided columns when merged onto a draft", () => {
  const { items } = parseHrMonthlyImportRows([{ "Employee Code": "E001", "Bonus": "300" }], { employees });
  const existing = mergeMonthlyRecord(defaultMonthlyRecordForEmployee(employees[0]), { loanDeduction: 200, presentDays: 20 });
  const merged = mergeMonthlyRecord(existing, items[0].patch);
  assert.equal(merged.loanDeduction, 200);
  assert.equal(merged.presentDays, 20);
  assert.equal(merged.bonusAmount, 300);
  assert.equal(merged.netPay, 4500 + 300 - 200);
});

test("Fridays are holidays in the attendance ledger (Nov 2026 has 4 Fridays)", () => {
  const dates = listKsaMonthDates("2026-11");
  const reportRows = dates.map((date) => ({ date, attended: false }));
  const attendance = buildAttendanceFromLedger({ month: "2026-11", reportRows });
  assert.equal(attendance.holidayDays, 4);
  assert.equal(attendance.workingDays, 26);
  assert.equal(attendance.presentDays, 0);
  assert.equal(attendance.absentDays, 26);
  assert.equal(attendance.halfDays, 0);
  assert.equal(attendance.leaveDays, 0);
});

test("present days count Login punches through today and skip Friday", () => {
  assert.equal(hrPayrollMonthForDate("2026-12-18"), "2026-12");
  assert.equal(hrPayrollMonthForDate("2026-12-26"), "2027-01");
  assert.equal(countHrPresentDays(
    ["2026-11-26", "2026-11-27", "2026-12-17", "2026-12-18"],
    ["2026-11-26", "2026-11-27", "2026-12-17"],
  ), 2);
  assert.equal(countHrPresentDays([], ["2026-12-17"]), 0);
});

test("absent days are completed non-Friday days with no login or action", () => {
  // 2026-12-17 Thu, 18 Fri, 19 Sat, 20 Sun. Today 20th stays open.
  assert.equal(countHrAbsentDays({
    workedDates: ["2026-12-17"],
    leaveDates: ["2026-12-19"],
    periodDates: ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"],
    today: "2026-12-20",
  }), 0);
  assert.equal(countHrAbsentDays({
    workedDates: ["2026-12-17"],
    periodDates: ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"],
    today: "2026-12-20",
  }), 1);
  assert.equal(countHrAbsentDays({
    workedDates: [],
    periodDates: ["2026-12-17", "2026-12-18", "2026-12-19"],
    today: "2026-12-20",
  }), 2);
  assert.equal(countHrAbsentDays({
    workedDates: [],
    periodDates: ["2026-12-19"],
    today: "2026-12-19",
    includeToday: true,
  }), 1);
  assert.deepEqual(countHrWorkingAndHolidayDays(["2026-12-17", "2026-12-18", "2026-12-19"]), {
    workingDays: 2,
    holidayDays: 1,
  });
  assert.equal(hrDayHadWork({ attended: false, customerVisits: 2 }), true);
  assert.equal(hrDayHadWork({ attended: false }), false);
});

test("average-hours dates follow the 26–25 cycle and stop at today", () => {
  const open = hrPayrollDatesThroughToday("2026-12", "2026-12-17");
  assert.equal(open[0], "2026-11-26");
  assert.equal(open.at(-1), "2026-12-17");
  assert.equal(open.includes("2026-12-18"), false);
  const closed = hrPayrollDatesThroughToday("2026-11", "2026-12-17");
  assert.equal(closed[0], "2026-10-26");
  assert.equal(closed.at(-1), "2026-11-25");
  assert.deepEqual(hrPayrollDatesThroughToday("2027-01", "2026-12-17"), []);
});

test("26–25 attendance period uses custom from/to dates", () => {
  const attendance = buildAttendanceFromLedger({
    fromDate: "2026-10-26",
    toDate: "2026-11-25",
    reportRows: [
      { date: "2026-10-26", attended: true, workingHoursMinutes: 300 },
      { date: "2026-10-27", attended: false, workingHoursMinutes: 0 },
      { date: "2026-10-28", attended: true, workingHoursMinutes: 180 },
      { date: "2026-11-25", attended: false, workingHoursMinutes: 0 },
      { date: "2026-11-26", attended: true, workingHoursMinutes: 300 }, // outside period
    ],
    leaveDates: new Set(["2026-10-27"]),
  });
  assert.equal(attendance.presentDays, 2);
  assert.equal(attendance.fullDays, 1);
  assert.equal(attendance.halfDays, 1);
  assert.equal(attendance.leaveDays, 1);
  assert.equal(attendance.absentDays, attendance.workingDays - 2 - 1);
  assert.ok(attendance.workingDays > 20);
});

test("iqama expiry warning lists active staff within 30 days including overdue", () => {
  assert.equal(daysUntilIqamaExpiry("2026-12-01", "2026-11-21"), 10);
  const { rows } = listIqamaExpiringWithinDays([
    { employeeCode: "A", fullName: "Soon", status: "ACTIVE", iqamaExpiry: "2026-12-01", iqamaNo: "1" },
    { employeeCode: "B", fullName: "Far", status: "ACTIVE", iqamaExpiry: "2027-06-01" },
    { employeeCode: "C", fullName: "Late", status: "ACTIVE", iqamaExpiry: "2026-11-01" },
    { employeeCode: "D", fullName: "Off", status: "INACTIVE", iqamaExpiry: "2026-11-22" },
  ], { asOfDate: "2026-11-21", warningDays: 30 });
  assert.deepEqual(rows.map((row) => row.employeeCode), ["C", "A"]);
  assert.equal(rows[0].overdue, true);
});

test("historic leave import maps codes, types and Excel-friendly dates", () => {
  const { items, errors } = parseHrLeaveImportRows([
    { "Employee Code": "E001", Type: "Sick", "Start Date": "2026-11-15", "End Date": "2026-11-16", Status: "Approved", Notes: "flu" },
    { "Employee Code": "E999", Type: "ANNUAL", "Start Date": "2026-11-15", "End Date": "2026-11-16", Status: "APPROVED" },
  ], { employees });
  assert.equal(items.length, 1);
  assert.equal(items[0].value.leaveType, "SICK");
  assert.equal(items[0].value.status, "APPROVED");
  assert.equal(items[0].value.days, 2);
  assert.ok(errors.some((error) => /E999/.test(error.message)));
});

test("attendance ledger: present days, full/half days (<4h), approved leave and absence; Friday logins do not count", () => {
  const reportRows = [
    { date: "2026-11-15", attended: true, workingHoursMinutes: 300 },  // 5h → full
    { date: "2026-11-16", attended: true, workingHoursMinutes: 240 },  // 4h → full
    { date: "2026-11-17", attended: false, workingHoursMinutes: 0 },   // leave
    { date: "2026-11-18", attended: false, workingHoursMinutes: 0 },   // absent
    { date: "2026-11-19", attended: true, workingHoursMinutes: 239 },  // <4h → half
    { date: "2026-11-20", attended: true, workingHoursMinutes: 400 },  // Friday login ignored
  ];
  const attendance = buildAttendanceFromLedger({
    month: "2026-11",
    reportRows,
    leaveDates: new Set(["2026-11-17", "2026-11-24"]), // 24th is a future leave day
  });
  assert.equal(attendance.presentDays, 3);
  assert.equal(attendance.fullDays, 2);
  assert.equal(attendance.halfDays, 1);
  assert.equal(attendance.absentDays, 21);
  assert.equal(attendance.leaveDays, 2);
  assert.equal(attendance.holidayDays, 4);
  assert.equal(attendance.workingDays, 26);
  assert.throws(() => buildAttendanceFromLedger({ month: "bad" }), /Invalid month/);
});

test("a day with field action and no Login is not absent; missing report days are absent", () => {
  const attendance = buildAttendanceFromLedger({
    fromDate: "2026-12-17",
    toDate: "2026-12-20",
    reportRows: [
      { date: "2026-12-17", attended: false, customerVisits: 3, workingHoursMinutes: 90 },
      { date: "2026-12-19", attended: true, workingHoursMinutes: 300 },
    ],
  });
  assert.equal(attendance.presentDays, 1);
  assert.equal(attendance.absentDays, 1); // 20th had no login and no action; 18th is Friday
  assert.equal(attendance.workingDays, 3);
});

test("shown absent days fill live until a DRAFT or FINAL count is stored", () => {
  assert.equal(shownHrAbsentDays(null, { absentDays: 4 }), 4);
  assert.equal(shownHrAbsentDays({ status: "DRAFT", absentDays: 0 }, { absentDays: 4 }), 4);
  assert.equal(shownHrAbsentDays({ status: "DRAFT", absentDays: 2 }, { absentDays: 4 }), 2);
  assert.equal(shownHrAbsentDays({ status: "FINAL", absentDays: 1 }, { absentDays: 4 }), 1);
  assert.equal(shownHrWorkingDays(null, { workingDays: 26 }), 26);
  assert.equal(shownHrLeaveDays(null, { leaveDays: 2 }), 2);
  assert.equal(shownHrLeaveDays({ status: "DRAFT", leaveDays: 1 }, { leaveDays: 2 }), 1);
});

test("shown full/half days use live <4h split until a payroll row is saved", () => {
  assert.equal(shownHrFullDays({ fullDays: 18, halfDays: 4 }), 18);
  assert.equal(shownHrFullDays(null), null);
  assert.equal(shownHrHalfDays(null, { fullDays: 18, halfDays: 4 }), 4);
  assert.equal(shownHrHalfDays(null, null), 0);
  assert.equal(shownHrHalfDays({ status: "DRAFT", halfDays: 2 }, { fullDays: 18, halfDays: 4 }), 2);
  assert.equal(shownHrHalfDays({ status: "FINAL", halfDays: 1 }, { fullDays: 18, halfDays: 4 }), 1);
});

test("monthly grid shows names and leaves out staff with no present day", () => {
  assert.equal(hrMonthlyStaffLabel({ employeeCode: "SM004", fullName: "Fatima" }), "Fatima");
  assert.equal(hrMonthlyStaffLabel({ employeeCode: "SM004", fullName: "Fatima", fullNameAr: "فاطمة" }, "ar"), "فاطمة");
  assert.equal(hrMonthlyStaffLabel({ employeeCode: "SM004", fullName: "" }), "SM004");

  const rows = hrMonthlyGridRows([
    { employee: { employeeCode: "SM005", fullName: "sohail" }, presentDayCount: 15 },
    { employee: { employeeCode: "ADMIN", fullName: "Administrator" }, presentDayCount: 0 },
    { employee: { employeeCode: "SM004", fullName: "Fatima" }, presentDayCount: 20 },
    { employee: { employeeCode: "IV002", fullName: "jenil" }, presentDayCount: 21 },
  ]);
  assert.deepEqual(rows.map((row) => row.employee.fullName), ["Fatima", "jenil", "sohail"]);
});

test("payroll summary groups by month and department with FINAL/DRAFT counts", () => {
  const records = [
    { employeeId: "e1", month: "2026-10", status: "FINAL", grossEarnings: 5500, totalDeductions: 100, netPay: 5400 },
    { employeeId: "e2", month: "2026-10", status: "FINAL", grossEarnings: 7750, totalDeductions: 0, netPay: 7750 },
    { employeeId: "e1", month: "2026-11", status: "DRAFT", grossEarnings: 5500, totalDeductions: 500.5, netPay: 4999.5 },
    { employeeId: "e2", month: "2026-11", status: "FINAL", grossEarnings: 7750, totalDeductions: 0, netPay: 7750 },
  ];
  const months = summarizePayrollByMonth(records);
  assert.deepEqual(months.map((row) => row.month), ["2026-10", "2026-11"]);
  assert.equal(months[0].netPay, 13150);
  assert.equal(months[1].totalDeductions, 500.5);
  assert.equal(months[1].finalCount, 1);
  assert.equal(months[1].draftCount, 1);

  const byDept = summarizePayrollByDepartment(records, new Map(employees.map((employee) => [employee.id, employee])), "2026-11");
  assert.deepEqual(byDept.map((row) => [row.department, row.netPay]), [["Finance", 7750], ["Sales", 4999.5]]);
});
