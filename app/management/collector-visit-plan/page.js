"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";

const TEXT = {
  title: { en: "Collector Visit Plan", ar: "خطة زيارات المحصل" },
  subtitle: {
    en: "Today’s Riyadh stops, and the other mornings of this working week.",
    ar: "زيارات الرياض لهذا اليوم، وباقي أيام العمل في هذا الأسبوع.",
  },
  hint: {
    en: "Same list as the 10 PM email. The 13 are customers whose balance above 90 days is SAR 1,000 or more. A smaller above-90 balance is still visited, but it does not count. Nearby zones fill those 13. If the morning still has fewer than 13 visits, customers whose oldest open invoice is more than 60 days from its invoice date are added. Days are counted from the invoice date, not the due date. Someone visited or collected in the last 7 days stays off the list. Opening this page does not send the email.",
    ar: "نفس قائمة بريد العاشرة مساءً. الـ 13 هم من رصيدهم فوق 90 يوماً يبلغ 1000 ريال أو أكثر. الرصيد الأصغر فوق 90 يوماً يُزار ولا يُحسب. تُستكمل هذه الـ 13 من مناطق قريبة. إذا بقي الصباح أقل من 13 زيارة يُضاف من أقدم فاتورة مفتوحة تجاوزت 60 يوماً من تاريخ الفاتورة. الأيام تُحسب من تاريخ الفاتورة وليس من تاريخ الاستحقاق. من تمت زيارته أو تحصيله خلال آخر 7 أيام يبقى خارج القائمة. فتح هذه الصفحة لا يرسل البريد.",
  },
  week: { en: "This week", ar: "هذا الأسبوع" },
  stops: { en: "To visit", ar: "للزيارة" },
  invoices: { en: "Open invoices", ar: "الفواتير المفتوحة" },
  date: { en: "Date", ar: "التاريخ" },
  area: { en: "Area", ar: "المنطقة" },
  zone: { en: "Zone", ar: "المنطقة الجغرافية" },
  above90: { en: "Above 90", ar: "فوق 90" },
  toVisit: { en: "To visit", ar: "للزيارة" },
  code: { en: "Code", ar: "الرمز" },
  customer: { en: "Customer", ar: "العميل" },
  salesman: { en: "Salesman", ar: "المندوب" },
  lastVisit: { en: "Last visit", ar: "آخر زيارة" },
  lastCollection: { en: "Last collection", ar: "آخر تحصيل" },
  outstanding: { en: "Outstanding", ar: "المستحق" },
  reason: { en: "Why", ar: "السبب" },
  invoice: { en: "Invoice", ar: "الفاتورة" },
  invoiceDate: { en: "Invoice date", ar: "تاريخ الفاتورة" },
  days: { en: "Days from invoice", ar: "أيام من الفاتورة" },
  amount: { en: "Amount", ar: "المبلغ" },
  map: { en: "Map", ar: "الخريطة" },
  far: { en: "Far pin", ar: "موقع بعيد" },
  added: { en: "Above 90 from another area", ar: "فوق 90 من منطقة أخرى" },
  addedOver60: { en: "Above 60, morning was short", ar: "فوق 60 لأن الزيارات أقل من 13" },
  priority: { en: "Above 90", ar: "فوق 90 يوماً" },
  total: { en: "Total", ar: "الإجمالي" },
  notConsidered: { en: "Not considered", ar: "غير مدرج" },
  notConsideredAbove60: { en: "Above 60", ar: "فوق 60" },
  notConsideredAbove90: { en: "Above 90", ar: "فوق 90" },
  notConsideredHint: {
    en: "Riyadh customers above 60 or above 90 days who are not on any morning this week. Someone added because a morning was short of 13 is not counted here.",
    ar: "عملاء الرياض فوق 60 أو فوق 90 يوماً غير الموجودين في أي صباح هذا الأسبوع. من أُضيف لأن الصباح كان أقل من 13 لا يُحسب هنا.",
  },
  refresh: { en: "Refresh", ar: "تحديث" },
  loading: { en: "Loading the plan…", ar: "جاري تحميل الخطة…" },
  empty: { en: "No stops for this morning.", ar: "لا زيارات لهذا الصباح." },
  signIn: { en: "Please sign in again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  accessDenied: { en: "You do not have access to the collector visit plan.", ar: "ليست لديك صلاحية خطة زيارات المحصل." },
  back: { en: "Management", ar: "الإدارة" },
  collections: { en: "Payment Collections", ar: "التحصيلات" },
  asOf: { en: "Outstanding file", ar: "ملف المستحقات" },
  shown: { en: "shown", ar: "معروض" },
  weekPlan: { en: "This week’s plan", ar: "خطة هذا الأسبوع" },
  planVsVisits: { en: "Plan vs visits", ar: "الخطة مقابل الزيارات" },
  actualHint: {
    en: "Pick a day to compare the planned stops with the collector’s visits. Planned and visited, missed, and visited without a plan use the same rules as the 10 PM email. Far visits are listed separately and are not counted. Today’s unvisited stops stay as not visited yet. A later day shows the plan only. Opening this page does not send the email.",
    ar: "اختر يوماً لمقارنة الزيارات المخططة بزيارات المحصل. المخطط وزار، والفائت، والزيارة بلا خطة تستخدم نفس قواعد بريد العاشرة مساءً. الزيارات البعيدة تُعرض وحدها ولا تُحسب. زيارات اليوم التي لم تتم تبقى «لم تُزر بعد». اليوم اللاحق يعرض الخطة فقط. فتح هذه الصفحة لا يرسل البريد.",
  },
  planned: { en: "Planned", ar: "مخطط" },
  visited: { en: "Visited", ar: "تمت الزيارة" },
  missed: { en: "Missed", ar: "فائت" },
  pending: { en: "Not visited yet", ar: "لم تُزر بعد" },
  unplanned: { en: "Without a plan", ar: "بلا خطة" },
  farVisits: { en: "Far", ar: "بعيد" },
  timeOnField: { en: "Time on field", ar: "الوقت في الميدان" },
  collected: { en: "Visited collected", ar: "تحصيل الزيارات" },
  farCollected: { en: "Far collected", ar: "تحصيل بعيد" },
  status: { en: "Day", ar: "اليوم" },
  statusPast: { en: "Finished", ar: "منتهٍ" },
  statusToday: { en: "Today", ar: "اليوم" },
  statusUpcoming: { en: "Upcoming", ar: "قادم" },
  plannedVisited: { en: "Planned and visited", ar: "مخطط وتمت الزيارة" },
  visitedUnplanned: { en: "Visited without a plan", ar: "زيارة بلا خطة" },
  farNotCounted: { en: "Far visits (not counted)", ar: "زيارات بعيدة (غير محسوبة)" },
  time: { en: "Time", ar: "الوقت" },
  outcome: { en: "Outcome", ar: "النتيجة" },
  distance: { en: "Distance", ar: "المسافة" },
  onPlan: { en: "On the plan", ar: "في الخطة" },
  yes: { en: "Yes", ar: "نعم" },
  no: { en: "No", ar: "لا" },
  none: { en: "None.", ar: "لا يوجد." },
  loadingActual: { en: "Loading plan versus visits…", ar: "جاري تحميل الخطة مقابل الزيارات…" },
  sentPlan: { en: "Planned list sent at 10 PM.", ar: "قائمة الخطة المرسلة الساعة 10 مساءً." },
  rebuiltPlan: { en: "Planned list rebuilt, leaving out that day’s visits.", ar: "أُعيد بناء قائمة الخطة مع استبعاد زيارات ذلك اليوم." },
  weekPlanSource: { en: "Planned list from this week’s plan.", ar: "قائمة الخطة من خطة هذا الأسبوع." },
};

const WEEK_KEYS = ["date", "area", "zone", "above90", "toVisit"];
const STOP_KEYS = ["code", "customer", "area", "salesman", "lastVisit", "lastCollection", "outstanding", "above90", "reason"];
const INVOICE_KEYS = ["code", "customer", "invoice", "invoiceDate", "days", "amount"];
const ACTUAL_DAY_KEYS = ["date", "area", "status", "planned", "visited", "missed", "pending", "unplanned", "far", "timeOnField", "collected", "farCollected"];
const VISITED_KEYS = ["code", "customer", "area", "outstanding", "above90", "time", "outcome", "amount"];
const MISSED_KEYS = ["code", "customer", "area", "outstanding", "above90", "lastVisit"];
const UNPLANNED_KEYS = ["code", "customer", "area", "time", "outcome", "amount"];
const FAR_KEYS = ["code", "customer", "area", "distance", "time", "outcome", "amount", "onPlan"];

function formatAmount(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatTimeOnFieldTotal(minutes) {
  const total = Number(minutes) || 0;
  if (total <= 0) return "0h";
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours <= 0) return `${mins}m`;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatDay(value, language) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA" : "en-GB", {
    timeZone: "Asia/Riyadh",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

function mapHref(stop) {
  if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) return "";
  return `https://maps.google.com/?q=${stop.lat},${stop.lng}`;
}

export default function CollectorVisitPlanPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const { loading: accessLoading, signedIn } = useModuleAccess();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [view, setView] = useState("plan");
  const [actual, setActual] = useState(null);
  const [actualDate, setActualDate] = useState("");
  const [actualLoading, setActualLoading] = useState(false);
  const [actualError, setActualError] = useState("");

  const loadPlan = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) throw new Error("SIGN_IN");
      const response = await fetch("/api/collector-visit-plan", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("SIGN_IN");
      if (response.status === 403) throw new Error("DENIED");
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load the plan.");
      }
      setPlan(payload);
      setSelectedDate(payload.visitDate || payload.week?.[0]?.date || "");
    } catch (err) {
      setPlan(null);
      setError(err.message || "Unable to load the plan.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadActual = useCallback(async (date = "") => {
    setActualLoading(true);
    setActualError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) throw new Error("SIGN_IN");
      const query = date ? `?date=${encodeURIComponent(date)}` : "";
      const response = await fetch(`/api/collector-visit-plan/actual${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("SIGN_IN");
      if (response.status === 403) throw new Error("DENIED");
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load plan versus visits.");
      }
      setActual(payload);
      setActualDate(payload.reportDate || "");
    } catch (err) {
      setActual(null);
      setActualError(err.message || "Unable to load plan versus visits.");
    } finally {
      setActualLoading(false);
    }
  }, []);

  useEffect(() => {
    if (accessLoading) return;
    // Depend on signedIn only — not the whole `access` object. Auth token refresh
    // rebuilds module access and was re-fetching the plan in a loop (page keeps flashing).
    if (signedIn) {
      void loadPlan();
      return;
    }
    if (signedIn === false) {
      setLoading(false);
      setError("SIGN_IN");
    }
  }, [accessLoading, loadPlan, signedIn]);

  useEffect(() => {
    if (accessLoading || !signedIn || view !== "actual" || actual) return;
    void loadActual("");
  }, [accessLoading, actual, loadActual, signedIn, view]);

  const week = plan?.week || [];
  const selected = week.find((day) => day.date === selectedDate) || week[0] || null;
  const stops = selected?.stops || [];

  const weekRows = useMemo(() => week.map((day) => ({
    ...day,
    dateLabel: formatDay(day.date, language),
    above90: day.assigned,
    toVisit: day.due,
  })), [week, language]);

  const stopRows = useMemo(() => stops.map((stop) => ({
    ...stop,
    customer: stop.name,
    outstanding: stop.total,
    reason: stop.addedReason === "over60" ? "over60" : (stop.added ? "added" : "above90"),
    reasonLabel: stop.addedReason === "over60" ? t("addedOver60") : (stop.added ? t("added") : t("priority")),
    lastVisitLabel: stop.lastVisit || "—",
    lastCollectionLabel: stop.lastCollection || "—",
  })), [stops, t]);

  const weekValue = useCallback((row, key) => {
    if (key === "date") return row.dateLabel || row.date;
    if (key === "above90" || key === "toVisit" || key === "zone") return String(row[key] ?? "");
    return String(row[key] || "");
  }, []);
  const stopValue = useCallback((row, key) => {
    if (key === "outstanding" || key === "above90") return formatAmount(row[key]);
    if (key === "reason") return row.reasonLabel;
    if (key === "lastVisit") return row.lastVisitLabel;
    if (key === "lastCollection") return row.lastCollectionLabel;
    return String(row[key] || "");
  }, []);

  const weekFilters = useBiExcelFilters(weekRows, WEEK_KEYS, weekValue);
  const stopFilters = useBiExcelFilters(stopRows, STOP_KEYS, stopValue);

  const invoiceRows = useMemo(() => stopFilters.visibleRows.flatMap((stop) => (
    (stop.invoices || []).map((invoice) => ({
      code: stop.code,
      customer: stop.name,
      invoice: invoice.refNo,
      invoiceDate: invoice.invoiceDate,
      days: invoice.overdueDays,
      amount: invoice.pending,
    }))
  )), [stopFilters.visibleRows]);
  const invoiceValue = useCallback((row, key) => {
    if (key === "amount" || key === "days") return String(row[key] ?? "");
    return String(row[key] || "");
  }, []);
  const invoiceFilters = useBiExcelFilters(invoiceRows, INVOICE_KEYS, invoiceValue);

  const weekTotals = useMemo(() => weekFilters.visibleRows.reduce((totals, row) => ({
    count: totals.count + 1,
    above90: totals.above90 + Number(row.above90 || row.assigned || 0),
    toVisit: totals.toVisit + Number(row.toVisit || row.due || 0),
  }), { count: 0, above90: 0, toVisit: 0 }), [weekFilters.visibleRows]);
  const stopTotals = useMemo(() => stopFilters.visibleRows.reduce((totals, row) => ({
    count: totals.count + 1,
    outstanding: totals.outstanding + Number(row.total || 0),
    above90: totals.above90 + Number(row.over90 || 0),
  }), { count: 0, outstanding: 0, above90: 0 }), [stopFilters.visibleRows]);
  const invoiceTotal = useMemo(
    () => invoiceFilters.visibleRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [invoiceFilters.visibleRows],
  );

  const statusLabel = useCallback((status) => {
    if (status === "today") return t("statusToday");
    if (status === "upcoming") return t("statusUpcoming");
    return t("statusPast");
  }, [t]);
  const actualDayRows = useMemo(() => (actual?.days || []).map((day) => ({
    ...day,
    dateLabel: formatDay(day.date, language),
    statusLabel: statusLabel(day.status),
  })), [actual, language, statusLabel]);
  const actualDayValue = useCallback((row, key) => {
    if (key === "date") return row.dateLabel || row.date;
    if (key === "status") return row.statusLabel || "";
    if (key === "collected" || key === "farCollected") return formatAmount(row[key]);
    if (key === "timeOnField") return row.timeOnField || "";
    return String(row[key] ?? "");
  }, []);
  const actualDayFilters = useBiExcelFilters(actualDayRows, ACTUAL_DAY_KEYS, actualDayValue);

  const detail = actual?.detail || null;
  const visitedRows = useMemo(() => (detail?.visited || []).map((stop) => ({
    ...stop,
    customer: stop.name,
    outstanding: stop.total,
  })), [detail]);
  const missedRows = useMemo(() => (detail?.missed || []).map((stop) => ({
    ...stop,
    customer: stop.name,
    outstanding: stop.total,
    lastVisitLabel: stop.lastVisit || "—",
  })), [detail]);
  const pendingRows = useMemo(() => (detail?.pending || []).map((stop) => ({
    ...stop,
    customer: stop.name,
    outstanding: stop.total,
    lastVisitLabel: stop.lastVisit || "—",
  })), [detail]);
  const unplannedRows = useMemo(() => (detail?.unplanned || []).map((stop) => ({
    ...stop,
    customer: stop.name,
  })), [detail]);
  const farRows = useMemo(() => (detail?.far || []).map((stop) => ({
    ...stop,
    customer: stop.name,
    onPlanLabel: stop.planned ? t("yes") : t("no"),
  })), [detail, t]);

  const visitValue = useCallback((row, key) => {
    if (key === "outstanding" || key === "above90" || key === "amount") return formatAmount(row[key]);
    if (key === "customer") return row.customer || row.name || "";
    if (key === "lastVisit") return row.lastVisitLabel || row.lastVisit || "";
    if (key === "onPlan") return row.onPlanLabel || "";
    return String(row[key] || "");
  }, []);
  const visitedFilters = useBiExcelFilters(visitedRows, VISITED_KEYS, visitValue);
  const missedFilters = useBiExcelFilters(missedRows, MISSED_KEYS, visitValue);
  const pendingFilters = useBiExcelFilters(pendingRows, MISSED_KEYS, visitValue);
  const unplannedFilters = useBiExcelFilters(unplannedRows, UNPLANNED_KEYS, visitValue);
  const farFilters = useBiExcelFilters(farRows, FAR_KEYS, visitValue);

  const actualDayTotals = useMemo(() => actualDayFilters.visibleRows.reduce((totals, row) => ({
    count: totals.count + 1,
    planned: totals.planned + Number(row.planned || 0),
    visited: totals.visited + Number(row.visited || 0),
    missed: totals.missed + Number(row.missed || 0),
    pending: totals.pending + Number(row.pending || 0),
    unplanned: totals.unplanned + Number(row.unplanned || 0),
    far: totals.far + Number(row.far || 0),
    timeOnFieldMinutes: totals.timeOnFieldMinutes + (row.status === "upcoming" ? 0 : Number(row.timeOnFieldMinutes || 0)),
    collected: totals.collected + Number(row.collected || 0),
    farCollected: totals.farCollected + Number(row.farCollected || 0),
  }), { count: 0, planned: 0, visited: 0, missed: 0, pending: 0, unplanned: 0, far: 0, timeOnFieldMinutes: 0, collected: 0, farCollected: 0 }), [actualDayFilters.visibleRows]);
  const visitedCollected = useMemo(
    () => visitedFilters.visibleRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [visitedFilters.visibleRows],
  );
  const unplannedCollected = useMemo(
    () => unplannedFilters.visibleRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [unplannedFilters.visibleRows],
  );
  const farCollected = useMemo(
    () => farFilters.visibleRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [farFilters.visibleRows],
  );

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Collector visit plan unavailable"
        message="Supabase credentials are required for this plan."
      />
    );
  }

  const denied = error === "DENIED";
  const signedOut = error === "SIGN_IN";
  const showPlan = !loading && !denied && !signedOut && plan;

  return (
    <MorningAttendanceGate requireMorningAttendance={false}>
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <div className="moduleHeader">
            <div>
              <p className="moduleEyebrow">MADIBA SFA</p>
              <h1>{t("title")}</h1>
              <p className="moduleSubtitle">{t("subtitle")}</p>
            </div>
            <div className="moduleHeaderMeta">
              <AppLanguageSwitch language={language} setLanguage={setLanguage} />
              <Link href="/management/payment-collections" className="moduleBackLink">{t("collections")}</Link>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          {denied || signedOut ? (
            <p className="moduleHint">{signedOut ? t("signIn") : t("accessDenied")}</p>
          ) : (
            <section className="moduleSection">
              <div className="moduleSectionHeader">
                <h2>
                  {view === "actual"
                    ? (actualDate ? formatDay(actualDate, language) : t("planVsVisits"))
                    : (selected ? formatDay(selected.date, language) : t("title"))}
                </h2>
                <span>
                  {view === "actual" ? t("planVsVisits") : (selected?.area || "")}
                  {view === "plan" && plan?.outstandingAsOf ? ` · ${t("asOf")} ${plan.outstandingAsOf}` : ""}
                </span>
              </div>
              <div className="moduleHint" style={{ marginBottom: "12px" }}>{view === "actual" ? t("actualHint") : t("hint")}</div>
              <div className="moduleFilterRow" style={{ marginBottom: "12px" }}>
                <button
                  type="button"
                  className="moduleInlineButton"
                  aria-pressed={view === "plan"}
                  onClick={() => setView("plan")}
                >
                  {t("weekPlan")}
                </button>
                <button
                  type="button"
                  className="moduleInlineButton"
                  aria-pressed={view === "actual"}
                  onClick={() => setView("actual")}
                >
                  {t("planVsVisits")}
                </button>
                <button
                  type="button"
                  className="moduleInlineButton"
                  onClick={() => (view === "actual" ? void loadActual(actualDate) : void loadPlan())}
                  disabled={view === "actual" ? actualLoading : loading}
                >
                  {t("refresh")}
                </button>
              </div>
              {view === "plan" && loading ? <div className="moduleLoading">{t("loading")}</div> : null}
              {view === "actual" && actualLoading ? <div className="moduleLoading">{t("loadingActual")}</div> : null}
              {view === "plan" && error && !denied && !signedOut ? <div className="moduleHint">{error}</div> : null}
              {view === "actual" && actualError && actualError !== "DENIED" && actualError !== "SIGN_IN" ? <div className="moduleHint">{actualError}</div> : null}

              {view === "plan" && showPlan && weekRows.length > 0 ? (
                <>
                  <ExportableTable filename="collector-visit-plan-week" sheetName="Week" className="moduleTableWrap">
                    <table className="moduleTable moduleBiTable">
                      <thead>
                        <tr>
                          <BiExcelHead label={t("date")} filterKey="date" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("area")} filterKey="area" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("zone")} filterKey="zone" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} />
                          <BiExcelHead label={t("above90")} filterKey="above90" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("toVisit")} filterKey="toVisit" options={weekFilters.options} filters={weekFilters.filters} onChange={weekFilters.setFilter} className="moduleBiTotalCol" />
                        </tr>
                      </thead>
                      <tbody>
                        {weekFilters.visibleRows.map((day) => (
                          <tr
                            key={day.date}
                            onClick={() => setSelectedDate(day.date)}
                            style={{ cursor: "pointer" }}
                          >
                            <td data-label={t("date")} className={day.date === selected?.date ? "moduleBiMonthCell--current" : ""}>
                              {day.dateLabel}
                            </td>
                            <td data-label={t("area")}>{day.area || "—"}</td>
                            <td data-label={t("zone")}>{day.zone ?? "—"}</td>
                            <td data-label={t("above90")} className="moduleBiTotalCol">{day.assigned}</td>
                            <td data-label={t("toVisit")} className="moduleBiTotalCol">{day.due}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="modulePendingOrdersTotalRow">
                          <td colSpan={3}><strong>{t("total")} · {weekTotals.count}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{weekTotals.above90}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{weekTotals.toVisit}</strong></td>
                        </tr>
                        <tr className="modulePendingOrdersTotalRow">
                          <td data-label={t("notConsidered")}><strong>{t("notConsidered")}</strong></td>
                          <td data-label={t("notConsideredAbove60")}>
                            {t("notConsideredAbove60")}: {Number(plan?.notConsideredAbove60 || 0)}
                          </td>
                          <td data-label={t("notConsideredAbove90")}>
                            {t("notConsideredAbove90")}: {Number(plan?.notConsideredAbove90 || 0)}
                          </td>
                          <td className="moduleBiTotalCol"><strong>{Number(plan?.notConsideredAbove90 || 0)}</strong></td>
                          <td className="moduleBiTotalCol">—</td>
                        </tr>
                      </tfoot>
                    </table>
                  </ExportableTable>
                  <p className="moduleHint" style={{ marginTop: "8px" }}>{t("notConsideredHint")}</p>
                </>
              ) : null}

              {view === "plan" && showPlan ? (
                <>
                  <div className="moduleSectionHeader" style={{ marginTop: "18px" }}>
                    <h2>{t("stops")}</h2>
                    <span>{stopFilters.visibleRows.length} {t("shown")} / {stops.length}</span>
                  </div>
                  {stops.length === 0 ? <div className="moduleHint">{t("empty")}</div> : (
                    <ExportableTable filename="collector-visit-plan" sheetName="Stops" className="moduleTableWrap">
                      <table className="moduleTable moduleBiTable">
                        <thead>
                          <tr>
                            <BiExcelHead label={t("code")} filterKey="code" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("customer")} filterKey="customer" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("area")} filterKey="area" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("salesman")} filterKey="salesman" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("lastVisit")} filterKey="lastVisit" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("lastCollection")} filterKey="lastCollection" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                            <BiExcelHead label={t("outstanding")} filterKey="outstanding" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} className="moduleBiTotalCol" />
                            <BiExcelHead label={t("above90")} filterKey="above90" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} className="moduleBiTotalCol" />
                            <BiExcelHead label={t("reason")} filterKey="reason" options={stopFilters.options} filters={stopFilters.filters} onChange={stopFilters.setFilter} />
                          </tr>
                        </thead>
                        <tbody>
                          {stopFilters.visibleRows.map((stop) => {
                            const href = mapHref(stop);
                            return (
                              <tr key={stop.code}>
                                <td data-label={t("code")}>
                                  {href ? <a href={href} target="_blank" rel="noreferrer">{stop.code}</a> : stop.code}
                                  {stop.far ? ` · ${t("far")}` : ""}
                                </td>
                                <td data-label={t("customer")}>{stop.name || "—"}</td>
                                <td data-label={t("area")}>{stop.area || stop.city || "—"}</td>
                                <td data-label={t("salesman")}>{stop.salesman || "—"}</td>
                                <td data-label={t("lastVisit")}>{stop.lastVisitLabel}</td>
                                <td data-label={t("lastCollection")}>{stop.lastCollectionLabel}</td>
                                <td data-label={t("outstanding")} className="moduleBiTotalCol">{formatAmount(stop.total)}</td>
                                <td data-label={t("above90")} className="moduleBiTotalCol">{formatAmount(stop.over90)}</td>
                                <td data-label={t("reason")} className={stop.added ? "moduleBiMonthCell--current" : ""}>{stop.reasonLabel}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="modulePendingOrdersTotalRow">
                            <td colSpan={6}><strong>{t("total")} · {stopTotals.count}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(stopTotals.outstanding)}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(stopTotals.above90)}</strong></td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </ExportableTable>
                  )}

                  <div className="moduleSectionHeader" style={{ marginTop: "18px" }}>
                    <h2>{t("invoices")}</h2>
                    <span>{invoiceFilters.visibleRows.length}</span>
                  </div>
                  {invoiceRows.length > 0 ? (
                    <ExportableTable filename="collector-visit-plan-invoices" sheetName="Invoices" className="moduleTableWrap">
                      <table className="moduleTable moduleBiTable">
                        <thead>
                          <tr>
                            <BiExcelHead label={t("code")} filterKey="code" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("customer")} filterKey="customer" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("invoice")} filterKey="invoice" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("invoiceDate")} filterKey="invoiceDate" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("days")} filterKey="days" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} />
                            <BiExcelHead label={t("amount")} filterKey="amount" options={invoiceFilters.options} filters={invoiceFilters.filters} onChange={invoiceFilters.setFilter} className="moduleBiTotalCol" />
                          </tr>
                        </thead>
                        <tbody>
                          {invoiceFilters.visibleRows.map((row) => (
                            <tr key={`${row.code}-${row.invoice}`}>
                              <td data-label={t("code")}>{row.code}</td>
                              <td data-label={t("customer")}>{row.customer || "—"}</td>
                              <td data-label={t("invoice")}>{row.invoice || "—"}</td>
                              <td data-label={t("invoiceDate")}>{row.invoiceDate || "—"}</td>
                              <td data-label={t("days")}>{row.days}</td>
                              <td data-label={t("amount")} className="moduleBiTotalCol">{formatAmount(row.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="modulePendingOrdersTotalRow">
                            <td colSpan={5}><strong>{t("total")}</strong></td>
                            <td className="moduleBiTotalCol"><strong>{formatAmount(invoiceTotal)}</strong></td>
                          </tr>
                        </tfoot>
                      </table>
                    </ExportableTable>
                  ) : null}
                </>
              ) : null}

              {view === "actual" && !actualLoading && actual ? (
                <>
                  <ExportableTable filename="collector-plan-vs-visits-days" sheetName="Days" className="moduleTableWrap">
                    <table className="moduleTable moduleBiTable">
                      <thead>
                        <tr>
                          <BiExcelHead label={t("date")} filterKey="date" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} />
                          <BiExcelHead label={t("area")} filterKey="area" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} />
                          <BiExcelHead label={t("status")} filterKey="status" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} />
                          <BiExcelHead label={t("planned")} filterKey="planned" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("visited")} filterKey="visited" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("missed")} filterKey="missed" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("pending")} filterKey="pending" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("unplanned")} filterKey="unplanned" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("farVisits")} filterKey="far" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("timeOnField")} filterKey="timeOnField" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("collected")} filterKey="collected" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                          <BiExcelHead label={t("farCollected")} filterKey="farCollected" options={actualDayFilters.options} filters={actualDayFilters.filters} onChange={actualDayFilters.setFilter} className="moduleBiTotalCol" />
                        </tr>
                      </thead>
                      <tbody>
                        {actualDayFilters.visibleRows.map((day) => (
                          <tr key={day.date} onClick={() => { setActualDate(day.date); void loadActual(day.date); }} style={{ cursor: "pointer" }}>
                            <td data-label={t("date")} className={day.date === actualDate ? "moduleBiMonthCell--current" : ""}>{day.dateLabel}</td>
                            <td data-label={t("area")}>{day.area || "—"}</td>
                            <td data-label={t("status")}>{day.statusLabel}</td>
                            <td data-label={t("planned")} className="moduleBiTotalCol">{day.planned}</td>
                            <td data-label={t("visited")} className="moduleBiTotalCol moduleBiMonthCell--up">{day.visited}</td>
                            <td data-label={t("missed")} className="moduleBiTotalCol moduleBiMonthCell--down">{day.status === "past" ? day.missed : "—"}</td>
                            <td data-label={t("pending")} className="moduleBiTotalCol">{day.status === "past" ? "—" : day.pending}</td>
                            <td data-label={t("unplanned")} className="moduleBiTotalCol moduleBiMonthCell--current">{day.unplanned}</td>
                            <td data-label={t("farVisits")} className="moduleBiTotalCol">{day.far}</td>
                            <td data-label={t("timeOnField")} className="moduleBiTotalCol">{day.timeOnField || "—"}</td>
                            <td data-label={t("collected")} className="moduleBiTotalCol moduleBiMonthCell--up">{formatAmount(day.collected)}</td>
                            <td data-label={t("farCollected")} className="moduleBiTotalCol moduleBiMonthCell--current">{formatAmount(day.farCollected)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="modulePendingOrdersTotalRow">
                          <td colSpan={3}><strong>{t("total")} · {actualDayTotals.count}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.planned}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.visited}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.missed}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.pending}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.unplanned}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{actualDayTotals.far}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{formatTimeOnFieldTotal(actualDayTotals.timeOnFieldMinutes)}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{formatAmount(actualDayTotals.collected)}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{formatAmount(actualDayTotals.farCollected)}</strong></td>
                        </tr>
                      </tfoot>
                    </table>
                  </ExportableTable>

                  {detail ? (
                    <>
                      <div className="moduleSectionHeader" style={{ marginTop: "18px" }}>
                        <h2>{formatDay(detail.date, language)}</h2>
                        <span>
                          {[detail.zone ? `${t("zone")} ${detail.zone}` : "", detail.area || ""].filter(Boolean).join(" · ")}
                          {" · "}
                          {detail.source === "sent" ? t("sentPlan") : (detail.source === "week" ? t("weekPlanSource") : t("rebuiltPlan"))}
                        </span>
                      </div>

                      <div className="moduleSectionHeader" style={{ marginTop: "12px" }}>
                        <h2 style={{ color: "#166534" }}>{t("plannedVisited")}</h2>
                        <span>{visitedFilters.visibleRows.length}</span>
                      </div>
                      {visitedRows.length === 0 ? <div className="moduleHint">{t("none")}</div> : (
                        <ExportableTable filename="collector-plan-visited" sheetName="Visited" className="moduleTableWrap">
                          <table className="moduleTable moduleBiTable">
                            <thead>
                              <tr>
                                <BiExcelHead label={t("code")} filterKey="code" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} />
                                <BiExcelHead label={t("customer")} filterKey="customer" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} />
                                <BiExcelHead label={t("area")} filterKey="area" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} />
                                <BiExcelHead label={t("outstanding")} filterKey="outstanding" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} className="moduleBiTotalCol" />
                                <BiExcelHead label={t("above90")} filterKey="above90" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} className="moduleBiTotalCol" />
                                <BiExcelHead label={t("time")} filterKey="time" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} />
                                <BiExcelHead label={t("outcome")} filterKey="outcome" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} />
                                <BiExcelHead label={t("collected")} filterKey="amount" options={visitedFilters.options} filters={visitedFilters.filters} onChange={visitedFilters.setFilter} className="moduleBiTotalCol" />
                              </tr>
                            </thead>
                            <tbody>
                              {visitedFilters.visibleRows.map((stop) => (
                                <tr key={stop.code}>
                                  <td data-label={t("code")}>{stop.code}</td>
                                  <td data-label={t("customer")}>{stop.name || "—"}</td>
                                  <td data-label={t("area")}>{stop.area || "—"}</td>
                                  <td data-label={t("outstanding")} className="moduleBiTotalCol">{formatAmount(stop.total)}</td>
                                  <td data-label={t("above90")} className="moduleBiTotalCol">{formatAmount(stop.over90)}</td>
                                  <td data-label={t("time")}>{stop.time || "—"}</td>
                                  <td data-label={t("outcome")}>{stop.outcome || "—"}</td>
                                  <td data-label={t("collected")} className="moduleBiTotalCol moduleBiMonthCell--up">{formatAmount(stop.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="modulePendingOrdersTotalRow">
                                <td colSpan={7}><strong>{t("total")} · {visitedFilters.visibleRows.length}</strong></td>
                                <td className="moduleBiTotalCol"><strong>{formatAmount(visitedCollected)}</strong></td>
                              </tr>
                            </tfoot>
                          </table>
                        </ExportableTable>
                      )}

                      <div className="moduleSectionHeader" style={{ marginTop: "12px" }}>
                        <h2 style={{ color: detail.status === "past" ? "#b91c1c" : "var(--sfa-table-header)" }}>
                          {detail.status === "past" ? t("missed") : t("pending")}
                        </h2>
                        <span>{(detail.status === "past" ? missedFilters : pendingFilters).visibleRows.length}</span>
                      </div>
                      {(detail.status === "past" ? missedRows : pendingRows).length === 0 ? <div className="moduleHint">{t("none")}</div> : (
                        <ExportableTable filename="collector-plan-missed" sheetName="Missed" className="moduleTableWrap">
                          <table className="moduleTable moduleBiTable">
                            <thead>
                              <tr>
                                <BiExcelHead label={t("code")} filterKey="code" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} />
                                <BiExcelHead label={t("customer")} filterKey="customer" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} />
                                <BiExcelHead label={t("area")} filterKey="area" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} />
                                <BiExcelHead label={t("outstanding")} filterKey="outstanding" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} className="moduleBiTotalCol" />
                                <BiExcelHead label={t("above90")} filterKey="above90" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} className="moduleBiTotalCol" />
                                <BiExcelHead label={t("lastVisit")} filterKey="lastVisit" options={(detail.status === "past" ? missedFilters : pendingFilters).options} filters={(detail.status === "past" ? missedFilters : pendingFilters).filters} onChange={(detail.status === "past" ? missedFilters : pendingFilters).setFilter} />
                              </tr>
                            </thead>
                            <tbody>
                              {(detail.status === "past" ? missedFilters : pendingFilters).visibleRows.map((stop) => (
                                <tr key={stop.code}>
                                  <td data-label={t("code")}>{stop.code}</td>
                                  <td data-label={t("customer")}>{stop.name || "—"}</td>
                                  <td data-label={t("area")}>{stop.area || "—"}</td>
                                  <td data-label={t("outstanding")} className="moduleBiTotalCol">{formatAmount(stop.total)}</td>
                                  <td data-label={t("above90")} className="moduleBiTotalCol">{formatAmount(stop.over90)}</td>
                                  <td data-label={t("lastVisit")} className={detail.status === "past" ? "moduleBiMonthCell--down" : ""}>{stop.lastVisitLabel}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="modulePendingOrdersTotalRow">
                                <td colSpan={6}><strong>{t("total")} · {(detail.status === "past" ? missedFilters : pendingFilters).visibleRows.length}</strong></td>
                              </tr>
                            </tfoot>
                          </table>
                        </ExportableTable>
                      )}

                      <div className="moduleSectionHeader" style={{ marginTop: "12px" }}>
                        <h2 style={{ color: "#1d4ed8" }}>{t("visitedUnplanned")}</h2>
                        <span>{unplannedFilters.visibleRows.length}</span>
                      </div>
                      {unplannedRows.length === 0 ? <div className="moduleHint">{t("none")}</div> : (
                        <ExportableTable filename="collector-plan-unplanned" sheetName="Unplanned" className="moduleTableWrap">
                          <table className="moduleTable moduleBiTable">
                            <thead>
                              <tr>
                                <BiExcelHead label={t("code")} filterKey="code" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} />
                                <BiExcelHead label={t("customer")} filterKey="customer" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} />
                                <BiExcelHead label={t("area")} filterKey="area" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} />
                                <BiExcelHead label={t("time")} filterKey="time" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} />
                                <BiExcelHead label={t("outcome")} filterKey="outcome" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} />
                                <BiExcelHead label={t("collected")} filterKey="amount" options={unplannedFilters.options} filters={unplannedFilters.filters} onChange={unplannedFilters.setFilter} className="moduleBiTotalCol" />
                              </tr>
                            </thead>
                            <tbody>
                              {unplannedFilters.visibleRows.map((stop) => (
                                <tr key={stop.code}>
                                  <td data-label={t("code")}>{stop.code}</td>
                                  <td data-label={t("customer")}>{stop.name || "—"}</td>
                                  <td data-label={t("area")}>{stop.area || "—"}</td>
                                  <td data-label={t("time")}>{stop.time || "—"}</td>
                                  <td data-label={t("outcome")}>{stop.outcome || "—"}</td>
                                  <td data-label={t("collected")} className="moduleBiTotalCol moduleBiMonthCell--current">{formatAmount(stop.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="modulePendingOrdersTotalRow">
                                <td colSpan={5}><strong>{t("total")} · {unplannedFilters.visibleRows.length}</strong></td>
                                <td className="moduleBiTotalCol"><strong>{formatAmount(unplannedCollected)}</strong></td>
                              </tr>
                            </tfoot>
                          </table>
                        </ExportableTable>
                      )}

                      <div className="moduleSectionHeader" style={{ marginTop: "12px" }}>
                        <h2 style={{ color: "#b45309" }}>{t("farNotCounted")}</h2>
                        <span>{farFilters.visibleRows.length}</span>
                      </div>
                      {farRows.length === 0 ? <div className="moduleHint">{t("none")}</div> : (
                        <ExportableTable filename="collector-plan-far" sheetName="Far" className="moduleTableWrap">
                          <table className="moduleTable moduleBiTable">
                            <thead>
                              <tr>
                                <BiExcelHead label={t("code")} filterKey="code" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("customer")} filterKey="customer" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("area")} filterKey="area" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("distance")} filterKey="distance" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("time")} filterKey="time" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("outcome")} filterKey="outcome" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                                <BiExcelHead label={t("farCollected")} filterKey="amount" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} className="moduleBiTotalCol" />
                                <BiExcelHead label={t("onPlan")} filterKey="onPlan" options={farFilters.options} filters={farFilters.filters} onChange={farFilters.setFilter} />
                              </tr>
                            </thead>
                            <tbody>
                              {farFilters.visibleRows.map((stop) => (
                                <tr key={`${stop.code}-${stop.savedAt}`}>
                                  <td data-label={t("code")}>{stop.code}</td>
                                  <td data-label={t("customer")}>{stop.name || "—"}</td>
                                  <td data-label={t("area")}>{stop.area || "—"}</td>
                                  <td data-label={t("distance")}>{stop.distance || "—"}</td>
                                  <td data-label={t("time")}>{stop.time || "—"}</td>
                                  <td data-label={t("outcome")}>{stop.outcome || "—"}</td>
                                  <td data-label={t("farCollected")} className="moduleBiTotalCol">{formatAmount(stop.amount)}</td>
                                  <td data-label={t("onPlan")}>{stop.onPlanLabel}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="modulePendingOrdersTotalRow">
                                <td colSpan={6}><strong>{t("total")} · {farFilters.visibleRows.length}</strong></td>
                                <td className="moduleBiTotalCol"><strong>{formatAmount(farCollected)}</strong></td>
                                <td />
                              </tr>
                            </tfoot>
                          </table>
                        </ExportableTable>
                      )}
                    </>
                  ) : null}
                </>
              ) : null}
            </section>
          )}
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
