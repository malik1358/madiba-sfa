"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import AccessibleHeaderLink from "../../components/AccessibleHeaderLink";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import ExportableTable from "../../components/ExportableTable";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { formatWorkingHours } from "../../lib/workdayActivity";
import { getSupabaseClient } from "../../lib/supabase";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { canWriteHr } from "../../lib/hr/hrAccess";
import {
  HR_ATTENDANCE_FIELDS,
  HR_DEDUCTION_FIELDS,
  HR_FIELD_LABELS,
  HR_VISIBLE_EARNING_FIELDS,
  canPrefillHrPayrollMonth,
  computeAbsenceDeduction,
  computeMonthlyTotals,
  defaultMonthlyRecordForEmployee,
  hrMonthlyGridRows,
  hrMonthlyStaffLabel,
  hrPayrollPeriodForMonth,
  isValidHrMonth,
  listHrMonthsBack,
  mergeMonthlyRecord,
  shownHrAbsentDays,
  shownHrFullDays,
  shownHrHalfDays,
  shownHrLeaveDays,
  shownHrWorkingDays,
} from "../../lib/hr/hrMonthlyFeed";
import {
  compareTone,
  currentHrMonth,
  downloadHrMonthlyTemplate,
  formatHrAmount,
  hrFetch,
  readHrExcelFile,
} from "../../lib/hr/hrClient";

const FILTER_KEYS = ["name", "status", "workingDays", "presentDays", "fullDays", "absentDays", "halfDays", "leaveDays", "avgHours", "gross", "deductions", "net"];

