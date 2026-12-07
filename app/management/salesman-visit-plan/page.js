"use client";

import { isAdminRole } from "../../lib/moduleAccess.js";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import ExportableTable from "../../components/ExportableTable";
import MultiSelectDropdown from "../../components/MultiSelectDropdown";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { multiSelectMatches } from "../../lib/multiSelect";
import { fetchJsonWithTimeout, resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { usePopupMessages } from "../../hooks/usePopupMessages";

function planLabel(plan) {
  const name = String(plan?.salesmanName || "").trim();
  const code = String(plan?.salesmanCode || "").trim();
  if (name && code) return `${name} (${code})`;
  return name || code || "Unknown salesman";
}

function clampVisitLimit(value, fallback = 12) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.max(1, Math.min(50, Math.round(number)));
}

const TEXT = {
  title: { en: "Salesman Visit Plan", ar: "خطة زيارات المندوب" },
  subtitle: {
    en: "Scheduled appointments (today or earlier) list first — not system suggestions. System picks prefer customers not visited for at least 7 days. Mix: 70% sales / 30% collection. Customers with outstanding >60 days are collection-only.",
    ar: "المواعيد المجدولة (اليوم أو قبلها) تظهر أولاً — وليست اقتراحات النظام. اقتراحات النظام تفضّل العملاء غير المزارين منذ 7 أيام على الأقل. المزيج: 70% مبيعات / 30% تحصيل. العملاء الذين لديهم مستحقات أكثر من 60 يوماً للتحصيل فقط.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading saved visit plan...", ar: "جاري تحميل خطة الزيارة المحفوظة..." },
  refresh: { en: "Refresh", ar: "تحديث" },
  salesman: { en: "Salesman", ar: "المندوب" },
  allSalesmen: { en: "All salesmen", ar: "كل المندوبين" },
  visitsPerSalesman: { en: "Visits per salesman", ar: "زيارات لكل مندوب" },
  visitsPerSalesmanHint: {
    en: "Changing this number rebuilds the snapshot automatically.",
    ar: "تغيير هذا الرقم يعيد بناء اللقطة تلقائياً.",
  },
  previewEmail: { en: "Send email now", ar: "إرسال البريد الآن" },
  rebuildSnapshot: { en: "Rebuild midnight snapshot", ar: "إعادة بناء لقطة منتصف الليل" },
  cleanDirtyCustomers: { en: "Clean dirty customer codes", ar: "تنظيف أكواد العملاء الخاطئة" },
  cleaningDirtyCustomers: { en: "Cleaning customer master...", ar: "جاري تنظيف بيانات العملاء..." },
  cleanedDirtyCustomers: {
    en: "Removed dirty duplicate customer codes, remapped sales, and rebuilt BI.",
    ar: "تم حذف أكواد العملاء المكررة الخاطئة، وإعادة ربط المبيعات، وإعادة بناء الذكاء التجاري.",
  },
  cleanedDirtyNone: {
    en: "No dirty duplicate customer codes were found in master or sales.",
    ar: "لم يتم العثور على أكواد عملاء مكررة خاطئة في البيانات الرئيسية أو المبيعات.",
  },
  cleanedDirtySalesRemapped: {
    en: "Remapped dirty codes still present in sales history and rebuilt BI.",
    ar: "تمت إعادة ربط الأكواد الخاطئة المتبقية في سجل المبيعات وإعادة بناء الذكاء التجاري.",
  },
  rebuilding: { en: "Rebuilding for new visit limit...", ar: "جاري إعادة البناء لحد الزيارات الجديد..." },
  rebuildQueued: {
    en: "Rebuild started in the background. Waiting for the new snapshot...",
    ar: "بدأت إعادة البناء في الخلفية. بانتظار اللقطة الجديدة...",
  },
  rebuildFailed: {
    en: "Snapshot rebuild failed. Try again, or wait for the midnight job.",
    ar: "فشلت إعادة بناء اللقطة. أعد المحاولة، أو انتظر مهمة منتصف الليل.",
  },
  rebuilt: { en: "Midnight snapshot rebuilt and saved.", ar: "تم إعادة بناء لقطة منتصف الليل وحفظها." },
  sending: { en: "Sending...", ar: "جاري الإرسال..." },
  accessDenied: {
    en: "You do not have access to salesman visit plans.",
    ar: "ليس لديك صلاحية لخطط زيارات المندوبين.",
  },
  previewBanner: {
    en: "Visit-plan email is paused until the list is finalized. Plans are still built/saved for this page — cron and salesman mail stay off.",
    ar: "بريد خطة الزيارة متوقف حتى اعتماد القائمة. الخطط ما زالت تُبنى وتُحفظ لهذه الصفحة — الكرون وبريد المندوبين متوقفان.",
  },
  builtAt: { en: "Built at", ar: "بُنيت في" },
  notReady: {
    en: "Tonight's visit plan is not ready yet. It is built automatically at midnight KSA.",
    ar: "خطة زيارة الليلة غير جاهزة بعد. تُبنى تلقائياً عند منتصف الليل بتوقيت السعودية.",
  },
  flags: { en: "Feature flags", ar: "أعلام الميزة" },
  salesmanAccess: { en: "Salesman page access", ar: "وصول صفحة المندوب" },
  emailEnabled: { en: "Visit-plan email", ar: "بريد خطة الزيارة" },
  sendToUsers: { en: "Send to salesmen", ar: "إرسال للمندوبين" },
  on: { en: "On", ar: "مفعل" },
  off: { en: "Off", ar: "متوقف" },
  noPlans: { en: "No visit plans for the selected salesman.", ar: "لا توجد خطط زيارة للمندوب المحدد." },
  rank: { en: "#", ar: "#" },
  customer: { en: "Customer", ar: "العميل" },
  cityArea: { en: "City / Area", ar: "المدينة / المنطقة" },
  focus: { en: "Focus", ar: "التركيز" },
  source: { en: "Source", ar: "المصدر" },
  sourceAppointment: { en: "Scheduled appointment", ar: "موعد مجدول" },
  sourceSystem: { en: "System suggested", ar: "اقتراح النظام" },
  combined: { en: "Combined", ar: "المشترك" },
  salesProb: { en: "Sales", ar: "المبيعات" },
  collectionProb: { en: "Collection", ar: "التحصيل" },
  recentSales: { en: "6M", ar: "6 أشهر" },
  recentSalesTitle: { en: "Recent 6M sales value", ar: "قيمة مبيعات آخر 6 أشهر" },
  recent30d: { en: "30d", ar: "30 يوماً" },
  recent30dTitle: { en: "Last 30 days sales value", ar: "قيمة مبيعات آخر 30 يوماً" },
  avgMonthly: { en: "Avg/mo", ar: "متوسط/شهر" },
  avgMonthlyTitle: { en: "Average monthly purchase", ar: "متوسط الشراء الشهري" },
  due: { en: "Due", ar: "المستحق" },
  bucket30: { en: "0-30", ar: "0-30" },
  bucket31to60: { en: "31-60", ar: "31-60" },
  bucket61to90: { en: "61-90", ar: "61-90" },
  bucket91to120: { en: "91-120", ar: "91-120" },
  bucket120plus: { en: ">120", ar: ">120" },
  daysSinceInvoice: { en: "Days from last invoice", ar: "أيام منذ آخر فاتورة" },
  daysSinceVisit: { en: "Days from last visit", ar: "أيام منذ آخر زيارة" },
  lastVisitDate: { en: "Last visit date by anyone", ar: "تاريخ آخر زيارة من أي أحد" },
  total: { en: "Total", ar: "الإجمالي" },
  salesFocusCount: { en: "Sales focus", ar: "تركيز المبيعات" },
  collectionFocusCount: { en: "Collection focus", ar: "تركيز التحصيل" },
  salesmen: { en: "Salesmen", ar: "المندوبون" },
  visits: { en: "Visits", ar: "الزيارات" },
  avgCombined: { en: "Avg combined", ar: "متوسط المشترك" },
  emailSent: { en: "Visit plan email sent.", ar: "تم إرسال بريد خطة الزيارة." },
  emailSkipped: {
    en: "Visit-plan email is paused. Set SALESMAN_VISIT_PLAN_EMAIL_ENABLED=true to resume.",
    ar: "بريد خطة الزيارة متوقف. عيّن SALESMAN_VISIT_PLAN_EMAIL_ENABLED=true لاستئنافه.",
  },
};

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "0";
  return number.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function formatVisitDate(value) {
  const text = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "-";
  return text;
}

