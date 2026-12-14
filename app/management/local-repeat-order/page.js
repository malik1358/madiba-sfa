"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import {
  LOCAL_REPEAT_ORDER_CITIES,
  LOCAL_REPEAT_ORDER_FILTER_KEYS,
  localRepeatCityLabel,
} from "../../lib/localRepeatOrder.js";
import { getSupabaseClient } from "../../lib/supabase";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Repeat Order (Local)", ar: "طلب تكرار (محلي)" },
  subtitle: {
    en: "Local items (non-A0) excluding building material, evaluated separately for Riyadh, Dammam, and Jeddah. Average monthly sales for that city = max(7d×4, 15d×2, 30d, highest month in last 12 months). Suggest reorder when that city's stock is below one month of its average. Riyadh stock includes Store/Dukan.",
    ar: "الأصناف المحلية (غير A0) باستثناء مواد البناء، لكل مدينة على حدة: الرياض والدمام وجدة. متوسط المبيعات الشهري للمدينة = الأكبر بين (7 أيام×4، 15 يوم×2، 30 يوم، أعلى شهر خلال 12 شهرًا). يُقترح التكرار عندما يكون مخزون تلك المدينة أقل من شهر واحد من متوسطها. مخزون الرياض يشمل المتجر.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading report...", ar: "جاري تحميل التقرير..." },
  refresh: { en: "Refresh", ar: "تحديث" },
  showOk: { en: "Show covered items", ar: "إظهار الأصناف المغطاة" },
  hideOk: { en: "Reorder only", ar: "التكرار فقط" },
  allCities: { en: "All cities", ar: "كل المدن" },
  city: { en: "City", ar: "المدينة" },
  code: { en: "Item code", ar: "رمز الصنف" },
  item: { en: "Item", ar: "الصنف" },
  category: { en: "Category", ar: "الفئة" },
  qty7: { en: "7d qty", ar: "كمية 7 أيام" },
  qty15: { en: "15d qty", ar: "كمية 15 يوم" },
  qty30: { en: "30d qty", ar: "كمية 30 يوم" },
  marker7: { en: "7d × 4", ar: "7 أيام × 4" },
  marker15: { en: "15d × 2", ar: "15 يوم × 2" },
  marker30: { en: "30d", ar: "30 يوم" },
  peakMonth: { en: "12m peak", ar: "ذروة 12 شهر" },
  average: { en: "Avg monthly", ar: "المتوسط الشهري" },
  source: { en: "Source", ar: "المصدر" },
  stock: { en: "City stock", ar: "مخزون المدينة" },
  cover: { en: "Cover mo", ar: "التغطية (شهر)" },
  suggest: { en: "Suggest qty", ar: "الكمية المقترحة" },
  total: { en: "Total", ar: "الإجمالي" },
  asOf: { en: "As of", ar: "حتى" },
  stockDate: { en: "EOD stock", ar: "مخزون نهاية اليوم" },
  reorderCount: { en: "Need reorder", ar: "تحتاج تكرار" },
  suggestedTotal: { en: "Suggested qty", ar: "الكمية المقترحة" },
  noRows: {
    en: "No local non-building-material city-lines are below one month of average sales.",
    ar: "لا توجد أصناف محلية (غير مواد البناء) في أي مدينة أقل من شهر واحد من متوسط المبيعات.",
  },
  accessDenied: {
    en: "Only admin, manager, or invoice maker can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  all: { en: "All", ar: "الكل" },
  discontinue: { en: "Discontinue", ar: "إيقاف" },
  discontinuing: { en: "Saving...", ar: "جاري الحفظ..." },
  discontinued: {
    en: "Marked discontinued. Removed from this report and kept in the Discontinued Items master.",
    ar: "تم الإيقاف. أُزيل من هذا التقرير وحُفظ في سجل الأصناف المتوقفة.",
  },
  master: { en: "Discontinued master", ar: "سجل المتوقف" },
  actions: { en: "Actions", ar: "إجراءات" },
};

function formatQty(value) {
  if (value == null || value === "") return "—";
  return Number(value || 0).toLocaleString("en-SA", {
    maximumFractionDigits: 3,
  });
}

function formatCover(value) {
  if (value == null || value === "") return "—";
  return Number(value).toLocaleString("en-SA", {
    maximumFractionDigits: 2,
  });
}