const TEXT = {
  title: { en: "HR Monthly Feed", ar: "بيانات الرواتب الشهرية" },
  subtitle: {
    en: "Salary cycle is 26th–25th. Net pay = basic + transport + other earnings − deductions (including advance). Prefill after the 25th.",
    ar: "دورة الراتب من 26 إلى 25. الصافي = الأساسي + النقل + استحقاقات أخرى − الخصومات (بما فيها السلفة). التعبئة بعد يوم 25.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading month...", ar: "جاري تحميل الشهر..." },
  accessDenied: { en: "Only admin, report-user and manager can open HR.", ar: "الدخول للموارد البشرية للمدير ومستخدم التقارير والمدير التنفيذي فقط." },
  readOnly: { en: "Read-only: only admin or manager can change HR data.", ar: "للعرض فقط: التعديل للمدير أو المدير التنفيذي فقط." },
  month: { en: "Month", ar: "الشهر" },
  all: { en: "All", ar: "الكل" },
  showing: { en: "Showing", ar: "يعرض" },
  prefill: { en: "Prefill attendance from My Day", ar: "تعبئة الحضور من يومي" },
  template: { en: "Download Excel template", ar: "تنزيل قالب Excel" },
  importExcel: { en: "Import Excel", ar: "استيراد Excel" },
  finalizeAll: { en: "Finalize all drafts", ar: "اعتماد كل المسودات" },
  confirmFinalize: { en: "Finalize every DRAFT for this month? FINAL rows are locked until reopened.", ar: "اعتماد كل المسودات لهذا الشهر؟ الصفوف النهائية مقفلة حتى إعادة فتحها." },
  hint: {
    en: "Cycle 26→25. Prefill only on/after the 25th. The list shows employee names, and leaves out anyone with no present day in this cycle. Present days fill themselves from each day's Login punch, through today, and skip Friday. Absent days are completed days other than Friday with no Login and no other action; today stays open, and approved leave is not absence. For linked salesmen and collectors, attended days with 4 hours or more of field working hours count as Full days, and days under 4 hours count as Half days. Edit absent/half days to recalculate absence deduction. Advance deduction is editable. Payable includes master transport. Fridays are holidays. Avg hours is the daily mean of field working hours for a linked salesman or collector, through today, leaving out Fridays and days when nobody worked. The total row shows the mean of the visible averages.",
    ar: "الدورة 26→25. التعبئة من يوم 25 فصاعداً. القائمة تعرض أسماء الموظفين، وتخفي من ليس له يوم حضور في هذه الدورة. أيام الحضور تُملأ من تسجيل الدخول كل يوم حتى اليوم، بدون الجمعة. أيام الغياب هي الأيام المكتملة غير الجمعة بلا تسجيل دخول وبلا أي إجراء آخر؛ اليوم الحالي يبقى مفتوحاً، والإجازة المعتمدة ليست غياباً. للمندوبين والمحصلين المرتبطين، أيام الحضور التي تبلغ 4 ساعات عمل ميداني أو أكثر تُحسب كأيام كاملة، والأيام الأقل من 4 ساعات تُحسب كنصف يوم. عدّل الغياب/نصف اليوم لإعادة حساب خصم الغياب. خصم السلفة قابل للتعديل. المستحق يشمل بدل النقل من الملف الأساسي. الجمعة عطلة. متوسط الساعات هو متوسط ساعات العمل الميدانية لمندوب أو محصل مرتبط، حتى اليوم، بدون الجمعة وبدون الأيام التي لم يعمل فيها أحد. صف الإجمالي يعرض متوسط المتوسطات الظاهرة.",
  },
  fullDays: { en: "Full days", ar: "أيام كاملة" },
  avgHours: { en: "Avg hours", ar: "متوسط الساعات" },
  periodLabel: { en: "Attendance period", ar: "فترة الحضور" },
  prefillLocked: { en: "Prefill opens on/after the 25th of this month.", ar: "التعبئة تُفتح في/بعد يوم 25 من هذا الشهر." },
  code: { en: "Code", ar: "الرقم" },
  name: { en: "Employee", ar: "الموظف" },
  status: { en: "Status", ar: "الحالة" },
  notEntered: { en: "Not entered", ar: "غير مدخل" },
  draft: { en: "Draft", ar: "مسودة" },
  final: { en: "Final", ar: "نهائي" },
  gross: { en: "Earnings", ar: "الاستحقاقات" },
  deductions: { en: "Deductions", ar: "الخصومات" },
  net: { en: "Net pay", ar: "صافي الراتب" },
  actions: { en: "Actions", ar: "إجراءات" },
  edit: { en: "Edit", ar: "تعديل" },
  view: { en: "View", ar: "عرض" },
  reopen: { en: "Reopen", ar: "إعادة فتح" },
  finalize: { en: "Finalize", ar: "اعتماد" },
  save: { en: "Save", ar: "حفظ" },
  cancel: { en: "Cancel", ar: "إلغاء" },
  close: { en: "Close", ar: "إغلاق" },
  earningsGroup: { en: "Earnings", ar: "الاستحقاقات" },
  deductionsGroup: { en: "Deductions", ar: "الخصومات" },
  attendanceGroup: { en: "Attendance", ar: "الحضور" },
  notes: { en: "Notes", ar: "ملاحظات" },
  saved: { en: "Record saved.", ar: "تم حفظ السجل." },
  totalFooter: { en: "Total", ar: "الإجمالي" },
  empty: { en: "No employees yet. Add staff first.", ar: "لا يوجد موظفون. أضف الموظفين أولاً." },
  importedSummary: { en: "Import finished", ar: "انتهى الاستيراد" },
  saved_n: { en: "saved", ar: "تم حفظ" },
  skipped_n: { en: "skipped", ar: "تم تخطي" },
  errors_n: { en: "rows with errors", ar: "صفوف بها أخطاء" },
  prefilledSummary: { en: "Prefill finished", ar: "انتهت التعبئة" },
  finalizedSummary: { en: "Records changed", ar: "سجلات تم تغييرها" },
  details: { en: "Details", ar: "التفاصيل" },
};

function formatAvgHours(entry) {
  if (!entry || !Number(entry.dayCount)) return "—";
  const label = formatWorkingHours(Number(entry.minutes || 0));
  return !label || label === "-" ? "0h" : label;
}

function formatFullDays(value) {
  return value == null ? "—" : String(value);
}

function shownPresentDays(record, live) {
  if (record?.status === "FINAL") return Number(record.presentDays || 0);
  if (live && Number.isFinite(Number(live.presentDays))) return Number(live.presentDays);
  return Number(record?.presentDays || 0);
}

function hoursTone(current, previous, isCurrentMonth) {
  if (!Number(current?.dayCount)) return "";
  const tone = Number(previous?.dayCount) ? compareTone(current.minutes, previous.minutes) : "";
  return tone || (isCurrentMonth ? "moduleBiMonthCell--current" : "");
}