function formatBuiltAt(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return text;
  return new Date(parsed).toLocaleString("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function scoreClass(label) {
  const normalized = String(label || "").trim().toLowerCase();
  if (normalized === "high") return "moduleBiMonthCell--up";
  if (normalized === "low") return "moduleBiMonthCell--down";
  if (normalized === "medium") return "moduleBiMonthCell--current";
  return "";
}

function focusClass(focus) {
  const normalized = String(focus || "").trim().toLowerCase();
  if (normalized === "both") return "moduleBiMonthCell--current";
  if (normalized === "collection") return "moduleBiMonthCell--down";
  return "moduleBiMonthCell--up";
}

function sourceClass(source) {
  const normalized = String(source || "").trim().toLowerCase();
  if (normalized === "appointment" || normalized.includes("appointment")) {
    return "moduleBiMonthCell--down";
  }
  return "moduleBiMonthCell--current";
}

function visitSourceLabel(visit, t) {
  if (visit?.source_label) return visit.source_label;
  if (visit?.plan_source === "appointment" || visit?.is_scheduled_appointment) {
    return t("sourceAppointment");
  }
  return t("sourceSystem");
}

export default function SalesmanVisitPlanPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const { access, loading: accessLoading } = useModuleAccess();
  const supabaseClient = getSupabaseClient();
  const isAdmin = isAdminRole(access?.role);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [allPlans, setAllPlans] = useState([]);
  const [accessMeta, setAccessMeta] = useState(null);
  const [salesmanFilter, setSalesmanFilter] = useState([]);
  const [visitLimit, setVisitLimit] = useState("12");
  const [snapshotVisitLimit, setSnapshotVisitLimit] = useState(null);
  const [summary, setSummary] = useState({
    salesmanCount: 0,
    visitCount: 0,
    reportDate: "",
    builtAt: "",
    missingSnapshot: false,
    rebuildStatus: null,
  });
  const builtAtRef = useRef("");
  const rebuildingRef = useRef(false);

  usePopupMessages({ error, message });

  useEffect(() => {
    builtAtRef.current = String(summary.builtAt || "").trim();
  }, [summary.builtAt]);

  const canAccess = access.canAccess("salesmanVisitPlan");

  const loadPlans = useCallback(async ({ quiet = false } = {}) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      if (!quiet) setLoading(false);
      return null;
    }

    if (!quiet) {
      setLoading(true);
      setError("");
      setMessage("");
    }

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const params = new URLSearchParams({
        limit: String(clampVisitLimit(visitLimit)),
      });

      const { response, payload: data } = await fetchJsonWithTimeout(
        `/api/admin/salesman-visit-plan?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        },
        30000,
      );

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Unable to load visit plans.");
      }
      setAllPlans(data.plans || []);
      setAccessMeta(data.access || null);
      const storedLimit = Number(data.visitLimit);
      if (Number.isFinite(storedLimit) && storedLimit > 0) {
        setSnapshotVisitLimit(clampVisitLimit(storedLimit));
      }
      setSummary({
        salesmanCount: data.salesmanCount || 0,
        visitCount: data.visitCount || 0,
        reportDate: data.reportDate || "",
        builtAt: data.builtAt || "",
        missingSnapshot: Boolean(data.missingSnapshot),
        rebuildStatus: data.rebuildStatus || null,
      });
      return data;
    } catch (err) {
      setAllPlans([]);
      if (!quiet) setError(err.message || "Unable to load visit plans.");
      return null;
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [visitLimit]);

  useEffect(() => {
    if (accessLoading) return;
    if (!canAccess) {
      setLoading(false);
      return;
    }
    loadPlans();
  }, [accessLoading, canAccess, loadPlans]);

  const salesmanOptions = useMemo(() => (
    [...allPlans]
      .map((plan) => ({
        code: plan.salesmanCode,
        label: planLabel(plan),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  ), [allPlans]);

  const plans = useMemo(() => {
    if (!salesmanFilter.length) return allPlans;
    return allPlans.filter((plan) => multiSelectMatches(salesmanFilter, String(plan.salesmanCode || "").trim(), { caseInsensitive: true }));
  }, [allPlans, salesmanFilter]);

  const totals = useMemo(() => plans.reduce((acc, plan) => {
    acc.dueAmount += Number(plan.totals?.dueAmount || 0);
    acc.recentSales += Number(plan.totals?.recentSales || 0);
    acc.visits += Number(plan.visitCount || 0);
    return acc;
  }, { dueAmount: 0, recentSales: 0, visits: 0 }), [plans]);

  const rebuildSnapshot = useCallback(async (limitOverride) => {
    const supabase = getSupabaseClient();
    if (!supabase || rebuildingRef.current) return;

    const limit = clampVisitLimit(limitOverride ?? visitLimit);
    rebuildingRef.current = true;
    setRebuilding(true);
    setError("");
    setMessage("");
    const previousBuiltAt = builtAtRef.current;
    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const { response, payload: data } = await fetchJsonWithTimeout(
        "/api/admin/salesman-visit-plan",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "rebuild",
            limit,
          }),
        },
        30000,
      );

      if (!response.ok || !data?.success) {
        const statusHint = response.status === 504 || response.status === 502
          ? "Gateway Timeout"
          : "";
        throw new Error(data?.error || statusHint || "Unable to rebuild visit plan snapshot.");
      }

      setMessage(t("rebuildQueued"));

      let done = false;
      for (let attempt = 0; attempt < 48; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        const next = await loadPlans({ quiet: true });
        const status = String(next?.rebuildStatus?.status || "").toLowerCase();
        const nextBuiltAt = String(next?.builtAt || "").trim();

        if (status === "error") {
          throw new Error(next?.rebuildStatus?.error || t("rebuildFailed"));
        }
        if (status === "done" || (nextBuiltAt && nextBuiltAt !== previousBuiltAt)) {
          done = true;
          break;
        }
      }

      if (!done) {
        throw new Error(t("rebuildFailed"));
      }
      setSnapshotVisitLimit(limit);
      setMessage(t("rebuilt"));
    } catch (err) {
      setError(err.message || "Unable to rebuild visit plan snapshot.");
    } finally {
      rebuildingRef.current = false;
      setRebuilding(false);
    }
  }, [visitLimit, loadPlans, t]);

  useEffect(() => {
    if (!isAdmin || accessLoading || !canAccess) return;
    if (snapshotVisitLimit == null) return;
    if (rebuildingRef.current || rebuilding) return;

    const raw = Number(visitLimit);
    if (!Number.isFinite(raw) || raw <= 0) return;
    const limit = clampVisitLimit(raw);
    if (limit === snapshotVisitLimit) return;

    const timer = setTimeout(() => {
      rebuildSnapshot(limit);
    }, 900);

    return () => clearTimeout(timer);
  }, [
    visitLimit,
    snapshotVisitLimit,
    isAdmin,
    accessLoading,
    canAccess,
    rebuilding,
    rebuildSnapshot,
  ]);

  async function cleanDirtyCustomers() {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setCleaning(true);
    setError("");
    setMessage("");
    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const { response, payload: data } = await fetchJsonWithTimeout(
        "/api/admin/clean-dirty-customers",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        },
        300000,
      );

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Unable to clean dirty customer codes.");
      }

      const removed = Number(data.removed || 0);
      const remappedActive = Number(data.remappedActiveSales || 0);
      const remappedRaw = Number(data.remappedSalesRaw || 0);
      const remappedAny = remappedActive > 0 || remappedRaw > 0 || Number(data.remappedSalesOrders || 0) > 0;
      const headline = removed > 0
        ? t("cleanedDirtyCustomers")
        : remappedAny
          ? t("cleanedDirtySalesRemapped")
          : t("cleanedDirtyNone");
      const detail = [
        headline,
        `Removed ${removed}.`,
        data.scannedCustomers != null ? `Scanned ${data.scannedCustomers} customers.` : "",
        data.scannedSpacedSalesCodes != null ? `Spaced sales codes: ${data.scannedSpacedSalesCodes}.` : "",
        remappedActive ? `Active sales remapped: ${remappedActive}.` : "",
        remappedRaw ? `Sales raw remapped: ${remappedRaw}.` : "",
        data.biRebuilt ? "BI cube rebuilt." : "",
      ].filter(Boolean).join(" ");
      setMessage(detail);
    } catch (err) {
      setError(err.message || "Unable to clean dirty customer codes.");
    } finally {
      setCleaning(false);
    }
  }

  async function sendPreviewEmail() {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setSending(true);
    setError("");
    setMessage("");
    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const targets = salesmanFilter.length ? salesmanFilter : [undefined];
      let anySent = false;
      for (const salesman of targets) {
        const { response, payload: data } = await fetchJsonWithTimeout(
          "/api/admin/salesman-visit-plan",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              action: "email",
              salesman,
              limit: clampVisitLimit(visitLimit),
              forcePreview: false,
            }),
          },
          120000,
        );

        if (data?.skipped && (data?.reason === "email_disabled_until_approved" || data?.reason === "email_disabled")) {
          setMessage(t("emailSkipped"));
          return;
        }
        if (!response.ok || (!data?.success && data?.failedCount)) {
          throw new Error(data?.error || "Preview email failed.");
        }
        if (!data?.skipped) anySent = true;
      }
      setMessage(anySent ? t("emailSent") : t("emailSkipped"));
    } catch (err) {
      setError(err.message || "Unable to send preview email.");
    } finally {
      setSending(false);
    }
  }

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Visit plan unavailable"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
      />
    );
  }

  if (!accessLoading && !canAccess) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <div className="moduleError">{t("accessDenied")}</div>
        </div>
      </main>
    );
  }

  return (
    <main className="modulePage" dir={dir}>
      <div className="moduleShell">
        <header className="moduleHeader">
          <div>
            <p className="moduleEyebrow">
              <Link href="/management">{t("back")}</Link>
            </p>
            <h1>{t("title")}</h1>
            <p className="moduleSubtitle">{t("subtitle")}</p>
          </div>
          <div className="moduleHeaderActions">
            <AppLanguageSwitch language={language} setLanguage={setLanguage} />
          </div>
        </header>

        <MorningAttendanceGate />

        <div className="moduleHint" role="status">
          {t("previewBanner")}
          {summary.builtAt ? (
            <>
              {" "}
              <strong>{t("builtAt")}:</strong> {formatBuiltAt(summary.builtAt)}
              {summary.reportDate ? ` (${summary.reportDate})` : ""}
            </>
          ) : null}
        </div>

        {error ? <div className="moduleError" role="alert">{error}</div> : null}
        {message ? <div className="moduleSuccess" role="status">{message}</div> : null}

        <section className="moduleFilterRow" style={{ marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <label className="moduleField">
            <span>{t("salesman")}</span>
            <MultiSelectDropdown
              label={t("salesman")}
              allLabel={t("allSalesmen")}
              language={language}
              options={salesmanOptions.map((option) => ({ value: option.code, label: option.label }))}
              selected={salesmanFilter}
              onChange={setSalesmanFilter}
            />
          </label>
          <label className="moduleField">
            <span>{t("visitsPerSalesman")}</span>
            <input
              className="moduleInput"
              type="number"
              min="1"
              max="50"
              value={visitLimit}
              disabled={rebuilding}
              onChange={(event) => setVisitLimit(event.target.value)}
              onBlur={() => {
                const next = clampVisitLimit(visitLimit);
                if (String(next) !== String(visitLimit).trim()) setVisitLimit(String(next));
              }}
            />
            {isAdmin ? <span className="moduleHint">{t("visitsPerSalesmanHint")}</span> : null}
          </label>
          <button type="button" className="moduleInlineButton" onClick={() => loadPlans()} disabled={loading || rebuilding || cleaning}>
            {loading ? t("loading") : t("refresh")}
          </button>
          {isAdmin ? (
            <>
              <button type="button" className="moduleInlineButton" onClick={sendPreviewEmail} disabled={sending || loading || rebuilding || cleaning || summary.missingSnapshot}>
                {sending ? t("sending") : t("previewEmail")}
              </button>
              <button type="button" className="moduleInlineButton" onClick={() => rebuildSnapshot()} disabled={rebuilding || loading || cleaning}>
                {rebuilding ? t("rebuilding") : t("rebuildSnapshot")}
              </button>
              <button type="button" className="moduleInlineButton" onClick={cleanDirtyCustomers} disabled={cleaning || loading || rebuilding}>
                {cleaning ? t("cleaningDirtyCustomers") : t("cleanDirtyCustomers")}
              </button>
            </>
          ) : null}
        </section>

        <section className="moduleMetricGrid">
          <article className="moduleMetricCard">
            <span>{t("salesmen")}</span>
            <strong>{salesmanFilter.length ? plans.length : summary.salesmanCount}</strong>
          </article>
          <article className="moduleMetricCard">
            <span>{t("visits")}</span>
            <strong>{totals.visits}</strong>
          </article>
          <article className="moduleMetricCard">
            <span>{t("due")}</span>
            <strong>{formatMoney(totals.dueAmount)}</strong>
          </article>
          <article className="moduleMetricCard">
            <span>{t("recentSales")}</span>
            <strong>{formatMoney(totals.recentSales)}</strong>
          </article>
        </section>

        {accessMeta ? (
          <section className="moduleSection" style={{ marginBottom: 12 }}>
            <h2>{t("flags")}</h2>
            <p className="moduleHint">
              {t("salesmanAccess")}: <strong>{accessMeta.salesmanAccessApproved ? t("on") : t("off")}</strong>
              {" · "}
              {t("emailEnabled")}: <strong>{accessMeta.emailEnabled ? t("on") : t("off")}</strong>
              {" · "}
              {t("sendToUsers")}: <strong>{accessMeta.sendToUsersEnabled ? t("on") : t("off")}</strong>
            </p>
          </section>
        ) : null}

        {loading ? <div className="moduleLoading">{t("loading")}</div> : null}

        {!loading && summary.missingSnapshot ? <div className="moduleHint">{t("notReady")}</div> : null}

        {!loading && !summary.missingSnapshot && plans.length === 0 ? <div className="moduleHint">{t("noPlans")}</div> : null}

        {!loading && plans.map((plan) => (
          <section key={plan.salesmanCode} className="moduleSection" style={{ marginTop: 16 }}>
            <div className="moduleSectionHeader">
              <h2>{planLabel(plan)}</h2>
              <span>
                {plan.visitCount} {t("visits").toLowerCase()}
                {" · "}
                {t("salesFocusCount")}: {plan.totals?.salesVisits || 0}
                {" · "}
                {t("collectionFocusCount")}: {plan.totals?.collectionVisits || 0}
                {" · "}
                {t("avgCombined")}: {plan.totals?.averageCombinedScore || 0}
                {" · "}
                {t("due")}: {formatMoney(plan.totals?.dueAmount)}
              </span>
            </div>
            <ExportableTable
              className="moduleTableWrap moduleBiTableWrap moduleVisitPlanTableWrap"
              filename={`visit-plan-${plan.salesmanCode || "salesman"}`}
            >
              <table className="moduleTable moduleBiTable moduleVisitPlanTable">
                <thead>
                  <tr>
                    <th>{t("rank")}</th>
                    <th>{t("customer")}</th>
                    <th>{t("cityArea")}</th>
                    <th>{t("daysSinceInvoice")}</th>
                    <th>{t("daysSinceVisit")}</th>
                    <th>{t("lastVisitDate")}</th>
                    <th className="moduleVisitPlanMoneyNarrow" title={t("recentSalesTitle")}>{t("recentSales")}</th>
                    <th className="moduleVisitPlanMoneyNarrow" title={t("recent30dTitle")}>{t("recent30d")}</th>
                    <th className="moduleVisitPlanMoneyNarrow" title={t("avgMonthlyTitle")}>{t("avgMonthly")}</th>
                    <th>{t("focus")}</th>
                    <th>{t("source")}</th>
                    <th>{t("combined")}</th>
                    <th>{t("salesProb")}</th>
                    <th>{t("collectionProb")}</th>
                    <th>{t("due")}</th>
                    <th>{t("bucket30")}</th>
                    <th>{t("bucket31to60")}</th>
                    <th>{t("bucket61to90")}</th>
                    <th>{t("bucket91to120")}</th>
                    <th>{t("bucket120plus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(plan.visits || []).map((visit) => (
                    <tr key={`${plan.salesmanCode}-${visit.customer_code}`}>
                      <td>{visit.rank}</td>
                      <td>
                        <Link
                          href={`/management/customer-audit?customer_code=${encodeURIComponent(visit.customer_code || "")}`}
                        >
                          <strong>{visit.customer_name || "-"}</strong>
                        </Link>
                        <div className="moduleHint">{visit.customer_code}</div>
                      </td>
                      <td>{[visit.city, visit.area].filter(Boolean).join(" / ") || "-"}</td>
                      <td>{visit.days_since_last_invoice == null ? "-" : visit.days_since_last_invoice}</td>
                      <td>{visit.days_since_last_visit == null ? "-" : visit.days_since_last_visit}</td>
                      <td>{formatVisitDate(visit.last_visit_date)}</td>
                      <td className="moduleVisitPlanMoneyNarrow">{formatMoney(visit.recent_sales_value)}</td>
                      <td className="moduleVisitPlanMoneyNarrow">{formatMoney(visit.recent_30d_sales_value)}</td>
                      <td className="moduleVisitPlanMoneyNarrow">{formatMoney(visit.average_monthly_purchase)}</td>
                      <td className={focusClass(visit.focus)}>{visit.focus}</td>
                      <td className={sourceClass(visit.plan_source || visit.source_label)}>
                        {visitSourceLabel(visit, t)}
                        {visit.scheduled_visit_date && (visit.plan_source === "appointment" || visit.is_scheduled_appointment) ? (
                          <div className="moduleHint">{visit.scheduled_visit_date}</div>
                        ) : null}
                      </td>
                      <td className={scoreClass(visit.combined_label)}>
                        {visit.combined_score} · {visit.combined_label}
                      </td>
                      <td className={scoreClass(visit.sales_label)}>
                        {visit.sales_score} · {visit.sales_label}
                      </td>
                      <td className={scoreClass(visit.collection_label)}>
                        {visit.collection_score} · {visit.collection_label}
                      </td>
                      <td>{formatMoney(visit.total_due_amount)}</td>
                      <td>{formatMoney(visit.outstanding_0_30)}</td>
                      <td>{formatMoney(visit.outstanding_30_60)}</td>
                      <td className={Number(visit.outstanding_61_90) > 0 ? "moduleBiMonthCell--down" : ""}>
                        {formatMoney(visit.outstanding_61_90)}
                      </td>
                      <td className={Number(visit.outstanding_91_120) > 0 ? "moduleBiMonthCell--down" : ""}>
                        {formatMoney(visit.outstanding_91_120)}
                      </td>
                      <td className={Number(visit.outstanding_above_120) > 0 ? "moduleBiMonthCell--down" : ""}>
                        {formatMoney(visit.outstanding_above_120)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6} className="moduleBiTotalCol"><strong>{t("total")}</strong></td>
                    <td className="moduleBiTotalCol moduleVisitPlanMoneyNarrow"><strong>{formatMoney(plan.totals?.recentSales)}</strong></td>
                    <td className="moduleBiTotalCol moduleVisitPlanMoneyNarrow"><strong>{formatMoney(plan.totals?.recent30dSales)}</strong></td>
                    <td className="moduleBiTotalCol moduleVisitPlanMoneyNarrow" />
                    <td colSpan={5} className="moduleBiTotalCol" />
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.dueAmount)}</strong></td>
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.outstanding_0_30)}</strong></td>
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.outstanding_30_60)}</strong></td>
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.outstanding_61_90)}</strong></td>
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.outstanding_91_120)}</strong></td>
                    <td className="moduleBiTotalCol"><strong>{formatMoney(plan.totals?.outstanding_above_120)}</strong></td>
                  </tr>
                </tfoot>
              </table>
            </ExportableTable>
          </section>
        ))}
      </div>
    </main>
  );
}