function cellValue(row, key) {
  if (key === "city") return row.cityLabel || localRepeatCityLabel(row.city) || "";
  if (key === "itemCode") return row.itemCode || "";
  if (key === "itemName") return row.itemName || "";
  if (key === "category") return row.category || "";
  if (key === "qty7") return formatQty(row.qty7);
  if (key === "qty15") return formatQty(row.qty15);
  if (key === "qty30") return formatQty(row.qty30);
  if (key === "marker7") return formatQty(row.marker7);
  if (key === "marker15") return formatQty(row.marker15);
  if (key === "marker30") return formatQty(row.marker30);
  if (key === "peakMonth12m") return formatQty(row.peakMonth12m);
  if (key === "averageMonthly") return formatQty(row.averageMonthly);
  if (key === "averageSource") return row.averageSourceLabel || row.averageSource || "";
  if (key === "stockQty") return formatQty(row.stockQty);
  if (key === "coverMonths") return formatCover(row.coverMonths);
  if (key === "suggestedQty") return formatQty(row.suggestedQty);
  return "";
}

export default function LocalRepeatOrderPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [includeOk, setIncludeOk] = useState(false);
  const [activeCity, setActiveCity] = useState("all");
  const [report, setReport] = useState(null);
  const [busyCode, setBusyCode] = useState("");
  const [actionMessage, setActionMessage] = useState("");

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) {
        setSignedOut(true);
        return;
      }
      setSignedOut(false);
      const response = await fetch(
        `/api/local-repeat-order?includeOk=${includeOk ? "1" : "0"}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        },
      );
      const payload = await response.json();
      if (response.status === 403) {
        setAccessDenied(true);
        return;
      }
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load the report.");
      }
      setReport(payload);
    } catch (err) {
      setError(err.message || "Unable to load the report.");
    } finally {
      setLoading(false);
    }
  }, [includeOk]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const discontinueItem = useCallback(async (row) => {
    const code = String(row?.itemCode || "").trim().toUpperCase();
    if (!code || busyCode) return;
    setBusyCode(code);
    setActionMessage("");
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) {
        setSignedOut(true);
        return;
      }
      const response = await fetch("/api/admin/discontinued-items", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          itemCode: code,
          itemName: row?.itemName || "",
          reason: "Discontinued from Repeat Order (Local)",
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to discontinue item.");
      }
      setReport((current) => {
        if (!current) return current;
        const nextRows = (current.rows || []).filter(
          (entry) => String(entry.itemCode || "").trim().toUpperCase() !== code,
        );
        return { ...current, rows: nextRows };
      });
      setActionMessage(t("discontinued"));
      await loadReport();
    } catch (err) {
      setError(err.message || "Unable to discontinue item.");
    } finally {
      setBusyCode("");
    }
  }, [busyCode, loadReport, t]);

  const allRows = useMemo(() => (Array.isArray(report?.rows) ? report.rows : []), [report]);
  const rows = useMemo(() => {
    if (activeCity === "all") return allRows;
    return allRows.filter((row) => row.city === activeCity);
  }, [allRows, activeCity]);

  const filterValueOf = useMemo(() => (row, key) => cellValue(row, key), []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(
    rows,
    LOCAL_REPEAT_ORDER_FILTER_KEYS,
    filterValueOf,
  );
  const totals = useMemo(() => {
    let suggestedQty = 0;
    let stockQty = 0;
    let averageMonthly = 0;
    visibleRows.forEach((row) => {
      suggestedQty += Number(row.suggestedQty || 0);
      stockQty += Number(row.stockQty || 0);
      averageMonthly += Number(row.averageMonthly || 0);
    });
    return {
      suggestedQty: Math.round(suggestedQty * 1000) / 1000,
      stockQty: Math.round(stockQty * 1000) / 1000,
      averageMonthly: Math.round(averageMonthly * 1000) / 1000,
    };
  }, [visibleRows]);

  const citySummaryBits = useMemo(() => {
    const byCity = report?.summary?.byCity || {};
    return LOCAL_REPEAT_ORDER_CITIES.map((city) => {
      const count = Number(byCity?.[city]?.reorderCount || 0);
      return `${localRepeatCityLabel(city)} ${count}`;
    }).join(" · ");
  }, [report]);

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Local repeat order unavailable"
        message="Supabase credentials are required for this report."
      />
    );
  }

  if (signedOut || accessDenied) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell">
          <p className="moduleHint">{signedOut ? t("signIn") : t("accessDenied")}</p>
        </div>
      </main>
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
              <Link href="/management/discontinued-items" className="moduleBackLink">{t("master")}</Link>
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{t("title")}</h2>
              <span>{visibleRows.length}</span>
              <button
                type="button"
                className="moduleInlineButton"
                onClick={() => setIncludeOk((value) => !value)}
              >
                {includeOk ? t("hideOk") : t("showOk")}
              </button>
              <button type="button" className="moduleInlineButton" onClick={loadReport}>
                {t("refresh")}
              </button>
            </div>

            <div className="moduleInlineFilters" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <button
                type="button"
                className={`moduleInlineButton${activeCity === "all" ? " is-active" : ""}`}
                onClick={() => setActiveCity("all")}
              >
                {t("allCities")}
              </button>
              {LOCAL_REPEAT_ORDER_CITIES.map((city) => (
                <button
                  key={city}
                  type="button"
                  className={`moduleInlineButton${activeCity === city ? " is-active" : ""}`}
                  onClick={() => setActiveCity(city)}
                >
                  {localRepeatCityLabel(city)}
                  {report?.summary?.byCity?.[city]
                    ? ` (${report.summary.byCity[city].reorderCount})`
                    : ""}
                </button>
              ))}
            </div>

            <p className="moduleHint">
              {t("asOf")}: {report?.asOfDate || "—"}
              {report?.stockDate ? ` · ${t("stockDate")}: ${report.stockDate}` : ""}
              {report?.summary
                ? ` · ${t("reorderCount")}: ${report.summary.reorderCount} · ${t("suggestedTotal")}: ${formatQty(report.summary.suggestedQtyTotal)} · ${citySummaryBits}`
                : ""}
            </p>
            {error ? <p className="moduleHint">{error}</p> : null}
            {actionMessage ? <p className="moduleHint">{actionMessage}</p> : null}
            {loading ? (
              <div className="moduleLoading">{t("loading")}</div>
            ) : rows.length === 0 ? (
              <div className="moduleHint">{t("noRows")}</div>
            ) : (
              <ExportableTable
                filename="local-repeat-order"
                sheetName="Repeat order"
                className="moduleTableWrap moduleBiTableWrap"
              >
                <table className="moduleTable moduleBiTable">
                  <thead>
                    <tr>
                      <BiExcelHead label={t("city")} filterKey="city" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("code")} filterKey="itemCode" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("item")} filterKey="itemName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("category")} filterKey="category" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("qty7")} filterKey="qty7" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("qty15")} filterKey="qty15" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("qty30")} filterKey="qty30" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("marker7")} filterKey="marker7" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("marker15")} filterKey="marker15" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("marker30")} filterKey="marker30" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("peakMonth")} filterKey="peakMonth12m" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("average")} filterKey="averageMonthly" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("source")} filterKey="averageSource" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("stock")} filterKey="stockQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("cover")} filterKey="coverMonths" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
                      <BiExcelHead label={t("suggest")} filterKey="suggestedQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
                      <th>{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.key || `${row.city}-${row.itemCode}`}>
                        <td>{row.cityLabel || localRepeatCityLabel(row.city)}</td>
                        <td>{row.itemCode}</td>
                        <td>{row.itemName}</td>
                        <td>{row.category}</td>
                        <td>{formatQty(row.qty7)}</td>
                        <td>{formatQty(row.qty15)}</td>
                        <td>{formatQty(row.qty30)}</td>
                        <td>{formatQty(row.marker7)}</td>
                        <td>{formatQty(row.marker15)}</td>
                        <td>{formatQty(row.marker30)}</td>
                        <td>{formatQty(row.peakMonth12m)}</td>
                        <td>{formatQty(row.averageMonthly)}</td>
                        <td>{row.averageSourceLabel || row.averageSource}</td>
                        <td>{formatQty(row.stockQty)}</td>
                        <td className={row.needsReorder ? "moduleBiMonthCell--down" : "moduleBiMonthCell--up"}>
                          {formatCover(row.coverMonths)}
                        </td>
                        <td className="moduleBiTotalCol">{formatQty(row.suggestedQty)}</td>
                        <td>
                          <button
                            type="button"
                            className="moduleInlineButton"
                            disabled={Boolean(busyCode)}
                            onClick={() => discontinueItem(row)}
                          >
                            {busyCode === String(row.itemCode || "").trim().toUpperCase()
                              ? t("discontinuing")
                              : t("discontinue")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>{t("total")}</td>
                      <td>{visibleRows.length}</td>
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td>{formatQty(totals.averageMonthly)}</td>
                      <td />
                      <td>{formatQty(totals.stockQty)}</td>
                      <td />
                      <td className="moduleBiTotalCol">{formatQty(totals.suggestedQty)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </ExportableTable>
            )}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
