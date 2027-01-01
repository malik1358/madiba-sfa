"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import SkeletonHandoff, { TableSkeleton } from "../../components/SkeletonHandoff";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import AccessibleHeaderLink from "../../components/AccessibleHeaderLink";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { fetchJsonWithTimeout, resolveAuthSession, startReportSafetyTimer } from "../../lib/authSession";
import { getKsaDateString } from "../../lib/workdayActivity";
import { getSupabaseClient } from "../../lib/supabase";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { canViewManagementReports, isAdminRole, normalizeAccessRole } from "../../lib/moduleAccess";
import BiOverviewDashboard from "./BiOverviewDashboard";
import CategoryGrowthFilters from "./CategoryGrowthFilters";
import CategoryGrowthReport from "./CategoryGrowthReport";
import CustomerCohortReport from "./CustomerCohortReport";
import ItemsSoldAtLossReport from "./ItemsSoldAtLossReport";
import SalesMixReport from "./SalesMixReport";
import ReceivableDaysReport from "./ReceivableDaysReport";
import SalesmanMomReport, { emptySalesmanMomFilters } from "./SalesmanMomReport";
import {
  applyBiReportPeriod,
  BI_REPORT_PERIODS,
  biReportPeriodLabel,
  DEFAULT_BI_REPORT_PERIOD,
  formatBiReportPeriodRange,
  resolveBiReportPeriod,
} from "../../lib/biReportPeriod";
import { isPreparedOverviewFilters } from "../../lib/biPreparedBundle";
import { emptyCustomerGrowthFilters, emptyGrowthFilters, emptyItemGrowthFilters, hasActiveGrowthFilters, normalizeGrowthFilters, pickBiMeasure } from "../../lib/categoryGrowth";
import { GrowthBarChart, GrowthChartPanel, GrowthSignalChart } from "./GrowthCharts";

/** Matches /api/business-dashboard/overview and category-growth maxDuration (90s). */
const BI_REPORT_FETCH_MS = 90_000;
/** UI safety net must outlive session resolve + fetch abort, or it false-alarms. */
const BI_REPORT_SAFETY_MS = BI_REPORT_FETCH_MS + 20_000;
const BI_RECEIVABLE_FETCH_MS = 280_000;
const BI_RECEIVABLE_SAFETY_MS = BI_RECEIVABLE_FETCH_MS + 20_000;

const TEXT = {
  title: { en: "Business Intelligence", ar: "ذكاء الأعمال" },
  subtitle: {
    en: "Prepared after each sales upload. Open a report and it reads the ready model instead of scanning every invoice line.",
    ar: "يُجهَّز النموذج بعد كل رفع مبيعات. عند فتح التقرير يُقرأ النموذج الجاهز بدل مسح كل سطر فاتورة.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading business dashboard...", ar: "جاري تحميل لوحة الأعمال..." },
  overview: { en: "Dashboard", ar: "اللوحة" },
  overviewFilterHint: {
    en: "Use the same salesman and field filters as the other reports, then Apply. Dashboard cards and charts recalculate for that slice.",
    ar: "استخدم نفس تصفية المندوب والحقول في التقارير الأخرى ثم اضغط تطبيق. تُعاد حساب بطاقات اللوحة والرسوم لهذه الشريحة.",
  },
  salesMix: { en: "Sales mix", ar: "مزيج المبيعات" },
  receivableDays: { en: "Receivable days", ar: "أيام الذمم" },
  categoryGrowth: { en: "Category growth", ar: "نمو الفئات" },
  madiba: { en: "MADIBA brand", ar: "علامة مديبا" },
  madibaCategories: { en: "Categories", ar: "الفئات" },
  madibaItems: { en: "MADIBA items", ar: "أصناف مديبا" },
  madibaHint: { en: "Items with MADIBA in their sales item name, grouped by their imported category. Sales and gross profit follow the selected period.", ar: "الأصناف التي تحتوي أسماؤها على MADIBA في ملف المبيعات، مجمعة حسب الفئة المستوردة. المبيعات والربح حسب الفترة المختارة." },
  madibaEmpty: { en: "No MADIBA item sales match this period and filters.", ar: "لا توجد مبيعات لأصناف مديبا تطابق الفترة والتصفية." },
  customerGrowth: { en: "Customer growth", ar: "نمو العملاء" },
  itemGrowth: { en: "Item growth", ar: "نمو الأصناف" },
  salesmanMom: { en: "Salesman MoM", ar: "المندوب شهرياً" },
  itemsSoldAtLoss: { en: "Items sold at loss", ar: "أصناف بيعت بخسارة" },
  itemsSoldAtLossSubtitle: {
    en: "Admin only. Active sales lines where imported GP is negative and qty is positive (returns excluded). Every column has an Excel filter. Cost is not stored in SFA.",
    ar: "للأدمن فقط. أسطر المبيعات النشطة حيث الربح المستورد سالب والكمية موجبة (المرتجعات مستبعدة). كل عمود له تصفية Excel. التكلفة غير مخزنة في النظام.",
  },
  itemsSoldAtLossAccessDenied: {
    en: "Items sold at loss is available to admin only.",
    ar: "تقرير البيع بخسارة متاح للأدمن فقط.",
  },
  itemsSoldAtLossNoRows: {
    en: "No loss lines match this period.",
    ar: "لا توجد أسطر خسارة في هذه الفترة.",
  },
  itemsSoldAtLossProfitMissing: {
    en: "Profit amount is not available yet. Re-upload sales after the profit column is applied.",
    ar: "مبلغ الربح غير متوفر بعد. أعد رفع المبيعات بعد تطبيق عمود الربح.",
  },
  itemsSoldAtLossLines: { en: "Loss lines", ar: "أسطر الخسارة" },
  itemsSoldAtLossQty: { en: "Qty", ar: "الكمية" },
  itemsSoldAtLossPrice: { en: "Price", ar: "السعر" },
  itemsSoldAtLossLoss: { en: "Loss (GP)", ar: "الخسارة (GP)" },
  itemsSoldAtLossVoucher: { en: "Voucher", ar: "السند" },
  itemsSoldAtLossVoucherType: { en: "Voucher type", ar: "نوع السند" },
  itemsSoldAtLossReference: { en: "Reference", ar: "المرجع" },
  itemsSoldAtLossSalesmanCode: { en: "Salesman code", ar: "رمز المندوب" },
  itemsSoldAtLossSalesmanName: { en: "Salesman", ar: "المندوب" },
  itemsSoldAtLossCustomerCode: { en: "Customer code", ar: "رمز العميل" },
  itemsSoldAtLossCustomerName: { en: "Customer", ar: "العميل" },
  itemsSoldAtLossItemCode: { en: "Item code", ar: "رمز الصنف" },
  itemsSoldAtLossItemName: { en: "Item", ar: "الصنف" },
  itemsSoldAtLossCategory: { en: "Category", ar: "الفئة" },
  itemsSoldAtLossLocalImport: { en: "Local/Import", ar: "محلي/مستورد" },
  itemsSoldAtLossAbc: { en: "ABC", ar: "ABC" },
  itemsSoldAtLossDate: { en: "Date", ar: "التاريخ" },
  itemsSoldAtLossTotal: { en: "Total", ar: "الإجمالي" },
  itemsSoldAtLossAll: { en: "All", ar: "الكل" },
  itemsSoldAtLossRefresh: { en: "Refresh", ar: "تحديث" },
  operations: { en: "Daily operations", ar: "التشغيل اليومي" },
  date: { en: "Report date", ar: "تاريخ التقرير" },
  redAlerts: { en: "Red alerts", ar: "تنبيهات حمراء" },
  warnings: { en: "Warnings", ar: "تحذيرات" },
  kpis: { en: "Key metrics", ar: "المؤشرات الرئيسية" },
  noAlerts: { en: "No red alerts for this date.", ar: "لا توجد تنبيهات حمراء لهذا التاريخ." },
  noWarnings: { en: "No warnings for this date.", ar: "لا توجد تحذيرات لهذا التاريخ." },
  attendance: { en: "Field attendance", ar: "حضور الميدان" },
  outstandingFile: { en: "Outstanding file", ar: "ملف المستحقات" },
  customersDue: { en: "Customers with due", ar: "عملاء بمستحقات" },
  quickLinks: { en: "Quick reports", ar: "تقارير سريعة" },
  takeAction: { en: "Take action", ar: "اتخاذ إجراء" },
  alertMix: { en: "Alert mix", ar: "مزيج التنبيهات" },
  moneyChart: { en: "Sales and collections", ar: "المبيعات والتحصيل" },
  activityChart: { en: "Field activity", ar: "نشاط الميدان" },
  period: { en: "Period", ar: "الفترة" },
  periodFrom: { en: "From", ar: "من" },
  periodTo: { en: "To", ar: "إلى" },
  measure: { en: "Show numbers", ar: "عرض الأرقام" },
  sales: { en: "Sales", ar: "المبيعات" },
  profit: { en: "Profit", ar: "الربح" },
  profitHint: {
    en: "Profit uses the GP / Gross Profit / Profit amount column from the sales file. After this fix, re-upload sales. The upload page will show which column was read.",
    ar: "الربح من مبلغ GP في ملف المبيعات. أعد رفع المبيعات بعد هذا التحديث إذا كان الربح فارغاً.",
  },
};