function fullDaysTone(current, previous, isCurrentMonth) {
  if (current == null) return "";
  const tone = previous != null ? compareTone(current, previous) : "";
  return tone || (isCurrentMonth ? "moduleBiMonthCell--current" : "");
}

export default function HrMonthlyPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const { access, loading: accessLoading } = useModuleAccess();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [month, setMonth] = useState(() => currentHrMonth());
  const [employees, setEmployees] = useState([]);
  const [records, setRecords] = useState([]);
  const [previousRecords, setPreviousRecords] = useState([]);
  const [averageHours, setAverageHours] = useState([]);
  const [previousAverageHours, setPreviousAverageHours] = useState([]);
  const [presentDays, setPresentDays] = useState([]);
  const [previousPresentDays, setPreviousPresentDays] = useState([]);
  const [hoursNote, setHoursNote] = useState("");
  const [editor, setEditor] = useState(null);
  const [report, setReport] = useState([]);

  usePopupMessages({ error, message });

  const allowed = Boolean(access?.canAccess?.("hrMonthly"));
  const canWrite = canWriteHr(access?.role);
  const today = currentHrMonth();

  const load = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !isValidHrMonth(month)) return;
    setLoading(true);
    setError("");
    try {
      const payload = await hrFetch(supabase, "/api/hr/monthly", { params: { month } });
      setEmployees(payload.employees || []);
      setRecords(payload.records || []);
      setAverageHours(payload.averageWorkingHours || []);
      setPresentDays(payload.presentDays || []);
      setHoursNote(payload.averageWorkingHoursError || payload.presentDaysError || "");
      try {
        const previous = await hrFetch(supabase, "/api/hr/monthly", {
          params: { month: listHrMonthsBack(month, 2)[0] },
        });
        setPreviousRecords(previous.records || []);
        setPreviousAverageHours(previous.averageWorkingHours || []);
        setPreviousPresentDays(previous.presentDays || []);
      } catch {
        setPreviousRecords([]);
        setPreviousAverageHours([]);
        setPreviousPresentDays([]);
      }
    } catch (err) {
      setError(err.message || "Unable to load the month.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    if (accessLoading) return;
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [accessLoading, allowed, load]);

  const rows = useMemo(() => {
    const recordByEmployee = new Map(records.map((record) => [record.employeeId, record]));
    const previousByEmployee = new Map(previousRecords.map((record) => [record.employeeId, record]));
    const hoursByEmployee = new Map(averageHours.map((row) => [row.employeeId, row]));
    const previousHoursByEmployee = new Map(previousAverageHours.map((row) => [row.employeeId, row]));
    const presentByEmployee = new Map(presentDays.map((row) => [row.employeeId, row]));
    const previousPresentByEmployee = new Map(previousPresentDays.map((row) => [row.employeeId, row]));
    return hrMonthlyGridRows(employees
      .filter((employee) => employee.status === "ACTIVE" || recordByEmployee.has(employee.id))
      .map((employee) => {
        const record = recordByEmployee.get(employee.id) || null;
        const previous = previousByEmployee.get(employee.id) || null;
        const hours = hoursByEmployee.get(employee.id) || null;
        const previousHours = previousHoursByEmployee.get(employee.id) || null;
        return {
          employee,
          record,
          previous,
          averageHours: hours,
          previousAverageHours: previousHours,
          presentDaysLive: presentByEmployee.get(employee.id) || null,
          previousPresentDaysLive: previousPresentByEmployee.get(employee.id) || null,
          presentDayCount: shownPresentDays(record, presentByEmployee.get(employee.id)),
          previousPresentDayCount: shownPresentDays(previous, previousPresentByEmployee.get(employee.id)),
          absentDayCount: shownHrAbsentDays(record, presentByEmployee.get(employee.id)),
          previousAbsentDayCount: shownHrAbsentDays(previous, previousPresentByEmployee.get(employee.id)),
          workingDayCount: shownHrWorkingDays(record, presentByEmployee.get(employee.id)),
          leaveDayCount: shownHrLeaveDays(record, presentByEmployee.get(employee.id)),
          fullDayCount: shownHrFullDays(hours),
          previousFullDayCount: shownHrFullDays(previousHours),
          halfDayCount: shownHrHalfDays(record, hours),
        };
      }), language);
  }, [employees, records, previousRecords, averageHours, previousAverageHours, presentDays, previousPresentDays, language]);

  const filterValue = useCallback((row, key) => {
    const record = row.record;
    if (key === "name") return hrMonthlyStaffLabel(row.employee, language);
    if (key === "status") return !record ? t("notEntered") : record.status === "FINAL" ? t("final") : t("draft");
    if (key === "workingDays") return String(row.workingDayCount ?? 0);
    if (key === "presentDays") return String(row.presentDayCount ?? 0);
    if (key === "fullDays") return formatFullDays(row.fullDayCount);
    if (key === "absentDays") return String(row.absentDayCount ?? 0);
    if (key === "halfDays") return String(row.halfDayCount ?? 0);
    if (key === "leaveDays") return String(row.leaveDayCount ?? 0);
    if (key === "avgHours") return formatAvgHours(row.averageHours);
    if (key === "gross") return formatHrAmount(record?.grossEarnings);
    if (key === "deductions") return formatHrAmount(record?.totalDeductions);
    if (key === "net") return formatHrAmount(record?.netPay);
    return "";
  }, [t, language]);

  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, FILTER_KEYS, filterValue);
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  const totals = useMemo(() => {
    const money = visibleRows.reduce((sum, row) => ({
      gross: sum.gross + Number(row.record?.grossEarnings || 0),
      deductions: sum.deductions + Number(row.record?.totalDeductions || 0),
      net: sum.net + Number(row.record?.netPay || 0),
    }), { gross: 0, deductions: 0, net: 0 });
    const hourRows = visibleRows.filter((row) => Number(row.averageHours?.dayCount) > 0);
    const avgMinutes = hourRows.length
      ? Math.round(hourRows.reduce((sum, row) => sum + Number(row.averageHours?.minutes || 0), 0) / hourRows.length)
      : null;
    return { ...money, avgMinutes, avgDayCount: hourRows.length ? 1 : 0 };
  }, [visibleRows]);

  async function runAction(body, onDone) {
    setBusy(true);
    setError("");
    try {
      const payload = await hrFetch(supabaseClient, "/api/hr/monthly", { method: "POST", body: { month, ...body } });
      onDone?.(payload);
      await load();
    } catch (err) {
      setError(err.message || "HR request failed.");
    } finally {
      setBusy(false);
    }
  }

  function describeSkips(skipped = [], errors = []) {
    return [
      ...skipped.map((item) => `${item.employeeCode}: ${item.reason}`),
      ...errors.map((item) => `#${item.rowNumber} ${item.message}`),
    ];
  }

  const period = useMemo(() => {
    try {
      return isValidHrMonth(month) ? hrPayrollPeriodForMonth(month) : null;
    } catch {
      return null;
    }
  }, [month]);
  const prefillGate = useMemo(
    () => (isValidHrMonth(month) ? canPrefillHrPayrollMonth(month) : { ok: false, reason: t("prefillLocked") }),
    [month, t],
  );

  function handlePrefill() {
    if (!prefillGate.ok) {
      setError(prefillGate.reason || t("prefillLocked"));
      return;
    }
    runAction({ action: "prefill" }, (payload) => {
      const range = payload.period
        ? ` (${payload.period.fromDate} → ${payload.period.toDate})`
        : "";
      setMessage(`${t("prefilledSummary")}: ${payload.saved} ${t("saved_n")}, ${payload.skipped?.length || 0} ${t("skipped_n")}.${range}`);
      setReport(describeSkips(payload.skipped));
    });
  }

  function handleFinalizeAll() {
    if (!window.confirm(t("confirmFinalize"))) return;
    runAction({ action: "finalize" }, (payload) => {
      setMessage(`${t("finalizedSummary")}: ${payload.changed}`);
    });
  }

  async function handleImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const rowsFromFile = await readHrExcelFile(file);
      const payload = await hrFetch(supabaseClient, "/api/hr/monthly", {
        method: "POST",
        body: { action: "import", month, rows: rowsFromFile },
      });
      setMessage(
        `${t("importedSummary")}: ${payload.saved} ${t("saved_n")}, ${payload.skipped?.length || 0} ${t("skipped_n")}, ${payload.errors?.length || 0} ${t("errors_n")}.`,
      );
      setReport(describeSkips(payload.skipped, payload.errors));
      await load();
    } catch (err) {
      setError(err.message || "Unable to import the file.");
    } finally {
      setBusy(false);
    }
  }

  function openEditor(row) {
    const base = row.record || defaultMonthlyRecordForEmployee(row.employee);
    const locked = row.record?.status === "FINAL";
    const halfDays = row.record ? base.halfDays : row.halfDayCount;
    const workingDays = locked || Number(base.workingDays) > 0 ? base.workingDays : row.workingDayCount;
    const absentDays = locked || Number(base.absentDays) > 0 ? base.absentDays : row.absentDayCount;
    const leaveDays = row.record ? base.leaveDays : row.leaveDayCount;
    setEditor({
      employee: row.employee,
      locked,
      averageHours: row.averageHours,
      fullDayCount: row.fullDayCount,
      draft: {
        ...base,
        presentDays: locked ? base.presentDays : row.presentDayCount,
        workingDays,
        absentDays,
        leaveDays,
        halfDays,
        absenceDeduction: locked
          ? base.absenceDeduction
          : computeAbsenceDeduction({
            basicSalary: base.basicSalary,
            workingDays,
            absentDays,
            halfDays,
          }),
      },
    });
  }

  function setEditorField(key, value) {
    setEditor((current) => {
      if (!current) return current;
      const draft = { ...current.draft, [key]: value };
      if (key === "absentDays" || key === "halfDays" || key === "workingDays" || key === "basicSalary") {
        draft.absenceDeduction = computeAbsenceDeduction({
          basicSalary: draft.basicSalary,
          workingDays: draft.workingDays,
          absentDays: draft.absentDays,
          halfDays: draft.halfDays,
        });
      }
      return { ...current, draft };
    });
  }

  const editorTotals = useMemo(() => {
    if (!editor) return null;
    const numeric = {};
    for (const key of [...HR_VISIBLE_EARNING_FIELDS, ...HR_DEDUCTION_FIELDS]) {
      numeric[key] = Number(editor.draft[key] || 0);
    }
    return computeMonthlyTotals({
      ...numeric,
      housingAllowance: 0,
      otherAllowance: 0,
    });
  }, [editor]);

  function saveEditor(event) {
    event.preventDefault();
    if (!editor || editor.locked) return;
    const record = mergeMonthlyRecord({}, editor.draft);
    runAction({ action: "save", employeeId: editor.employee.id, record }, () => {
      setMessage(t("saved"));
      setEditor(null);
    });
  }

  function renderNumberField(key) {
    return (
      <label key={key}>{HR_FIELD_LABELS[key][language === "ar" ? "ar" : "en"]}
        <input
          className="moduleInput"
          type="number"
          min="0"
          step="0.01"
          value={editor.draft[key] ?? 0}
          disabled={editor.locked || !canWrite}
          onChange={(event) => setEditorField(key, event.target.value)}
        />
      </label>
    );
  }

  if (!supabaseClient) return <SupabaseUnavailable />;

  return (
    <MorningAttendanceGate>
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <header className="moduleHeader">
            <div>
              <AccessibleHeaderLink href="/management">{t("back")}</AccessibleHeaderLink>
              <h1>{t("title")}</h1>
              <p>{t("subtitle")}</p>
            </div>
            <AppLanguageSwitch language={language} setLanguage={setLanguage} />
          </header>

          {!accessLoading && !allowed ? <p>{t("accessDenied")}</p> : null}
          {allowed && !canWrite ? <p className="moduleHint">{t("readOnly")}</p> : null}

          {allowed ? (
            <div className="moduleToolbar moduleFilterRow">
              <label>{t("month")}
                <input type="month" className="moduleInput" value={month} onChange={(event) => setMonth(event.target.value)} />
              </label>
              {canWrite ? (
                <>
                  <button
                    type="button"
                    className="moduleInlineButton"
                    disabled={busy || loading || !prefillGate.ok}
                    title={prefillGate.ok ? undefined : (prefillGate.reason || t("prefillLocked"))}
                    onClick={handlePrefill}
                  >
                    {t("prefill")}
                  </button>
                  <button type="button" className="moduleInlineButton" disabled={busy || loading} onClick={() => downloadHrMonthlyTemplate(employees.filter((e) => e.status === "ACTIVE"), month)}>{t("template")}</button>
                  <label className="moduleInlineButton">
                    {t("importExcel")}
                    <input type="file" accept=".xlsx,.xls,.csv" hidden disabled={busy || loading} onChange={handleImportFile} />
                  </label>
                  <button type="button" className="moduleInlineButton" disabled={busy || loading} onClick={handleFinalizeAll}>{t("finalizeAll")}</button>
                </>
              ) : null}
            </div>
          ) : null}

          {allowed && period ? (
            <p className="moduleHint">
              {t("periodLabel")}: <strong>{period.fromDate}</strong> → <strong>{period.toDate}</strong>
              {!prefillGate.ok ? ` · ${prefillGate.reason || t("prefillLocked")}` : null}
            </p>
          ) : null}
          {allowed ? <p className="moduleHint">{t("hint")}</p> : null}
          {allowed && hoursNote ? <p className="moduleHint">{hoursNote}</p> : null}

          {report.length ? (
            <details className="moduleSection" open>
              <summary>{t("details")} ({report.length})</summary>
              <ul>{report.slice(0, 50).map((line, index) => <li key={index}>{line}</li>)}</ul>
            </details>
          ) : null}

          {allowed && loading ? <p>{t("loading")}</p> : null}

          {allowed && !loading && editor ? (
            <section className="moduleSection">
              <h2>{hrMonthlyStaffLabel(editor.employee, language)} ({month})</h2>
              <p className="moduleHint">
                {t("avgHours")}: <strong>{formatAvgHours(editor.averageHours)}</strong>
                {" · "}{t("fullDays")}: <strong>{formatFullDays(editor.fullDayCount)}</strong>
              </p>
              <form onSubmit={saveEditor}>
                <h3>{t("earningsGroup")}</h3>
                <div className="moduleFormGrid">{HR_VISIBLE_EARNING_FIELDS.map(renderNumberField)}</div>
                <h3>{t("deductionsGroup")}</h3>
                <div className="moduleFormGrid">{HR_DEDUCTION_FIELDS.map(renderNumberField)}</div>
                <h3>{t("attendanceGroup")}</h3>
                <div className="moduleFormGrid">{HR_ATTENDANCE_FIELDS.map(renderNumberField)}</div>
                <div className="moduleFormGrid">
                  <label className="moduleFieldFull">{t("notes")}
                    <input className="moduleInput" value={editor.draft.notes || ""} disabled={editor.locked || !canWrite} onChange={(event) => setEditorField("notes", event.target.value)} />
                  </label>
                </div>
                <p className="moduleHint">
                  {t("gross")}: <strong>{formatHrAmount(editorTotals.grossEarnings)}</strong>
                  {" · "}{t("deductions")}: <strong>{formatHrAmount(editorTotals.totalDeductions)}</strong>
                  {" · "}{t("net")}: <strong>{formatHrAmount(editorTotals.netPay)}</strong>
                </p>
                <div className="moduleFilterRow">
                  {canWrite && !editor.locked ? (
                    <button type="submit" className="moduleInlineButton" disabled={busy}>{t("save")}</button>
                  ) : null}
                  <button type="button" className="moduleInlineButton" onClick={() => setEditor(null)}>
                    {canWrite && !editor.locked ? t("cancel") : t("close")}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {allowed && !loading ? (
            <section className="moduleSection">
              <p className="moduleHint">{t("showing")} {visibleRows.length} / {rows.length}</p>
              <ExportableTable filename={`hr-monthly-${month}`} sheetName="HR Monthly" className="moduleTableWrap moduleBiTableWrap">
                <table className="moduleTable moduleBiTable">
                  <thead>
                    <tr>
                      <BiExcelHead {...headProps} label={t("name")} filterKey="name" />
                      <BiExcelHead {...headProps} label={t("status")} filterKey="status" />
                      <BiExcelHead {...headProps} label={HR_FIELD_LABELS.workingDays[language === "ar" ? "ar" : "en"]} filterKey="workingDays" />
                      <BiExcelHead {...headProps} label={HR_FIELD_LABELS.presentDays[language === "ar" ? "ar" : "en"]} filterKey="presentDays" />
                      <BiExcelHead {...headProps} label={t("fullDays")} filterKey="fullDays" />
                      <BiExcelHead {...headProps} label={HR_FIELD_LABELS.absentDays[language === "ar" ? "ar" : "en"]} filterKey="absentDays" />
                      <BiExcelHead {...headProps} label={HR_FIELD_LABELS.halfDays[language === "ar" ? "ar" : "en"]} filterKey="halfDays" />
                      <BiExcelHead {...headProps} label={HR_FIELD_LABELS.leaveDays[language === "ar" ? "ar" : "en"]} filterKey="leaveDays" />
                      <BiExcelHead {...headProps} label={t("avgHours")} filterKey="avgHours" className="moduleBiTotalCol" />
                      <BiExcelHead {...headProps} label={t("gross")} filterKey="gross" />
                      <BiExcelHead {...headProps} label={t("deductions")} filterKey="deductions" />
                      <BiExcelHead {...headProps} label={t("net")} filterKey="net" className="moduleBiTotalCol" />
                      <th>{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const { employee, record, previous, averageHours: hours, previousAverageHours: previousHours } = row;
                      const currentClass = month === today ? "moduleBiMonthCell--current" : "";
                      return (
                        <tr key={employee.id}>
                          <td>{hrMonthlyStaffLabel(employee, language)}</td>
                          <td className={record?.status === "FINAL" ? "moduleBiMonthCell--up" : currentClass}>
                            {!record ? t("notEntered") : record.status === "FINAL" ? t("final") : t("draft")}
                          </td>
                          <td>{row.workingDayCount}</td>
                          <td className={compareTone(row.presentDayCount, row.previousPresentDayCount)}>{row.presentDayCount}</td>
                          <td className={fullDaysTone(row.fullDayCount, row.previousFullDayCount, month === today)}>{formatFullDays(row.fullDayCount)}</td>
                          <td className={Number(row.absentDayCount || 0) > 0 ? "moduleBiMonthCell--down" : ""}>{row.absentDayCount}</td>
                          <td className={Number(row.halfDayCount || 0) > 0 ? "moduleBiMonthCell--down" : ""}>{row.halfDayCount}</td>
                          <td>{row.leaveDayCount}</td>
                          <td className={`moduleBiTotalCol ${hoursTone(hours, previousHours, month === today)}`.trim()}>{formatAvgHours(hours)}</td>
                          <td className={compareTone(record?.grossEarnings, previous?.grossEarnings)}>{formatHrAmount(record?.grossEarnings)}</td>
                          <td className={compareTone(previous?.totalDeductions, record?.totalDeductions)}>{formatHrAmount(record?.totalDeductions)}</td>
                          <td className={`moduleBiTotalCol ${compareTone(record?.netPay, previous?.netPay)}`.trim()}>{formatHrAmount(record?.netPay)}</td>
                          <td>
                            <button type="button" className="moduleInlineButton" onClick={() => openEditor(row)}>
                              {canWrite && record?.status !== "FINAL" ? t("edit") : t("view")}
                            </button>
                            {canWrite && record?.status === "FINAL" ? (
                              <button type="button" className="moduleInlineButton" disabled={busy} onClick={() => runAction({ action: "reopen", employeeIds: [employee.id] })}>{t("reopen")}</button>
                            ) : null}
                            {canWrite && record?.status === "DRAFT" ? (
                              <button type="button" className="moduleInlineButton" disabled={busy} onClick={() => runAction({ action: "finalize", employeeIds: [employee.id] })}>{t("finalize")}</button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                    {!visibleRows.length ? <tr><td colSpan={13}>{t("empty")}</td></tr> : null}
                  </tbody>
                  <tfoot>
                    <tr className="moduleBiTotalRow">
                      <td colSpan={8}><strong>{t("totalFooter")}</strong></td>
                      <td className="moduleBiTotalCol"><strong>{formatAvgHours({ minutes: totals.avgMinutes, dayCount: totals.avgDayCount })}</strong></td>
                      <td><strong>{formatHrAmount(totals.gross)}</strong></td>
                      <td><strong>{formatHrAmount(totals.deductions)}</strong></td>
                      <td className="moduleBiTotalCol"><strong>{formatHrAmount(totals.net)}</strong></td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </ExportableTable>
            </section>
          ) : null}
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
