"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import AccessibleHeaderLink from "../../components/AccessibleHeaderLink";
import ExportableTable from "../../components/ExportableTable";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { fetchJsonWithTimeout, resolveAuthSession, startReportSafetyTimer } from "../../lib/authSession";
import { getKsaDateString } from "../../lib/workdayActivity";
import { getSupabaseClient } from "../../lib/supabase";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { useModuleAccess } from "../../hooks/useModuleAccess";

const TEXT = {
  title: { en: "Salesman Incentive", ar: "حوافز المندوبين" },
  subtitle: {
    en: "Collection-speed incentive plus 0.5% on the sales increase over last month. Collectors are listed on the same screen.",
    ar: "حافز سرعة التحصيل بالإضافة إلى 0.5% على الزيادة في المبيعات مقارنة بالشهر الماضي. المحصلون يظهرون في نفس الشاشة.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  reports: { en: "Business Intelligence", ar: "ذكاء الأعمال" },
  kpiTargets: { en: "KPI Targets", ar: "أهداف الأداء" },
  month: { en: "Month", ar: "الشهر" },
  salesman: { en: "Salesman", ar: "المندوب" },
  person: { en: "Salesman / collector", ar: "المندوب / المحصل" },
  collector: { en: "Collector", ar: "المحصل" },
  allSalesmen: { en: "All salesmen and collectors", ar: "كل المندوبين والمحصلين" },
  loading: { en: "Calculating incentive...", ar: "جاري احتساب الحوافز..." },
  loadingSalesmen: { en: "Loading salesmen and collectors...", ar: "جاري تحميل المندوبين والمحصلين..." },
  selectSalesman: { en: "Select salesmen or collectors", ar: "اختر المندوبين أو المحصلين" },
  selectSalesmanHint: {
    en: "Select one or more salesmen or collectors and press Calculate. Choose \"All\" to calculate everyone.",
    ar: "اختر مندوباً أو محصلاً أو أكثر ثم اضغط احتساب. اختر \"الكل\" لاحتساب الجميع.",
  },
  selectedCount: { en: "people selected", ar: "أشخاص محددون" },
  searchSalesman: { en: "Search salesman or collector...", ar: "ابحث عن مندوب أو محصل..." },
  selectShown: { en: "Select shown", ar: "تحديد المعروض" },
  clearSelection: { en: "Clear", ar: "مسح" },
  calculate: { en: "Calculate", ar: "احتساب" },
  accessDenied: {
    en: "Only admin, manager, a team head viewing their team, or a salesman viewing their own figures can open this screen.",
    ar: "هذه الشاشة متاحة فقط للأدمن أو المدير أو رئيس الفريق لعرض فريقه أو المندوب لعرض أرقامه.",
  },
  allTeam: { en: "All team", ar: "كل الفريق" },
  rules: {
    en: "Scheme: office supplies 0.25% when the invoice is collected within 35 days. Electronics and Local together keep 0.40% within 35 days and 0.20% within 60 days. Other categories: 2% within 35 days and 1% within 60 days for receipts dated on/after 1 Dec 2026 (earlier receipts keep 1% / 0.5%). Nothing after 60 days. Building material collections are not eligible and are omitted. Cash deals (RC / DC / JC invoice numbers) earn only 0.20% when cash is received within 3 days (building-material cash deals earn nothing). Plus 0.5% on the amount this month's net sales exceed the salesman's best month ever (building-material sales excluded from growth). Collection-speed days always use the invoice's last payment date (not each installment and not an average). Incentive is still credited in each receipt's month. Collections are matched by cash FIFO per customer over the full ledger, then split by category (office supplies, electronics/local, then other). The incentive base is net (ex-VAT). Zia, Asrar, TRENDYOL, and NOON are excluded from the report. Collectors use their own age slabs on the same matched receipts: 0% through 60 days, 0.50% for 61-90, 0.30% for 91-120, and 0.15% after 120. Age is the invoice age on that receipt date. The salesman on the invoice still keeps their own incentive.",
    ar: "النظام: القرطاسية 0.25% خلال 35 يوماً. الإلكترونيات والمحلي معاً 0.40% خلال 35 يوماً و0.20% خلال 60 يوماً. الفئات الأخرى: 2% خلال 35 يوماً و1% خلال 60 يوماً لإيصالات من 1 ديسمبر 2026 (الأقدم تبقى 1% / 0.5%). مواد البناء غير مؤهلة وتُستبعد. أيام سرعة التحصيل تُحسب دائماً من آخر دفعة على الفاتورة. يُحتسب الحافز بتاريخ كل إيصال. أساس الحافز صافٍ بدون ضريبة. زياد وأسرار وترينديول ونون مستبعدون. شرائح المحصل حسب عمر الفاتورة يوم التحصيل: 0% حتى 60 يوماً، 0.50% من 61 إلى 90، 0.30% من 91 إلى 120، و0.15% بعد 120. حافز المندوب على فاتورته يبقى له.",
  },
  totalIncentive: { en: "Total incentive", ar: "إجمالي الحوافز" },
  collectionIncentive: { en: "Collection incentive", ar: "حافز التحصيل" },
  growthIncentive: { en: "Growth incentive", ar: "حافز النمو" },
  collected: { en: "Cash collected", ar: "المبلغ المحصل" },
  eligibleBase: { en: "Eligible base", ar: "الأساس المستحق" },
  lateBase: { en: "Late (no incentive)", ar: "متأخر (بدون حافز)" },
  salesmenCount: { en: "Salesmen", ar: "عدد المندوبين" },
  summary: { en: "Incentive by salesman", ar: "الحوافز حسب المندوب" },
  collectorSummary: { en: "Incentive by collector", ar: "الحوافز حسب المحصل" },
  collectorsCount: { en: "Collectors", ar: "المحصلون" },
  collectorRules: {
    en: "Collector slabs use the invoice age on the receipt date: 0% for 0-60 days, 0.50% for 61-90, 0.30% for 91-120, and 0.15% after 120. Category rates are not used. A Tally receipt must match the collector's visit. The salesman still keeps their own incentive.",
    ar: "شرائح المحصل حسب عمر الفاتورة يوم الإيصال: 0% حتى 60 يوماً، 0.50% من 61 إلى 90، 0.30% من 91 إلى 120، و0.15% بعد 120. لا تُستخدم نسب الفئات. يجب أن يطابق إيصال تالي زيارة المحصل. حافز المندوب يبقى له.",
  },
  within60Base: { en: "0-60 days (no incentive)", ar: "0-60 يوم (بدون حافز)" },
  noCollectors: {
    en: "No collector collection matched a Tally receipt this month.",
    ar: "لا يوجد تحصيل لمحصل مطابق لإيصال تالي في هذا الشهر.",
  },
  invoiceSalesman: { en: "Invoice salesman", ar: "مندوب الفاتورة" },
  detail: { en: "Settled collections in this month", ar: "التحصيلات المسواة في هذا الشهر" },
  code: { en: "Code", ar: "الكود" },
  name: { en: "Name", ar: "الاسم" },
  tier: { en: "Tier", ar: "الشريحة" },
  cashDeal: { en: "Cash deal", ar: "صفقة نقدية" },
  yes: { en: "Yes", ar: "نعم" },
  thisMonthSales: { en: "This month sales", ar: "مبيعات هذا الشهر" },
  bestMonthSales: { en: "Best month ever", ar: "أفضل شهر على الإطلاق" },
  delta: { en: "Delta", ar: "الفرق" },
  customer: { en: "Customer", ar: "العميل" },
  invoice: { en: "Invoice", ar: "الفاتورة" },
  invoiceDate: { en: "Invoice date", ar: "تاريخ الفاتورة" },
  receiptDate: { en: "Receipt date", ar: "تاريخ الإيصال" },
  receiptNo: { en: "Receipt no.", ar: "رقم الإيصال" },
  days: { en: "Days", ar: "الأيام" },
  cashBase: { en: "Cash base", ar: "أساس النقدي" },
  officeBase: { en: "Office base", ar: "أساس القرطاسية" },
  electronicsBase: { en: "Electronics/Local base", ar: "أساس الإلكترونيات/المحلي" },
  otherBase: { en: "Other base", ar: "أساس الأخرى" },
  lastPaymentDate: { en: "Last payment", ar: "آخر دفعة" },
  incentive: { en: "Incentive", ar: "الحافز" },
  total: { en: "Total", ar: "الإجمالي" },
  noRows: {
    en: "No settled collections for this month yet. Upload the Tally receipt register and the sales batch first.",
    ar: "لا توجد تحصيلات مسواة لهذا الشهر. قم برفع سجل إيصالات تالي ودفعة المبيعات أولاً.",
  },
  noSalesmen: { en: "No salesman qualified in this month.", ar: "لا يوجد مندوب مستحق في هذا الشهر." },
  detailLimit: { en: "Showing the largest 500 settled rows.", ar: "يتم عرض أكبر 500 صف مسوى." },
  drillHint: {
    en: "Click any amount to see the exact invoices and receipts behind it.",
    ar: "اضغط على أي مبلغ لعرض الفواتير والإيصالات التي يتكون منها.",
  },
  showingFor: { en: "Showing", ar: "عرض" },
  clearDrill: { en: "Show all rows", ar: "عرض كل الصفوف" },
  firstMonth: { en: "First month — no growth incentive", ar: "الشهر الأول — لا يوجد حافز نمو" },
};

const DETAIL_ROW_LIMIT = 500;
const ALL_SALESMEN = "__all__";

// Kept in sync with INCENTIVE_TIER_LABELS in app/lib/salesmanIncentive.js.
const TIER_LABELS = {
  cashFast: { en: "Cash ≤3d", ar: "نقدي ≤3 أيام" },
  officeSuppliesFast: { en: "Office ≤35d", ar: "قرطاسية ≤35 يوم" },
  electronicsFast: { en: "Electronics/Local ≤35d", ar: "إلكترونيات/محلي ≤35 يوم" },
  electronicsSlow: { en: "Electronics/Local 36-60d", ar: "إلكترونيات/محلي 36-60 يوم" },
  otherFast: { en: "Other ≤35d", ar: "أخرى ≤35 يوم" },
  otherSlow: { en: "Other 36-60d", ar: "أخرى 36-60 يوم" },
  late: { en: "Late (no incentive)", ar: "متأخر (بدون حافز)" },
  within60: { en: "0-60 days", ar: "0-60 يوم" },
  days61to90: { en: "61-90 days", ar: "61-90 يوم" },
  days91to120: { en: "91-120 days", ar: "91-120 يوم" },
  over120: { en: ">120 days", ar: "أكثر من 120 يوم" },
};

const FALLBACK_TIER_KEYS = [
  "cashFast",
  "officeSuppliesFast",
  "electronicsFast",
  "electronicsSlow",
  "otherFast",
  "otherSlow",
  "late",
];

function formatRate(rate) {
  const value = Number(rate || 0) * 100;
  if (!value) return "";
  return `${Number(value.toFixed(2))}%`;
}

function currentMonthKey() {
  return getKsaDateString().slice(0, 7);
}

function formatAmount(value) {
  return Number(value || 0).toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateDisplay(iso) {
  const text = String(iso || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text || "-";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

function deltaCellClass(value) {
  if (Number(value || 0) > 0) return "moduleBiMonthCell--up";
  if (Number(value || 0) < 0) return "moduleBiMonthCell--down";
  return "";
}

/** A detail row belongs to a tier when any of its category portions landed there. */
function rowMatchesTier(row, tierKey) {
  if (row?.collector_tier) return row.collector_tier === tierKey;
  return (row.cash_tier === tierKey && row.cash_base > 0)
    || (row.office_tier === tierKey && row.office_base > 0)
    || (row.electronics_tier === tierKey && row.electronics_base > 0)
    || (row.other_tier === tierKey && row.other_base > 0);
}

function DrillCell({ amount, onOpen, title, children }) {
  if (!onOpen) {
    return (
      <>
        {formatAmount(amount)}
        {children}
      </>
    );
  }
  return (
    <>
      <button type="button" className="moduleIncentiveDrill" onClick={onOpen} title={title}>
        {formatAmount(amount)}
      </button>
      {children}
    </>
  );
}

function SalesmanMultiSelect({ options, selected, allLabel, onApply, t }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(selected);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!open) setDraft(selected);
  }, [open, selected]);

  const isAll = draft.includes(ALL_SALESMEN);
  const needle = search.trim().toUpperCase();
  const shown = needle
    ? options.filter((option) => `${option.salesman_code} ${option.salesman_name || ""} ${option.kind === "collector" ? "COLLECTOR" : ""}`.toUpperCase().includes(needle))
    : options;

  const toggle = (code) => {
    setDraft((current) => {
      const codes = current.filter((value) => value !== ALL_SALESMEN);
      return codes.includes(code) ? codes.filter((value) => value !== code) : [...codes, code];
    });
  };

  const selectShown = () => {
    setDraft((current) => {
      const codes = new Set(current.filter((value) => value !== ALL_SALESMEN));
      shown.forEach((option) => codes.add(option.salesman_code));
      return [...codes];
    });
  };

  const apply = () => {
    onApply(draft);
    setOpen(false);
  };

  const summary = selected.includes(ALL_SALESMEN)
    ? allLabel
    : selected.length === 0
      ? t("selectSalesman")
      : selected.length <= 2
        ? selected.join(", ")
        : `${selected.length} ${t("selectedCount")}`;

  return (
    <div className="moduleMultiSelect">
      <button
        type="button"
        className="moduleInput moduleMultiSelectToggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span>{summary}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="moduleMultiSelectPanel">
          <input
            className="moduleInput"
            type="search"
            value={search}
            placeholder={t("searchSalesman")}
            onChange={(event) => setSearch(event.target.value)}
          />
          <label className="moduleMultiSelectOption moduleMultiSelectOption--all">
            <input
              type="checkbox"
              checked={isAll}
              onChange={() => setDraft(isAll ? [] : [ALL_SALESMEN])}
            />
            {allLabel}
          </label>
          <div className="moduleMultiSelectList">
            {shown.map((option) => (
              <label key={option.salesman_code} className="moduleMultiSelectOption">
                <input
                  type="checkbox"
                  checked={isAll || draft.includes(option.salesman_code)}
                  onChange={() => toggle(option.salesman_code)}
                />
                {option.salesman_code}
                {option.salesman_name && option.salesman_name !== option.salesman_code
                  ? ` — ${option.salesman_name}`
                  : ""}
                {option.kind === "collector" ? ` (${t("collector")})` : ""}
              </label>
            ))}
          </div>
          <div className="moduleActionRow">
            <button type="button" className="moduleInlineButton" onClick={selectShown}>{t("selectShown")}</button>
            <button type="button" className="moduleInlineButton" onClick={() => setDraft([])}>{t("clearSelection")}</button>
            <button type="button" className="modulePrimaryButton" onClick={apply}>{t("calculate")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function SalesmanIncentivePage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const { access, loading: loadingAccess } = useModuleAccess();
  const supabaseClient = getSupabaseClient();

  const [month, setMonth] = useState(() => currentMonthKey());
  const [selectedSalesmen, setSelectedSalesmen] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [report, setReport] = useState(null);
  const [drill, setDrill] = useState(null);

  usePopupMessages({ error });

  const canAccess = access.canAccess("salesmanIncentive");

  const salesmen = useMemo(
    () => (Array.isArray(report?.salesmen) ? report.salesmen : []),
    [report],
  );
  const collectors = useMemo(
    () => (Array.isArray(report?.collectors) ? report.collectors : []),
    [report],
  );
  const showCollectors = Boolean(report?.showCollectors || collectors.length);

  const detailSource = useMemo(() => {
    const collectorOnly = !drill && salesmen.length === 0 && collectors.length > 0;
    const useCollectors = drill?.payee === "collector" || collectorOnly;
    return useCollectors
      ? (Array.isArray(report?.collectorRows) ? report.collectorRows : [])
      : (Array.isArray(report?.rows) ? report.rows : []);
  }, [collectors.length, drill, report, salesmen.length]);

  const detailRows = useMemo(() => {
    const filtered = detailSource.filter((row) => {
      if (!drill) return true;
      if (drill.salesmanCode && row.salesman_code !== drill.salesmanCode) return false;
      if (drill.tierKey && !rowMatchesTier(row, drill.tierKey)) return false;
      return true;
    });
    return filtered
      .sort((left, right) => Number(right.incentive || 0) - Number(left.incentive || 0))
      .slice(0, DETAIL_ROW_LIMIT);
  }, [detailSource, drill]);

  const totalDetailRows = useMemo(() => {
    if (!drill) return detailSource.length;
    return detailSource.filter((row) => {
      if (drill.salesmanCode && row.salesman_code !== drill.salesmanCode) return false;
      if (drill.tierKey && !rowMatchesTier(row, drill.tierKey)) return false;
      return true;
    }).length;
  }, [detailSource, drill]);

  const openDrill = useCallback((salesmanCode, tierKey, payee = "salesman") => {
    setDrill({ salesmanCode, tierKey: tierKey || "", payee });
    if (typeof document !== "undefined") {
      document.getElementById("incentive-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  useEffect(() => {
    setDrill(null);
  }, [month, selectedSalesmen]);

  const loadReport = useCallback(async ({ cancelledRef } = {}) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 12000);
      if (cancelledRef?.current) return;
      if (!session?.access_token) {
        throw new Error("Please login again.");
      }

      const params = new URLSearchParams({ month });
      if (selectedSalesmen.length) {
        selectedSalesmen.forEach((code) => params.append("salesman", code));
      } else {
        params.set("optionsOnly", "1");
      }

      const { response, payload } = await fetchJsonWithTimeout(
        `/api/salesman-incentive?${params.toString()}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } },
        120000,
      );

      if (cancelledRef?.current) return;
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load the incentive report.");
      }
      setReport(payload);
    } catch (err) {
      if (cancelledRef?.current) return;
      const message = String(err.message || "");
      if (message === "SESSION_TIMEOUT") {
        setError("Session check timed out. Please refresh the page or login again.");
      } else {
        setError(message || "Unable to load the incentive report.");
      }
      setReport(null);
    } finally {
      if (!cancelledRef?.current) setLoading(false);
    }
  }, [month, selectedSalesmen]);

  useEffect(() => {
    if (loadingAccess) return undefined;
    if (!canAccess) {
      setLoading(false);
      setReport(null);
      return undefined;
    }

    const cancelledRef = { current: false };
    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelledRef.current) return;
      setLoading(false);
      setError((current) => current || "Report load timed out. Please login and refresh the page.");
    }, 135000);

    loadReport({ cancelledRef }).finally(() => {
      stopSafetyTimer();
    });

    return () => {
      cancelledRef.current = true;
      stopSafetyTimer();
    };
  }, [canAccess, loadingAccess, loadReport]);

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Salesman incentive unavailable"
        message="This report needs Supabase credentials."
      />
    );
  }

  if (!loadingAccess && !canAccess) {
    return (
      <MorningAttendanceGate requireMorningAttendance={false}>
        <main className="modulePage" dir={dir}>
          <div className="moduleShell">
            <div className="moduleHeader">
              <div>
                <p className="moduleEyebrow">MADIBA SFA</p>
                <h1>{t("title")}</h1>
              </div>
              <div className="moduleHeaderMeta">
                <AppLanguageSwitch language={language} setLanguage={setLanguage} />
                <Link href="/management" className="moduleBackLink">{t("back")}</Link>
              </div>
            </div>
            <div className="moduleHint">{t("accessDenied")}</div>
          </div>
        </main>
      </MorningAttendanceGate>
    );
  }

  const totals = report?.totals || {};
  const collectorTotals = report?.collectorTotals || {};
  const showSalesmen = salesmen.length > 0 || !showCollectors;
  const tierKeys = Array.isArray(report?.tierKeys) && report.tierKeys.length
    ? report.tierKeys
    : FALLBACK_TIER_KEYS;
  const tierLabel = (key) => (TIER_LABELS[key] ? TIER_LABELS[key][language] || TIER_LABELS[key].en : key);
  const collectorTierKeys = Array.isArray(report?.collectorTierKeys) && report.collectorTierKeys.length
    ? report.collectorTierKeys
    : ["within60", "days61to90", "days91to120", "over120"];
  const formatCollectorRate = (rate) => {
    const value = Number(rate || 0) * 100;
    if (!value) return "0%";
    return `${value.toFixed(2)}%`;
  };
  const summaryColumnCount = tierKeys.length + 7;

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
              <AccessibleHeaderLink moduleKey="businessDashboard" href="/management/business-dashboard" className="moduleBackLink">
                {t("reports")}
              </AccessibleHeaderLink>
              <AccessibleHeaderLink moduleKey="kpiTargets" href="/management/kpi-targets" className="moduleBackLink">
                {t("kpiTargets")}
              </AccessibleHeaderLink>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <div className="moduleHint">{t("rules")}</div>

          <section className="moduleSection">
            <div className="moduleCollectorFilterGrid">
              <label className="moduleField">
                {t("month")}
                <input
                  className="moduleInput"
                  type="month"
                  value={month}
                  onChange={(event) => setMonth(event.target.value || currentMonthKey())}
                />
              </label>
              {report?.canViewAll ? (
                <div className="moduleField">
                  {t("person")}
                  <SalesmanMultiSelect
                    options={report?.salesmanOptions || []}
                    selected={selectedSalesmen}
                    allLabel={report?.hasCompanyWideAccess ? t("allSalesmen") : t("allTeam")}
                    onApply={setSelectedSalesmen}
                    t={t}
                  />
                </div>
              ) : null}
            </div>
          </section>

          {error && error.includes("login") ? (
            <div className="moduleActionRow" style={{ marginBottom: "12px" }}>
              <Link href="/" className="moduleInlineButton">Go to login</Link>
            </div>
          ) : null}
          {loading && (
            <div className="moduleLoading">{selectedSalesmen.length ? t("loading") : t("loadingSalesmen")}</div>
          )}

          {!loading && report?.reportSkipped && (
            <div className="moduleHint">{t("selectSalesmanHint")}</div>
          )}

          {!loading && report && !report.reportSkipped && (
            <>
              {showSalesmen ? (
              <>
              <div className="moduleMetricGrid moduleMetricGridCols6">
                <section className="moduleMetricCard">
                  <span>{t("totalIncentive")}</span>
                  <strong>{formatAmount(totals.total_incentive)}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("collectionIncentive")}</span>
                  <strong>{formatAmount(totals.collection_incentive)}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("growthIncentive")}</span>
                  <strong>{formatAmount(totals.growth_incentive)}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("collected")}</span>
                  <strong>{formatAmount(totals.collected_amount)}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("eligibleBase")}</span>
                  <strong>{formatAmount(totals.eligible_base)}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("lateBase")}</span>
                  <strong>{formatAmount(totals.late_base)}</strong>
                </section>
              </div>

              <section className="moduleSection">
                <div className="moduleSectionHeader">
                  <h2>{t("summary")}</h2>
                  <span>{salesmen.length} {t("salesmenCount")}</span>
                </div>

                <ExportableTable
                  filename={`salesman-incentive-${report.month}`}
                  sheetName="Incentive by salesman"
                  className="moduleTableWrap"
                >
                  <table className="moduleTable moduleBiTable">
                    <thead>
                      <tr>
                        <th>{t("code")}</th>
                        <th>{t("name")}</th>
                        {tierKeys.map((key) => (
                          <th key={key}>
                            {tierLabel(key)}
                            {formatRate(report.rates?.[key]) ? (
                              <div className="moduleCode">{formatRate(report.rates?.[key])}</div>
                            ) : null}
                          </th>
                        ))}
                        <th>{t("collectionIncentive")}</th>
                        <th>{t("thisMonthSales")}</th>
                        <th>{t("bestMonthSales")}</th>
                        <th>{t("delta")}</th>
                        <th>{t("growthIncentive")}</th>
                        <th className="moduleBiTotalCol">{t("totalIncentive")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {salesmen.map((row) => (
                        <tr key={row.salesman_code}>
                          <td>{row.salesman_code}</td>
                          <td>{row.salesman_name || "-"}</td>
                          {tierKeys.map((key) => (
                            <td key={key}>
                              <DrillCell
                                amount={row.tier_base?.[key]}
                                title={t("drillHint")}
                                onOpen={Number(row.tier_base?.[key] || 0) > 0
                                  ? () => openDrill(row.salesman_code, key)
                                  : null}
                              >
                                {key !== "late" ? (
                                  <div className="moduleCode">
                                    {t("incentive")}: {formatAmount(row.tier_incentive?.[key])}
                                  </div>
                                ) : null}
                              </DrillCell>
                            </td>
                          ))}
                          <td>
                            <DrillCell
                              amount={row.collection_incentive}
                              title={t("drillHint")}
                              onOpen={row.receipt_count ? () => openDrill(row.salesman_code, "") : null}
                            />
                          </td>
                          <td>{formatAmount(row.current_month_sales)}</td>
                          <td>
                            {formatAmount(row.peak_month_sales)}
                            {row.peak_month ? <div className="moduleCode">{row.peak_month}</div> : null}
                            {!row.has_sales_history ? (
                              <div className="moduleCode">{t("firstMonth")}</div>
                            ) : null}
                          </td>
                          <td className={deltaCellClass(row.sales_delta)}>{formatAmount(row.sales_delta)}</td>
                          <td>{formatAmount(row.growth_incentive)}</td>
                          <td className="moduleBiTotalCol">
                            <strong>
                              <DrillCell
                                amount={row.total_incentive}
                                title={t("drillHint")}
                                onOpen={row.receipt_count ? () => openDrill(row.salesman_code, "") : null}
                              />
                            </strong>
                          </td>
                        </tr>
                      ))}
                      {salesmen.length === 0 && (
                        <tr>
                          <td colSpan={summaryColumnCount}>{t("noSalesmen")}</td>
                        </tr>
                      )}
                    </tbody>
                    {salesmen.length > 0 ? (
                      <tfoot>
                        <tr>
                          <td colSpan={2}><strong>{t("total")}</strong></td>
                          {tierKeys.map((key) => (
                            <td key={key}>
                              <strong>
                                <DrillCell
                                  amount={totals.tier_base?.[key]}
                                  title={t("drillHint")}
                                  onOpen={Number(totals.tier_base?.[key] || 0) > 0
                                    ? () => openDrill("", key)
                                    : null}
                                />
                              </strong>
                              {key !== "late" ? (
                                <div className="moduleCode">
                                  {t("incentive")}: {formatAmount(totals.tier_incentive?.[key])}
                                </div>
                              ) : null}
                            </td>
                          ))}
                          <td><strong>{formatAmount(totals.collection_incentive)}</strong></td>
                          <td><strong>{formatAmount(totals.current_month_sales)}</strong></td>
                          <td><strong>{formatAmount(totals.peak_month_sales)}</strong></td>
                          <td className={deltaCellClass(totals.sales_delta)}><strong>{formatAmount(totals.sales_delta)}</strong></td>
                          <td><strong>{formatAmount(totals.growth_incentive)}</strong></td>
                          <td className="moduleBiTotalCol"><strong>{formatAmount(totals.total_incentive)}</strong></td>
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </ExportableTable>
              </section>
              </>
              ) : null}

              {showCollectors ? (
                <section className="moduleSection">
                  <div className="moduleSectionHeader">
                    <h2>{t("collectorSummary")}</h2>
                    <span>{collectors.length} {t("collectorsCount")}</span>
                  </div>
                  <div className="moduleHint">{t("collectorRules")}</div>
                  <div className="moduleMetricGrid">
                    <section className="moduleMetricCard">
                      <span>{t("totalIncentive")}</span>
                      <strong>{formatAmount(collectorTotals.total_incentive)}</strong>
                    </section>
                    <section className="moduleMetricCard">
                      <span>{t("collected")}</span>
                      <strong>{formatAmount(collectorTotals.collected_amount)}</strong>
                    </section>
                    <section className="moduleMetricCard">
                      <span>{t("eligibleBase")}</span>
                      <strong>{formatAmount(collectorTotals.eligible_base)}</strong>
                    </section>
                    <section className="moduleMetricCard">
                      <span>{t("within60Base")}</span>
                      <strong>{formatAmount(collectorTotals.late_base)}</strong>
                    </section>
                  </div>
                  <ExportableTable
                    filename={`collector-incentive-${report.month}`}
                    sheetName="Incentive by collector"
                    className="moduleTableWrap"
                  >
                    <table className="moduleTable moduleBiTable">
                      <thead>
                        <tr>
                          <th>{t("code")}</th>
                          <th>{t("name")}</th>
                          {collectorTierKeys.map((key) => (
                            <th key={key}>
                              {tierLabel(key)}
                              <div className="moduleCode">{formatCollectorRate(report.collectorRates?.[key])}</div>
                            </th>
                          ))}
                          <th className="moduleBiTotalCol">{t("totalIncentive")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {collectors.map((row) => (
                          <tr key={row.salesman_code}>
                            <td>{row.salesman_code}</td>
                            <td>{row.salesman_name || "-"}</td>
                            {collectorTierKeys.map((key) => (
                              <td key={key}>
                                <DrillCell
                                  amount={row.tier_base?.[key]}
                                  title={t("drillHint")}
                                  onOpen={Number(row.tier_base?.[key] || 0) > 0
                                    ? () => openDrill(row.salesman_code, key, "collector")
                                    : null}
                                >
                                  {Number(report.collectorRates?.[key] || 0) > 0 ? (
                                    <div className="moduleCode">
                                      {t("incentive")}: {formatAmount(row.tier_incentive?.[key])}
                                    </div>
                                  ) : null}
                                </DrillCell>
                              </td>
                            ))}
                            <td className="moduleBiTotalCol">
                              <strong>
                                <DrillCell
                                  amount={row.total_incentive}
                                  title={t("drillHint")}
                                  onOpen={row.receipt_count ? () => openDrill(row.salesman_code, "", "collector") : null}
                                />
                              </strong>
                            </td>
                          </tr>
                        ))}
                        {collectors.length === 0 && (
                          <tr>
                            <td colSpan={collectorTierKeys.length + 3}>{t("noCollectors")}</td>
                          </tr>
                        )}
                      </tbody>
                      {collectors.length > 0 ? (
                        <tfoot>
                          <tr>
                            <td colSpan={2}><strong>{t("total")}</strong></td>
                            {collectorTierKeys.map((key) => (
                              <td key={key}>
                                <strong>
                                  <DrillCell
                                    amount={collectorTotals.tier_base?.[key]}
                                    title={t("drillHint")}
                                    onOpen={Number(collectorTotals.tier_base?.[key] || 0) > 0
                                      ? () => openDrill("", key, "collector")
                                      : null}
                                  />
                                </strong>
                                {Number(report.collectorRates?.[key] || 0) > 0 ? (
                                  <div className="moduleCode">
                                    {t("incentive")}: {formatAmount(collectorTotals.tier_incentive?.[key])}
                                  </div>
                                ) : null}
                              </td>
                            ))}
                            <td className="moduleBiTotalCol"><strong>{formatAmount(collectorTotals.total_incentive)}</strong></td>
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  </ExportableTable>
                </section>
              ) : null}

              <section className="moduleSection" id="incentive-detail">
                <div className="moduleSectionHeader">
                  <h2>{t("detail")}</h2>
                  <span>
                    {detailRows.length} / {totalDetailRows}
                    {totalDetailRows > DETAIL_ROW_LIMIT ? ` · ${t("detailLimit")}` : ""}
                  </span>
                </div>

                {drill ? (
                  <div className="moduleActionRow" style={{ marginBottom: "12px" }}>
                    <span className="moduleHint" style={{ margin: 0 }}>
                      {t("showingFor")}: {drill.payee === "collector" ? `${t("collector")} ` : ""}{drill.salesmanCode || t("allSalesmen")}
                      {drill.tierKey ? ` · ${tierLabel(drill.tierKey)}` : ""}
                    </span>
                    <button type="button" className="moduleInlineButton" onClick={() => setDrill(null)}>
                      {t("clearDrill")}
                    </button>
                  </div>
                ) : (
                  <div className="moduleHint">{t("drillHint")}</div>
                )}

                <ExportableTable
                  filename={`salesman-incentive-detail-${report.month}`}
                  sheetName="Settled collections"
                  className="moduleTableWrap"
                >
                  <table className="moduleTable moduleBiTable">
                    <thead>
                      <tr>
                        <th>{t("salesman")}</th>
                        <th>{t("customer")}</th>
                        <th>{t("invoice")}</th>
                        <th>{t("cashDeal")}</th>
                        <th>{t("invoiceDate")}</th>
                        <th>{t("receiptDate")}</th>
                        <th>{t("lastPaymentDate")}</th>
                        <th>{t("receiptNo")}</th>
                        <th>{t("days")}</th>
                        <th>{t("collected")}</th>
                        <th>{t("cashBase")}</th>
                        <th>{t("officeBase")}</th>
                        <th>{t("electronicsBase")}</th>
                        <th>{t("otherBase")}</th>
                        <th>{t("tier")}</th>
                        <th className="moduleBiTotalCol">{t("incentive")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailRows.map((row, index) => (
                        <tr key={`${row.customer_code}-${row.voucher_number}-${row.receipt_date}-${index}`}>
                          <td>
                            {row.salesman_code || "-"}
                            {row.invoice_salesman_code ? (
                              <div className="moduleCode">
                                {t("invoiceSalesman")}: {row.invoice_salesman_code}
                                {row.invoice_salesman_name ? ` ${row.invoice_salesman_name}` : ""}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            {row.customer_name || row.customer_code}
                            <div className="moduleCode">{row.customer_code}</div>
                          </td>
                          <td>{row.voucher_number || "-"}</td>
                          <td>{row.is_cash ? t("yes") : "-"}</td>
                          <td>{formatDateDisplay(row.invoice_date)}</td>
                          <td>{formatDateDisplay(row.receipt_date)}</td>
                          <td>{formatDateDisplay(row.last_payment_date || row.receipt_date)}</td>
                          <td>{row.vch_no || "-"}</td>
                          <td className={row.incentive > 0 ? "moduleBiMonthCell--up" : "moduleBiMonthCell--down"}>
                            {row.days}
                          </td>
                          <td>{formatAmount(row.collected_amount)}</td>
                          <td>{formatAmount(row.cash_base)}</td>
                          <td>{formatAmount(row.office_base)}</td>
                          <td>{formatAmount(row.electronics_base)}</td>
                          <td>{formatAmount(row.other_base)}</td>
                          <td>{tierLabel(row.primary_tier)}</td>
                          <td className="moduleBiTotalCol">{formatAmount(row.incentive)}</td>
                        </tr>
                      ))}
                      {detailRows.length === 0 && (
                        <tr>
                          <td colSpan={16}>{t("noRows")}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </ExportableTable>
              </section>
            </>
          )}
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