function kpiClass(status) {
  if (status === "red") return "moduleBusinessKpi--red";
  if (status === "orange") return "moduleBusinessKpi--orange";
  if (status === "green") return "moduleBusinessKpi--green";
  return "";
}

function alertClass(severity) {
  return severity === "red" ? "moduleBusinessAlert--red" : "moduleBusinessAlert--orange";
}

export default function BusinessDashboardPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const [view, setView] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isAdminViewer, setIsAdminViewer] = useState(false);
  const [reportDate, setReportDate] = useState(() => getKsaDateString());
  const [dashboard, setDashboard] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [growthLoading, setGrowthLoading] = useState(false);
  const [growthReport, setGrowthReport] = useState(null);
  const [growthDraft, setGrowthDraft] = useState(() => emptyGrowthFilters());
  const [growthApplied, setGrowthApplied] = useState(() => emptyGrowthFilters());
  const [growthCatalogs, setGrowthCatalogs] = useState({});
  const [growthSearch, setGrowthSearch] = useState("");
  const [growthStatusFilter, setGrowthStatusFilter] = useState([]);
  const [brandDraft, setBrandDraft] = useState(() => ({ ...emptyGrowthFilters(), itemNameContains: "MADIBA" }));
  const [brandApplied, setBrandApplied] = useState(() => ({ ...emptyGrowthFilters(), itemNameContains: "MADIBA" }));
  const [brandSearch, setBrandSearch] = useState("");
  const [brandStatusFilter, setBrandStatusFilter] = useState([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerReport, setCustomerReport] = useState(null);
  const [customerDraft, setCustomerDraft] = useState(() => emptyCustomerGrowthFilters());
  const [customerApplied, setCustomerApplied] = useState(() => emptyCustomerGrowthFilters());
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerStatusFilter, setCustomerStatusFilter] = useState([]);
  const [itemLoading, setItemLoading] = useState(false);
  const [itemReport, setItemReport] = useState(null);
  const [itemDraft, setItemDraft] = useState(() => emptyItemGrowthFilters());
  const [itemApplied, setItemApplied] = useState(() => emptyItemGrowthFilters());
  const [itemSearch, setItemSearch] = useState("");
  const [itemStatusFilter, setItemStatusFilter] = useState([]);
  const [salesmanLoading, setSalesmanLoading] = useState(false);
  const [salesmanReport, setSalesmanReport] = useState(null);
  const [salesmanDraft, setSalesmanDraft] = useState(() => emptySalesmanMomFilters());
  const [salesmanApplied, setSalesmanApplied] = useState(() => emptySalesmanMomFilters());
  const [salesmanSearch, setSalesmanSearch] = useState("");
  const [salesmanStatusFilter, setSalesmanStatusFilter] = useState([]);
  const [receivableLoading, setReceivableLoading] = useState(false);
  const [receivableReport, setReceivableReport] = useState(null);
  const [receivableDraft, setReceivableDraft] = useState(() => emptyGrowthFilters());
  const [receivableApplied, setReceivableApplied] = useState(() => emptyGrowthFilters());
  const [salesMixReport, setSalesMixReport] = useState(null);
  const [salesMixDraft, setSalesMixDraft] = useState(() => emptyGrowthFilters());
  const [salesMixApplied, setSalesMixApplied] = useState(() => emptyGrowthFilters());
  const [overviewDraft, setOverviewDraft] = useState(() => emptyGrowthFilters());
  const [overviewApplied, setOverviewApplied] = useState(() => emptyGrowthFilters());
  const [amountMeasure, setAmountMeasure] = useState("sales");
  const [viewer, setViewer] = useState({ canViewProfit: false, scoped: false });
  const canViewProfit = viewer?.canViewProfit === true;
  const teamScoped = Boolean(viewer?.scoped);
  const effectiveMeasure = canViewProfit ? amountMeasure : "sales";
  const [reportPeriod, setReportPeriod] = useState(DEFAULT_BI_REPORT_PERIOD);
  const [customPeriodFrom, setCustomPeriodFrom] = useState("");
  const [customPeriodTo, setCustomPeriodTo] = useState("");
  const [reportFocus, setReportFocus] = useState("");
  const overviewCacheKeyRef = useRef("");
  const growthCacheKeyRef = useRef("");
  const customerCacheKeyRef = useRef("");
  const itemCacheKeyRef = useRef("");
  const salesmanCacheKeyRef = useRef("");
  const salesMixCacheKeyRef = useRef("");
  const madibaPreparedRef = useRef(null);
  const receivableCacheKeyRef = useRef("");
  const viewRef = useRef(view);
  viewRef.current = view;
  const periodRange = useMemo(
    () => resolveBiReportPeriod(reportPeriod, getKsaDateString(), {
      dateFrom: customPeriodFrom,
      dateTo: customPeriodTo,
    }),
    [customPeriodFrom, customPeriodTo, reportPeriod],
  );
  const periodRangeLabel = formatBiReportPeriodRange(periodRange);
  const visibleGrowthReport = useMemo(
    () => pickBiMeasure(growthReport, effectiveMeasure),
    [growthReport, effectiveMeasure],
  );
  const visibleSalesmanReport = useMemo(
    () => pickBiMeasure(salesmanReport, effectiveMeasure),
    [salesmanReport, effectiveMeasure],
  );
  const visibleCustomerReport = useMemo(
    () => pickBiMeasure(customerReport, effectiveMeasure),
    [customerReport, effectiveMeasure],
  );
  const visibleItemReport = useMemo(
    () => pickBiMeasure(itemReport, effectiveMeasure),
    [itemReport, effectiveMeasure],
  );

  function applyViewerMeta(payload) {
    if (!payload?.viewer || typeof payload.viewer !== "object") return;
    const allowProfit = payload.viewer.canViewProfit === true;
    setViewer({
      canViewProfit: allowProfit,
      scoped: Boolean(payload.viewer.scoped),
    });
    if (!allowProfit) {
      setAmountMeasure("sales");
    }
  }

  usePopupMessages({ error });

  useEffect(() => {
    let cancelled = false;
    async function loadViewerRole() {
      try {
        const supabase = getSupabaseClient();
        if (!supabase) return;
        const session = await resolveAuthSession(supabase, 12000);
        if (!session?.user?.id || cancelled) return;
        const { data } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", session.user.id)
          .maybeSingle();
        if (cancelled) return;
        const role = normalizeAccessRole(data?.role);
        const allowProfit = canViewManagementReports(role);
        setIsAdminViewer(isAdminRole(role));
        // Hide Profit before overview meta arrives (salesmen must never flash GP controls).
        setViewer({
          canViewProfit: allowProfit,
          scoped: role === "salesman" && !allowProfit,
        });
        if (!allowProfit) setAmountMeasure("sales");
      } catch {
        if (!cancelled) {
          setIsAdminViewer(false);
          setViewer({ canViewProfit: false, scoped: false });
          setAmountMeasure("sales");
        }
      }
    }
    void loadViewerRole();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isAdminViewer && view === "items-sold-at-loss") {
      setView("overview");
    }
    if (teamScoped && view === "receivable-days") {
      setView("overview");
    }
  }, [isAdminViewer, teamScoped, view]);

  useEffect(() => {
    if (!reportFocus || view === "overview") return;
    if (view === "category-growth" && growthLoading) return;
    if (view === "madiba" && growthLoading) return;
    if (view === "customer-growth" && customerLoading) return;
    if (view === "item-growth" && itemLoading) return;
    if (view === "salesman-mom" && salesmanLoading) return;
    if (view === "sales-mix" && growthLoading) return;
    if (view === "receivable-days" && receivableLoading) return;
    if (view === "items-sold-at-loss") return;
    if (view === "operations" && loading) return;
    const node = document.getElementById(reportFocus);
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    setReportFocus("");
  }, [reportFocus, view, growthLoading, customerLoading, itemLoading, salesmanLoading, receivableLoading, loading]);

  useEffect(() => {
    if (reportPeriod === "custom" && (!periodRange.dateFrom || !periodRange.dateTo)) return;
    setGrowthDraft((current) => applyBiReportPeriod(current, periodRange));
    setGrowthApplied((current) => applyBiReportPeriod(current, periodRange));
    setBrandDraft((current) => applyBiReportPeriod(current, periodRange));
    setBrandApplied((current) => applyBiReportPeriod(current, periodRange));
    setCustomerDraft((current) => applyBiReportPeriod(current, periodRange));
    setCustomerApplied((current) => applyBiReportPeriod({ ...current, groupBy: "customer" }, periodRange));
    setItemDraft((current) => applyBiReportPeriod(current, periodRange));
    setItemApplied((current) => applyBiReportPeriod({ ...current, groupBy: "item" }, periodRange));
    setSalesmanDraft((current) => applyBiReportPeriod(current, periodRange));
    setSalesmanApplied((current) => applyBiReportPeriod({ ...current, groupBy: "salesman" }, periodRange));
    setSalesMixDraft((current) => applyBiReportPeriod(current, periodRange));
    setSalesMixApplied((current) => applyBiReportPeriod(current, periodRange));
    setOverviewDraft((current) => applyBiReportPeriod(current, periodRange));
    setOverviewApplied((current) => applyBiReportPeriod(current, periodRange));
    setReceivableDraft((current) => applyBiReportPeriod(current, periodRange));
    setReceivableApplied((current) => applyBiReportPeriod(current, periodRange));
  }, [periodRange, reportPeriod]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setLoading(false);
      setError((current) => current || "Dashboard load timed out. Please refresh.");
    }, BI_REPORT_SAFETY_MS);

    async function loadDashboard() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const params = new URLSearchParams({ date: reportDate });
        const { response, payload } = await fetchJsonWithTimeout(
          `/api/business-dashboard?${params.toString()}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load business dashboard.");
        }

        applyViewerMeta(payload);
        setDashboard(payload);
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load business dashboard.");
        setDashboard(null);
      } finally {
        stopSafetyTimer();
        if (!cancelled) setLoading(false);
      }
    }

    if (view !== "operations" && view !== "overview") {
      stopSafetyTimer();
      setLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadDashboard();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [reportDate, view]);

  const overviewFilters = useMemo(
    () => applyBiReportPeriod(overviewApplied, periodRange),
    [overviewApplied, periodRange],
  );
  const overviewCanWarmAllTabs = isPreparedOverviewFilters(overviewFilters);
  const overviewHasFieldFilters = hasActiveGrowthFilters({
    ...overviewFilters,
    dateFrom: "",
    dateTo: "",
  });

  useEffect(() => {
    let cancelled = false;
    // All-time with no field filters: warm every tab from the prepared bundle.
    // Custom periods / field filters: only fetch while Dashboard is visible.
    if (!overviewCanWarmAllTabs && view !== "overview") {
      setOverviewLoading(false);
      return undefined;
    }

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setOverviewLoading(false);
      // Background warm must not popup while the user is on another BI tab.
      if (viewRef.current === "overview") {
        setError((current) => current || "BI dashboard timed out. Please refresh.");
      }
    }, BI_REPORT_SAFETY_MS);

    async function loadOverview() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setOverviewLoading(false);
        return;
      }

      const overviewKey = JSON.stringify(normalizeGrowthFilters(overviewFilters));
      if (
        overviewCacheKeyRef.current === overviewKey
        && growthReport
        && customerReport
        && itemReport
        && salesmanReport
      ) {
        stopSafetyTimer();
        setOverviewLoading(false);
        return;
      }

      if (view === "overview") setOverviewLoading(true);
      if (viewRef.current === "overview") setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/overview",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ filters: overviewFilters }),
          },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load BI dashboard.");
        }

        setError("");
        applyViewerMeta(payload);
        if (payload.growth) {
          setGrowthReport(payload.growth);
          if (overviewHasFieldFilters) {
            // Field-filtered overview must not poison other tabs' period caches.
            growthCacheKeyRef.current = "";
            salesMixCacheKeyRef.current = "";
          } else {
            growthCacheKeyRef.current = JSON.stringify(normalizeGrowthFilters({
              ...overviewFilters,
              groupBy: "category",
            }));
            const overviewMixKey = JSON.stringify(normalizeGrowthFilters(overviewFilters));
            if (payload.growth.salesMix && (!salesMixCacheKeyRef.current || salesMixCacheKeyRef.current === overviewMixKey)) {
              setSalesMixReport(payload.growth.salesMix);
              salesMixCacheKeyRef.current = overviewMixKey;
            }
          }
        }
        if (payload.customer) {
          setCustomerReport(payload.customer);
          if (overviewHasFieldFilters) {
            customerCacheKeyRef.current = "";
          } else {
            // Prepared all-time overview includes cohort matrices; keep the cache when present.
            customerCacheKeyRef.current = payload.customer.customerCohorts
              ? `cohorts:${JSON.stringify(normalizeGrowthFilters({
                ...applyBiReportPeriod(emptyCustomerGrowthFilters(), periodRange),
                groupBy: "customer",
              }))}`
              : "";
          }
        }
        if (payload.item) {
          setItemReport(payload.item);
          if (overviewHasFieldFilters) {
            itemCacheKeyRef.current = "";
          } else {
            itemCacheKeyRef.current = JSON.stringify(normalizeGrowthFilters({
              ...applyBiReportPeriod(emptyItemGrowthFilters(), periodRange),
              groupBy: "item",
            }));
          }
        }
        if (payload.salesman) {
          setSalesmanReport(payload.salesman);
          if (overviewHasFieldFilters) {
            salesmanCacheKeyRef.current = "";
          } else {
            salesmanCacheKeyRef.current = JSON.stringify(normalizeGrowthFilters({
              ...applyBiReportPeriod(emptySalesmanMomFilters(), periodRange),
              groupBy: "salesman",
            }));
          }
        }
        if (payload.madiba && !overviewHasFieldFilters) {
          madibaPreparedRef.current = {
            key: JSON.stringify(normalizeGrowthFilters({
              ...overviewFilters,
              itemNameContains: "MADIBA",
            })),
            report: payload.madiba,
          };
        } else if (!payload.madiba || overviewHasFieldFilters) {
          madibaPreparedRef.current = null;
        }
        if (payload.catalogs) setGrowthCatalogs(payload.catalogs);
        overviewCacheKeyRef.current = overviewKey;
      } catch (err) {
        if (cancelled) return;
        overviewCacheKeyRef.current = "";
        if (viewRef.current === "overview") {
          setError(err.message || "Unable to load BI dashboard.");
        }
      } finally {
        stopSafetyTimer();
        if (!cancelled) setOverviewLoading(false);
      }
    }

    loadOverview();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [
    overviewFilters,
    overviewCanWarmAllTabs,
    overviewHasFieldFilters,
    periodRange,
    // Re-run for custom periods / field filters when opening Dashboard; prepared all-time ignores tab switches.
    overviewCanWarmAllTabs ? "all-time" : view,
  ]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setGrowthLoading(false);
      setError((current) => current || "Category growth timed out. Please refresh.");
    }, BI_REPORT_SAFETY_MS);

    async function loadGrowth() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setGrowthLoading(false);
        return;
      }

      const requestedFilters = view === "madiba"
        ? { ...brandApplied, itemNameContains: "MADIBA" }
        : view === "sales-mix" ? salesMixApplied : growthApplied;
      const normalizedKey = JSON.stringify(normalizeGrowthFilters(requestedFilters));

      if (view === "category-growth" && growthCacheKeyRef.current === normalizedKey) {
        stopSafetyTimer();
        setGrowthLoading(false);
        return;
      }

      if (view === "sales-mix" && salesMixCacheKeyRef.current === normalizedKey && salesMixReport) {
        stopSafetyTimer();
        setGrowthLoading(false);
        return;
      }

      if (view === "madiba" && growthCacheKeyRef.current === `madiba:${normalizedKey}`) {
        stopSafetyTimer();
        setGrowthLoading(false);
        return;
      }

      if (view === "madiba" && madibaPreparedRef.current?.key === normalizedKey && madibaPreparedRef.current.report) {
        setGrowthReport(madibaPreparedRef.current.report);
        growthCacheKeyRef.current = `madiba:${normalizedKey}`;
        stopSafetyTimer();
        setGrowthLoading(false);
        return;
      }

      setGrowthLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/category-growth",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ filters: requestedFilters }),
          },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load category growth.");
        }

        applyViewerMeta(payload);
        if (view === "sales-mix") {
          setSalesMixReport(payload.salesMix || null);
          salesMixCacheKeyRef.current = payload.salesMix ? normalizedKey : "";
        } else {
          setGrowthReport(payload);
          if (view === "category-growth") {
            growthCacheKeyRef.current = normalizedKey;
          } else if (view === "madiba") {
            growthCacheKeyRef.current = `madiba:${normalizedKey}`;
          }
        }
        // Keep overview warm when the tab reused the prepared all-time slice.
        if (payload?.meta?.servedFromPrepared !== true) {
          overviewCacheKeyRef.current = "";
        }
        if (payload.catalogs) setGrowthCatalogs(payload.catalogs);
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load category growth.");
        if (view === "sales-mix") {
          setSalesMixReport(null);
          salesMixCacheKeyRef.current = "";
        } else if (!growthReport) {
          setGrowthReport(null);
          growthCacheKeyRef.current = "";
        }
      } finally {
        stopSafetyTimer();
        if (!cancelled) setGrowthLoading(false);
      }
    }

    if (view !== "category-growth" && view !== "madiba" && view !== "sales-mix") {
      stopSafetyTimer();
      setGrowthLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadGrowth();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [view, growthApplied, brandApplied, salesMixApplied]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setCustomerLoading(false);
      setError((current) => current || "Customer growth timed out. Please refresh.");
    }, BI_REPORT_SAFETY_MS);

    async function loadCustomers() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setCustomerLoading(false);
        return;
      }

      const requestKey = `cohorts:${JSON.stringify(normalizeGrowthFilters(customerApplied))}`;
      if (customerCacheKeyRef.current === requestKey) {
        stopSafetyTimer();
        setCustomerLoading(false);
        return;
      }

      setCustomerLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/category-growth",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ filters: customerApplied }),
          },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load customer growth.");
        }

        setCustomerReport(payload);
        customerCacheKeyRef.current = requestKey;
        if (payload.catalogs) setGrowthCatalogs(payload.catalogs);
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load customer growth.");
        setCustomerReport(null);
        customerCacheKeyRef.current = "";
      } finally {
        stopSafetyTimer();
        if (!cancelled) setCustomerLoading(false);
      }
    }

    if (view !== "customer-growth") {
      stopSafetyTimer();
      setCustomerLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadCustomers();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [view, customerApplied]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setItemLoading(false);
      setError((current) => current || "Item growth timed out. Please refresh.");
    }, BI_REPORT_SAFETY_MS);

    async function loadItems() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setItemLoading(false);
        return;
      }

      const requestKey = JSON.stringify(normalizeGrowthFilters(itemApplied));
      if (itemCacheKeyRef.current === requestKey) {
        stopSafetyTimer();
        setItemLoading(false);
        return;
      }

      setItemLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/category-growth",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ filters: itemApplied }),
          },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load item growth.");
        }

        setItemReport(payload);
        itemCacheKeyRef.current = requestKey;
        if (payload.catalogs) setGrowthCatalogs(payload.catalogs);
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load item growth.");
        setItemReport(null);
        itemCacheKeyRef.current = "";
      } finally {
        stopSafetyTimer();
        if (!cancelled) setItemLoading(false);
      }
    }

    if (view !== "item-growth") {
      stopSafetyTimer();
      setItemLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadItems();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [view, itemApplied]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setSalesmanLoading(false);
      setError((current) => current || "Salesman performance timed out. Please refresh.");
    }, BI_REPORT_SAFETY_MS);

    async function loadSalesmen() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setSalesmanLoading(false);
        return;
      }

      const requestKey = JSON.stringify(normalizeGrowthFilters(salesmanApplied));
      if (salesmanCacheKeyRef.current === requestKey) {
        stopSafetyTimer();
        setSalesmanLoading(false);
        return;
      }

      setSalesmanLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/category-growth",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ filters: salesmanApplied }),
          },
          BI_REPORT_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load salesman performance.");
        }

        applyViewerMeta(payload);
        setSalesmanReport(payload);
        salesmanCacheKeyRef.current = requestKey;
        if (payload.catalogs) setGrowthCatalogs(payload.catalogs);
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load salesman performance.");
        setSalesmanReport(null);
        salesmanCacheKeyRef.current = "";
      } finally {
        stopSafetyTimer();
        if (!cancelled) setSalesmanLoading(false);
      }
    }

    if (view !== "salesman-mom") {
      stopSafetyTimer();
      setSalesmanLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadSalesmen();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [view, salesmanApplied]);

  useEffect(() => {
    let cancelled = false;

    const stopSafetyTimer = startReportSafetyTimer(() => {
      if (cancelled) return;
      setReceivableLoading(false);
      setError((current) => current || "Receivable days timed out. Please refresh.");
    }, BI_RECEIVABLE_SAFETY_MS);

    async function loadReceivableDays() {
      const supabase = getSupabaseClient();
      if (!supabase) {
        stopSafetyTimer();
        setReceivableLoading(false);
        return;
      }

      const cacheKey = JSON.stringify(normalizeGrowthFilters(receivableApplied));
      if (receivableCacheKeyRef.current === cacheKey && receivableReport) {
        stopSafetyTimer();
        setReceivableLoading(false);
        return;
      }

      setReceivableLoading(true);
      setError("");

      try {
        const session = await resolveAuthSession(supabase, 12000);
        if (cancelled) return;
        if (!session?.access_token) throw new Error("Please login again.");

        const { response, payload } = await fetchJsonWithTimeout(
          "/api/business-dashboard/receivable-days",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              dateFrom: periodRange.dateFrom || "",
              dateTo: periodRange.dateTo || "",
              filters: receivableApplied,
            }),
          },
          BI_RECEIVABLE_FETCH_MS,
        );

        if (cancelled) return;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error || "Unable to load receivable days.");
        }

        setReceivableReport(payload);
        receivableCacheKeyRef.current = cacheKey;
      } catch (err) {
        if (cancelled) return;
        setError(err.message || "Unable to load receivable days.");
        setReceivableReport(null);
        receivableCacheKeyRef.current = "";
      } finally {
        stopSafetyTimer();
        if (!cancelled) setReceivableLoading(false);
      }
    }

    if (view !== "receivable-days") {
      stopSafetyTimer();
      setReceivableLoading(false);
      return () => {
        cancelled = true;
        stopSafetyTimer();
      };
    }

    loadReceivableDays();

    return () => {
      cancelled = true;
      stopSafetyTimer();
    };
  }, [view, periodRange, receivableApplied]);

  const redAlerts = useMemo(
    () => (dashboard?.alerts || []).filter((row) => row.severity === "red"),
    [dashboard],
  );
  const orangeAlerts = useMemo(
    () => (dashboard?.alerts || []).filter((row) => row.severity === "orange"),
    [dashboard],
  );

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Business dashboard unavailable"
        message="The business dashboard needs Supabase credentials."
      />
    );
  }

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
              <AccessibleHeaderLink moduleKey="userActivity" href="/management/user-activity" className="moduleBackLink">
                User Activity
              </AccessibleHeaderLink>
              <AccessibleHeaderLink moduleKey="collectionReport" href="/management/collection-report" className="moduleBackLink">
                Collection Report
              </AccessibleHeaderLink>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <section className="moduleSection">
            <div className="moduleBiTabs" role="tablist" aria-label={t("title")}>
              <button
                type="button"
                role="tab"
                aria-selected={view === "overview"}
                className={`moduleBiTab${view === "overview" ? " isActive" : ""}`}
                onClick={() => setView("overview")}
              >
                {t("overview")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "sales-mix"}
                className={`moduleBiTab${view === "sales-mix" ? " isActive" : ""}`}
                onClick={() => setView("sales-mix")}
              >
                {t("salesMix")}
              </button>
              {!teamScoped ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "receivable-days"}
                  className={`moduleBiTab${view === "receivable-days" ? " isActive" : ""}`}
                  onClick={() => setView("receivable-days")}
                >
                  {t("receivableDays")}
                </button>
              ) : null}
              <button
                type="button"
                role="tab"
                aria-selected={view === "category-growth"}
                className={`moduleBiTab${view === "category-growth" ? " isActive" : ""}`}
                onClick={() => setView("category-growth")}
              >
                {t("categoryGrowth")}
              </button>
              <button type="button" role="tab" aria-selected={view === "madiba"} className={`moduleBiTab${view === "madiba" ? " isActive" : ""}`} onClick={() => setView("madiba")}>
                {t("madiba")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "customer-growth"}
                className={`moduleBiTab${view === "customer-growth" ? " isActive" : ""}`}
                onClick={() => setView("customer-growth")}
              >
                {t("customerGrowth")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "item-growth"}
                className={`moduleBiTab${view === "item-growth" ? " isActive" : ""}`}
                onClick={() => setView("item-growth")}
              >
                {t("itemGrowth")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "salesman-mom"}
                className={`moduleBiTab${view === "salesman-mom" ? " isActive" : ""}`}
                onClick={() => setView("salesman-mom")}
              >
                {t("salesmanMom")}
              </button>
              {isAdminViewer ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "items-sold-at-loss"}
                  className={`moduleBiTab${view === "items-sold-at-loss" ? " isActive" : ""}`}
                  onClick={() => setView("items-sold-at-loss")}
                >
                  {t("itemsSoldAtLoss")}
                </button>
              ) : null}
              <button
                type="button"
                role="tab"
                aria-selected={view === "operations"}
                className={`moduleBiTab${view === "operations" ? " isActive" : ""}`}
                onClick={() => setView("operations")}
              >
                {t("operations")}
              </button>
            </div>
          </section>

          {view === "overview" || view === "sales-mix" || view === "receivable-days" || view === "category-growth" || view === "madiba" || view === "customer-growth" || view === "item-growth" || view === "salesman-mom" || view === "items-sold-at-loss" ? (
            <section className="moduleSection">
              <div className="moduleBiMeasureBar">
                <span>{t("period")}</span>
                <div className="moduleBiTabs moduleBiPeriodTabs" role="group" aria-label={t("period")}>
                  {BI_REPORT_PERIODS.map((period) => (
                    <button
                      key={period.key}
                      type="button"
                      className={`moduleBiTab${reportPeriod === period.key ? " isActive" : ""}`}
                      aria-pressed={reportPeriod === period.key}
                      onClick={() => setReportPeriod(period.key)}
                    >
                      {biReportPeriodLabel(period.key, language)}
                    </button>
                  ))}
                </div>
                {reportPeriod === "custom" ? (
                  <>
                    <label className="moduleBiPeriodField">
                      {t("periodFrom")}
                      <input
                        className="moduleInput"
                        type="date"
                        value={customPeriodFrom}
                        onChange={(event) => setCustomPeriodFrom(event.target.value)}
                      />
                    </label>
                    <label className="moduleBiPeriodField">
                      {t("periodTo")}
                      <input
                        className="moduleInput"
                        type="date"
                        value={customPeriodTo}
                        onChange={(event) => setCustomPeriodTo(event.target.value)}
                      />
                    </label>
                  </>
                ) : null}
                {periodRangeLabel ? <em className="moduleBiPeriodRange">{periodRangeLabel}</em> : null}
                {canViewProfit && view !== "sales-mix" && view !== "receivable-days" && view !== "items-sold-at-loss" ? (
                  <>
                    <span>{t("measure")}</span>
                    <div className="moduleBiTabs" role="group" aria-label={t("measure")}>
                      <button
                        type="button"
                        className={`moduleBiTab${amountMeasure === "sales" ? " isActive" : ""}`}
                        onClick={() => setAmountMeasure("sales")}
                      >
                        {t("sales")}
                      </button>
                      <button
                        type="button"
                        className={`moduleBiTab${amountMeasure === "profit" ? " isActive" : ""}`}
                        onClick={() => setAmountMeasure("profit")}
                      >
                        {t("profit")}
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
              {canViewProfit && view !== "sales-mix" && view !== "receivable-days" && view !== "items-sold-at-loss" && amountMeasure === "profit" ? <p className="moduleHint">{t("profitHint")}</p> : null}
            </section>
          ) : null}

          {view === "overview" ? (
            <>
              <CategoryGrowthFilters
                language={language}
                loading={overviewLoading}
                draft={overviewDraft}
                catalogs={growthCatalogs}
                applied={overviewApplied}
                onDraftChange={setOverviewDraft}
                onGroupByChange={() => {}}
                onApply={() => setOverviewApplied({ ...overviewDraft })}
                onClear={() => {
                  const empty = applyBiReportPeriod(emptyGrowthFilters(), periodRange);
                  setOverviewDraft(empty);
                  setOverviewApplied(empty);
                }}
                lockGroupBy="category"
                showSearch={false}
                showStatusFilters={false}
                hint={t("overviewFilterHint")}
              />
              <BiOverviewDashboard
                language={language}
                loading={overviewLoading}
                growthReport={visibleGrowthReport}
                salesmanReport={visibleSalesmanReport}
                customerReport={visibleCustomerReport}
                itemReport={visibleItemReport}
                operations={{
                  redAlerts: redAlerts.length,
                  orangeAlerts: orangeAlerts.length,
                }}
                onOpen={(nextView, section) => {
                  setView(nextView);
                  setReportFocus(section || "");
                }}
              />
            </>
          ) : null}

          {view === "category-growth" ? (
            <CategoryGrowthReport
              language={language}
              loading={growthLoading}
              measure={effectiveMeasure}
              report={visibleGrowthReport}
              draft={growthDraft}
              catalogs={growthCatalogs}
              applied={growthApplied}
              search={growthSearch}
              statusFilter={growthStatusFilter}
              onSearchChange={setGrowthSearch}
              onStatusFilterChange={setGrowthStatusFilter}
              onDraftChange={setGrowthDraft}
              onGroupByChange={(groupBy) => {
                setGrowthDraft((current) => ({ ...current, groupBy }));
                setGrowthApplied((current) => ({ ...current, groupBy }));
              }}
              onApply={() => setGrowthApplied({ ...growthDraft })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptyGrowthFilters(), periodRange);
                setGrowthDraft(empty);
                setGrowthApplied(empty);
                setGrowthSearch("");
                setGrowthStatusFilter([]);
              }}
            />
          ) : null}

          {view === "sales-mix" ? (
            <SalesMixReport
              language={language}
              loading={growthLoading}
              report={salesMixReport}
              currentMonth={growthReport?.currentMonth || salesMixReport?.currentMonth || ""}
              draft={salesMixDraft}
              catalogs={growthCatalogs}
              applied={salesMixApplied}
              onDraftChange={setSalesMixDraft}
              onApply={() => setSalesMixApplied({ ...salesMixDraft, groupBy: "category" })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptyGrowthFilters(), periodRange);
                setSalesMixDraft(empty);
                setSalesMixApplied(empty);
              }}
            />
          ) : null}

          {view === "receivable-days" ? (
            <ReceivableDaysReport
              language={language}
              loading={receivableLoading}
              report={receivableReport}
              draft={receivableDraft}
              catalogs={growthCatalogs}
              applied={receivableApplied}
              onDraftChange={setReceivableDraft}
              onApply={() => setReceivableApplied({ ...receivableDraft })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptyGrowthFilters(), periodRange);
                setReceivableDraft(empty);
                setReceivableApplied(empty);
              }}
            />
          ) : null}

          {view === "madiba" ? (
            <>
              <section className="moduleSection">
                <div className="moduleSectionHeader"><h2>{t("madiba")}</h2></div>
                <p className="moduleHint">{t("madibaHint")}</p>
                <div className="moduleBiTabs" role="group" aria-label={t("madiba")}>
                  <button type="button" className={`moduleBiTab${brandDraft.groupBy === "category" ? " isActive" : ""}`} onClick={() => { setBrandDraft((current) => ({ ...current, groupBy: "category" })); setBrandApplied((current) => ({ ...current, groupBy: "category" })); }}>{t("madibaCategories")}</button>
                  <button type="button" className={`moduleBiTab${brandDraft.groupBy === "item" ? " isActive" : ""}`} onClick={() => { setBrandDraft((current) => ({ ...current, groupBy: "item" })); setBrandApplied((current) => ({ ...current, groupBy: "item" })); }}>{t("madibaItems")}</button>
                </div>
              </section>
              <CategoryGrowthReport
                language={language}
                loading={growthLoading}
                measure={effectiveMeasure}
                title={`${t("madiba")} · ${brandApplied.groupBy === "item" ? t("madibaItems") : t("madibaCategories")} · ${effectiveMeasure === "profit" ? t("profit") : t("sales")}`}
                emptyMessage={t("madibaEmpty")}
                showGpPercent={brandApplied.groupBy === "category"}
                report={visibleGrowthReport}
                draft={brandDraft}
                catalogs={growthCatalogs}
                applied={brandApplied}
                search={brandSearch}
                statusFilter={brandStatusFilter}
                lockGroupBy={brandApplied.groupBy}
                onSearchChange={setBrandSearch}
                onStatusFilterChange={setBrandStatusFilter}
                onDraftChange={setBrandDraft}
                onGroupByChange={() => {}}
                onApply={() => setBrandApplied({ ...brandDraft, itemNameContains: "MADIBA" })}
                onClear={() => {
                  const empty = { ...applyBiReportPeriod(emptyGrowthFilters(), periodRange), groupBy: brandApplied.groupBy, itemNameContains: "MADIBA" };
                  setBrandDraft(empty);
                  setBrandApplied(empty);
                  setBrandSearch("");
                  setBrandStatusFilter([]);
                }}
              />
            </>
          ) : null}

          {view === "customer-growth" ? (
            <>
            <CustomerCohortReport report={customerReport} loading={customerLoading} language={language} />
            <CategoryGrowthReport
              language={language}
              loading={customerLoading}
              measure={effectiveMeasure}
              report={visibleCustomerReport}
              draft={customerDraft}
              catalogs={growthCatalogs}
              applied={customerApplied}
              search={customerSearch}
              statusFilter={customerStatusFilter}
              lockGroupBy="customer"
              onSearchChange={setCustomerSearch}
              onStatusFilterChange={setCustomerStatusFilter}
              onDraftChange={setCustomerDraft}
              onGroupByChange={() => {}}
              onApply={() => setCustomerApplied({ ...customerDraft, groupBy: "customer" })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptyCustomerGrowthFilters(), periodRange);
                setCustomerDraft(empty);
                setCustomerApplied(empty);
                setCustomerSearch("");
                setCustomerStatusFilter([]);
              }}
            />
            </>
          ) : null}

          {view === "item-growth" ? (
            <CategoryGrowthReport
              language={language}
              loading={itemLoading}
              measure={effectiveMeasure}
              report={visibleItemReport}
              draft={itemDraft}
              catalogs={growthCatalogs}
              applied={itemApplied}
              search={itemSearch}
              statusFilter={itemStatusFilter}
              lockGroupBy="item"
              onSearchChange={setItemSearch}
              onStatusFilterChange={setItemStatusFilter}
              onDraftChange={setItemDraft}
              onGroupByChange={() => {}}
              onApply={() => setItemApplied({ ...itemDraft, groupBy: "item" })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptyItemGrowthFilters(), periodRange);
                setItemDraft(empty);
                setItemApplied(empty);
                setItemSearch("");
                setItemStatusFilter([]);
              }}
            />
          ) : null}

          {view === "salesman-mom" ? (
            <SalesmanMomReport
              language={language}
              loading={salesmanLoading}
              measure={effectiveMeasure}
              report={visibleSalesmanReport}
              draft={salesmanDraft}
              catalogs={growthCatalogs}
              applied={salesmanApplied}
              search={salesmanSearch}
              statusFilter={salesmanStatusFilter}
              onSearchChange={setSalesmanSearch}
              onStatusFilterChange={setSalesmanStatusFilter}
              onDraftChange={setSalesmanDraft}
              onApply={() => setSalesmanApplied({ ...salesmanDraft, groupBy: "salesman" })}
              onClear={() => {
                const empty = applyBiReportPeriod(emptySalesmanMomFilters(), periodRange);
                setSalesmanDraft(empty);
                setSalesmanApplied(empty);
                setSalesmanSearch("");
                setSalesmanStatusFilter([]);
              }}
            />
          ) : null}

          {view === "items-sold-at-loss" && isAdminViewer ? (
            <ItemsSoldAtLossReport
              periodRange={periodRange}
              periodLabel={periodRangeLabel}
              labels={{
                title: t("itemsSoldAtLoss"),
                subtitle: t("itemsSoldAtLossSubtitle"),
                accessDenied: t("itemsSoldAtLossAccessDenied"),
                noRows: t("itemsSoldAtLossNoRows"),
                profitMissing: t("itemsSoldAtLossProfitMissing"),
                lines: t("itemsSoldAtLossLines"),
                quantity: t("itemsSoldAtLossQty"),
                price: t("itemsSoldAtLossPrice"),
                sales: t("sales"),
                loss: t("itemsSoldAtLossLoss"),
                voucher: t("itemsSoldAtLossVoucher"),
                voucherType: t("itemsSoldAtLossVoucherType"),
                reference: t("itemsSoldAtLossReference"),
                salesmanCode: t("itemsSoldAtLossSalesmanCode"),
                salesmanName: t("itemsSoldAtLossSalesmanName"),
                customerCode: t("itemsSoldAtLossCustomerCode"),
                customerName: t("itemsSoldAtLossCustomerName"),
                itemCode: t("itemsSoldAtLossItemCode"),
                itemName: t("itemsSoldAtLossItemName"),
                category: t("itemsSoldAtLossCategory"),
                localImport: t("itemsSoldAtLossLocalImport"),
                abcClass: t("itemsSoldAtLossAbc"),
                date: t("itemsSoldAtLossDate"),
                total: t("itemsSoldAtLossTotal"),
                all: t("itemsSoldAtLossAll"),
                refresh: t("itemsSoldAtLossRefresh"),
                loading: t("loading"),
                signIn: "Please login again.",
                loadError: "Unable to load items sold at loss.",
              }}
            />
          ) : null}

          {view === "operations" ? (
          <section id="bi-operations" className="moduleSection">
            <label className="moduleField">
              {t("date")}
              <input
                className="moduleInput"
                type="date"
                value={reportDate}
                onChange={(event) => setReportDate(event.target.value)}
              />
            </label>
          </section>
          ) : null}

          {view === "operations" && loading && (
            <SkeletonHandoff loading skeleton={<TableSkeleton rows={8} columns={6} />} label={t("loading")}>
              <div className="moduleLoading">{t("loading")}</div>
            </SkeletonHandoff>
          )}

          {view === "operations" && !loading && dashboard && (
            <>
              <div className="moduleMetricGrid">
                <section className="moduleMetricCard moduleBusinessKpi--red">
                  <span>{t("redAlerts")}</span>
                  <strong>{dashboard.meta?.redAlerts || 0}</strong>
                </section>
                <section className="moduleMetricCard moduleBusinessKpi--orange">
                  <span>{t("warnings")}</span>
                  <strong>{dashboard.meta?.orangeAlerts || 0}</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("attendance")}</span>
                  <strong>{dashboard.meta?.attendanceRate || 0}%</strong>
                </section>
                <section className="moduleMetricCard">
                  <span>{t("customersDue")}</span>
                  <strong>{dashboard.meta?.customersWithOutstanding || 0}</strong>
                </section>
              </div>
              <div className="moduleBiChartGrid">
                <GrowthChartPanel title={t("alertMix")}>
                  <GrowthSignalChart
                    counts={{
                      red: Number(dashboard.meta?.redAlerts || 0),
                      orange: Number(dashboard.meta?.orangeAlerts || 0),
                    }}
                    labels={{ red: t("redAlerts"), orange: t("warnings") }}
                  />
                </GrowthChartPanel>
                <GrowthChartPanel title={t("activityChart")}>
                  <GrowthBarChart
                    items={[
                      { key: "attendance", label: t("attendance"), value: Number(dashboard.meta?.attendanceRate || 0), display: `${dashboard.meta?.attendanceRate || 0}%` },
                      { key: "due", label: t("customersDue"), value: Number(dashboard.meta?.customersWithOutstanding || 0) },
                    ]}
                  />
                </GrowthChartPanel>
              </div>

              <section className="moduleSection">
                <div className="moduleSectionHeader">
                  <h2>{t("redAlerts")}</h2>
                </div>
                {redAlerts.length === 0 ? (
                  <div className="moduleHint">{t("noAlerts")}</div>
                ) : (
                  <div className="moduleBusinessAlertList">
                    {redAlerts.map((alert) => (
                      <article key={alert.code} className={`moduleBusinessAlert ${alertClass(alert.severity)}`}>
                        <div className="moduleBusinessAlertBody">
                          <strong>{alert.title}</strong>
                          <p>{alert.detail}</p>
                          {Array.isArray(alert.names) && alert.names.length > 0 ? (
                            <p className="moduleCode">{alert.names.join(", ")}{alert.count > alert.names.length ? ` +${alert.count - alert.names.length} more` : ""}</p>
                          ) : null}
                        </div>
                        {alert.actionHref ? (
                          <Link href={alert.actionHref} className="moduleInlineButton moduleActionButton">
                            {alert.actionLabel || t("takeAction")}
                          </Link>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="moduleSection">
                <div className="moduleSectionHeader">
                  <h2>{t("warnings")}</h2>
                </div>
                {orangeAlerts.length === 0 ? (
                  <div className="moduleHint">{t("noWarnings")}</div>
                ) : (
                  <div className="moduleBusinessAlertList">
                    {orangeAlerts.map((alert) => (
                      <article key={alert.code} className={`moduleBusinessAlert ${alertClass(alert.severity)}`}>
                        <div className="moduleBusinessAlertBody">
                          <strong>{alert.title}</strong>
                          <p>{alert.detail}</p>
                        </div>
                        {alert.actionHref ? (
                          <Link href={alert.actionHref} className="moduleInlineButton moduleActionButton">
                            {alert.actionLabel || t("takeAction")}
                          </Link>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="moduleSection">
                <div className="moduleSectionHeader">
                  <h2>{t("kpis")}</h2>
                </div>
                <div className="moduleMetricGrid">
                  {(dashboard.kpis || []).map((kpi) => (
                    <section key={kpi.key} className={`moduleMetricCard ${kpiClass(kpi.status)}`}>
                      <span>{kpi.label}</span>
                      <strong>{kpi.display}</strong>
                    </section>
                  ))}
                </div>
                <GrowthChartPanel title={t("moneyChart")}>
                  <GrowthBarChart
                    items={(dashboard.kpis || [])
                      .filter((kpi) => ["sales_today", "sales_mtd", "collected_today", "collected_mtd", "outstanding_total", "outstanding_90plus"].includes(kpi.key))
                      .map((kpi) => ({
                        key: kpi.key,
                        label: kpi.label,
                        value: kpi.value,
                        display: kpi.display,
                        status: kpi.status,
                      }))}
                  />
                </GrowthChartPanel>
                <GrowthChartPanel title={t("activityChart")}>
                  <GrowthBarChart
                    items={(dashboard.kpis || [])
                      .filter((kpi) => !["sales_today", "sales_mtd", "collected_today", "collected_mtd", "outstanding_total", "outstanding_90plus"].includes(kpi.key))
                      .map((kpi) => ({
                        key: kpi.key,
                        label: kpi.label,
                        value: kpi.value,
                        display: kpi.display,
                        status: kpi.status,
                      }))}
                  />
                </GrowthChartPanel>
                {dashboard.meta?.outstandingUploadedAt ? (
                  <div className="moduleHint">
                    {t("outstandingFile")}: {dashboard.meta.outstandingFileName || "-"} ({String(dashboard.meta.outstandingUploadedAt).slice(0, 10)})
                  </div>
                ) : null}
              </section>

              <section className="moduleSection">
                <div className="moduleSectionHeader">
                  <h2>{t("quickLinks")}</h2>
                </div>
                <div className="moduleInlineStack moduleActionStack">
                  <AccessibleHeaderLink moduleKey="userActivity" href={`/management/user-activity?date=${reportDate}`} className="moduleInlineButton moduleActionButton">
                    User Activity
                  </AccessibleHeaderLink>
                  <AccessibleHeaderLink moduleKey="dailyVisitReport" href={`/management/daily-visit-report?date=${reportDate}`} className="moduleInlineButton moduleActionButton">
                    Daily Visit Report
                  </AccessibleHeaderLink>
                  <AccessibleHeaderLink moduleKey="collectionReport" href={`/management/collection-report?date=${reportDate}`} className="moduleInlineButton moduleActionButton">
                    Collection Report
                  </AccessibleHeaderLink>
                  <AccessibleHeaderLink moduleKey="pendingOrders" href="/management/pending-orders" className="moduleInlineButton moduleActionButton">
                    Pending Orders
                  </AccessibleHeaderLink>
                  <AccessibleHeaderLink moduleKey="paymentCollections" href="/management/payment-collections" className="moduleInlineButton moduleActionButton">
                    Collections
                  </AccessibleHeaderLink>
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
