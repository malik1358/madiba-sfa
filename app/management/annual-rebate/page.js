"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { fetchJsonWithTimeout, resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Annual Rebate", ar: "الخصم السنوي" },
  subtitle: {
    en: "2027 customer rebate scheme on credit sales — offer against outstanding balances.",
    ar: "نظام الخصم السنوي للعملاء 2027 على المبيعات الآجلة — عرض مقابل المستحقات.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  year: { en: "Year", ar: "السنة" },
  calculate: { en: "Calculate", ar: "احتساب" },
  refresh: { en: "Refresh", ar: "تحديث" },
  onlyRebate: { en: "Only with rebate > 0", ar: "فقط من لديهم خصم > 0" },
  loading: { en: "Calculating annual rebates…", ar: "جاري احتساب الخصم السنوي…" },
  accessDenied: {
    en: "Only admin, manager, or invoice maker can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  noRows: {
    en: "No outstanding customers match this filter.",
    ar: "لا يوجد عملاء بمستحقات مطابقون لهذا الفلتر.",
  },
  rules: {
    en: "Credit sales only (cash excluded). Targets are separate per category. Cosmetic (also Stationery + Fragrance): 1–4%. Paper (also Office + POS Supplies): 0.25–1%. Gloves and lighter (also Sundry): 0.25–1%. Local items: 0.25–1%. Use the rebate figure when asking the customer to settle outstanding.",
    ar: "المبيعات الآجلة فقط (النقدي مستبعد). الأهداف منفصلة لكل فئة. مستحضرات التجميل (ومعها القرطاسية والعطور): 1–4%. الورق (ومعه اللوازم المكتبية ونقاط البيع): 0.25–1%. القفازات والولاعات (ومعهما المتنوع): 0.25–1%. المحلي: 0.25–1%. استخدم رقم الخصم عند طلب سداد المستحقات.",
  },
  customers: { en: "Customers", ar: "العملاء" },
  withRebate: { en: "With rebate", ar: "لديهم خصم" },
  totalOutstanding: { en: "Total outstanding", ar: "إجمالي المستحقات" },
  totalRebate: { en: "Total rebate", ar: "إجمالي الخصم" },
  creditSales: { en: "Credit sales", ar: "المبيعات الآجلة" },
  code: { en: "Code", ar: "الكود" },
  name: { en: "Customer", ar: "العميل" },
  salesman: { en: "Salesman", ar: "المندوب" },
  outstanding: { en: "Outstanding", ar: "المستحق" },
  rebate: { en: "Rebate", ar: "الخصم" },
  coverage: { en: "Rebate % of OS", ar: "الخصم % من المستحق" },
  after: { en: "OS after rebate", ar: "المستحق بعد الخصم" },
  cosmetic: { en: "Cosmetic sales", ar: "مبيعات التجميل" },
  paper: { en: "Paper sales", ar: "مبيعات الورق" },
  gloves: { en: "Gloves/Sundry sales", ar: "مبيعات القفازات/المتنوع" },
  local: { en: "Local sales", ar: "مبيعات المحلي" },
  period: { en: "Period", ar: "الفترة" },
  uploaded: { en: "Outstanding file", ar: "ملف المستحقات" },
  total: { en: "Total", ar: "الإجمالي" },
  hint: {
    en: "Sorted by rebate (highest first). Export or filter columns to build the collection offer list.",
    ar: "مرتّب حسب الخصم (الأعلى أولاً). صدّر أو صفِّ الأعمدة لبناء قائمة عرض التحصيل.",
  },
};

const FILTER_KEYS = [
  "customerCode",
  "customerName",
  "salesman",
  "outstanding",
  "creditSalesTotal",
  "rebateTotal",
  "coveragePct",
  "afterRebateOutstanding",
  "cosmeticSales",
  "paperSales",
  "glovesSales",
  "localSales",
];

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function currentSchemeYear() {
  return 2026;
}

export default function AnnualRebatePage() {
  const { language } = useAppLanguage();
  const t = translate(language, TEXT);
  const { access, loading: accessLoading } = useModuleAccess();
  const supabaseClient = getSupabaseClient();
  const canAccess = access.canAccess("annualRebate");

  const [year, setYear] = useState(String(currentSchemeYear()));
  const [onlyWithRebate, setOnlyWithRebate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      if (!supabase) throw new Error(TEXT.signIn.en);
      const session = await resolveAuthSession(supabase);
      if (!session?.access_token) throw new Error(TEXT.signIn.en);
      const params = new URLSearchParams({
        year: String(year || currentSchemeYear()),
      });
      if (onlyWithRebate) params.set("onlyWithRebate", "1");
      const { response, payload } = await fetchJsonWithTimeout(
        `/api/annual-rebate?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        },
        280000,
      );
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || "Unable to calculate.");
      }
      setReport(payload);
    } catch (err) {
      setReport(null);
      setError(err?.message || "Unable to calculate.");
    } finally {
      setLoading(false);
    }
  }, [onlyWithRebate, year]);

  useEffect(() => {
    if (accessLoading || !canAccess || !supabaseClient) return undefined;
    loadReport();
    return undefined;
  }, [accessLoading, canAccess, loadReport, supabaseClient]);

  const rows = report?.rows || [];
  const valueOf = useCallback((row, key) => {
    if (key === "customerCode") return row.customerCode;
    if (key === "customerName") return row.customerName;
    if (key === "salesman") return row.salesman || "—";
    return row[key];
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, FILTER_KEYS, valueOf);

  const totals = useMemo(() => {
    const source = visibleRows.length === rows.length ? report?.totals : null;
    if (source) return source;
    return visibleRows.reduce((acc, row) => {
      acc.customers += 1;
      acc.outstanding += Number(row.outstanding) || 0;
      acc.creditSalesTotal += Number(row.creditSalesTotal) || 0;
      acc.rebateTotal += Number(row.rebateTotal) || 0;
      acc.customersWithRebate += Number(row.rebateTotal) > 0 ? 1 : 0;
      return acc;
    }, {
      customers: 0,
      customersWithRebate: 0,
      outstanding: 0,
      creditSalesTotal: 0,
      rebateTotal: 0,
    });
  }, [report?.totals, rows.length, visibleRows]);

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Annual Rebate unavailable"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to calculate annual rebates."
      />
    );
  }

  if (accessLoading) {
    return <main className="modulePage"><p className="moduleMuted">{t("loading")}</p></main>;
  }

  if (!canAccess) {
    return (
      <main className="modulePage">
        <p className="moduleError">{t("accessDenied")}</p>
        <Link href="/management">{t("back")}</Link>
      </main>
    );
  }

  return (
    <MorningAttendanceGate>
      <main className="modulePage">
        <header className="moduleHeader">
          <div>
            <p className="moduleEyebrow">
              <Link href="/management">{t("back")}</Link>
            </p>
            <h1>{t("title")}</h1>
            <p className="moduleSubtitle">{t("subtitle")}</p>
          </div>
          <AppLanguageSwitch />
        </header>

        <section className="moduleCard">
          <p className="moduleHint">{t("rules")}</p>
          <div className="moduleToolbar">
            <label className="moduleField">
              <span>{t("year")}</span>
              <input
                type="number"
                min="2024"
                max="2030"
                value={year}
                onChange={(event) => setYear(event.target.value)}
              />
            </label>
            <label className="moduleField">
              <span>
                <input
                  type="checkbox"
                  checked={onlyWithRebate}
                  onChange={(event) => setOnlyWithRebate(event.target.checked)}
                />
                {" "}
                {t("onlyRebate")}
              </span>
            </label>
            <button type="button" className="moduleButton" onClick={loadReport} disabled={loading}>
              {loading ? t("loading") : t("calculate")}
            </button>
          </div>
          {error ? <p className="moduleError">{error}</p> : null}
          {report ? (
            <p className="moduleMuted">
              {t("period")}: {report.dateFrom} → {report.dateTo}
              {report.outstandingUploadedAt ? ` · ${t("uploaded")}: ${String(report.outstandingUploadedAt).slice(0, 19)}` : ""}
            </p>
          ) : null}
        </section>

        {report ? (
          <section className="moduleSummaryGrid">
            <article className="moduleSummaryCard">
              <h2>{t("customers")}</h2>
              <p>{totals.customers}</p>
            </article>
            <article className="moduleSummaryCard">
              <h2>{t("withRebate")}</h2>
              <p>{totals.customersWithRebate}</p>
            </article>
            <article className="moduleSummaryCard">
              <h2>{t("totalOutstanding")}</h2>
              <p>{money(totals.outstanding)}</p>
            </article>
            <article className="moduleSummaryCard">
              <h2>{t("totalRebate")}</h2>
              <p>{money(totals.rebateTotal)}</p>
            </article>
            <article className="moduleSummaryCard">
              <h2>{t("creditSales")}</h2>
              <p>{money(totals.creditSalesTotal)}</p>
            </article>
          </section>
        ) : null}

        <section className="moduleCard">
          <p className="moduleHint">{t("hint")}</p>
          {loading && !report ? <p className="moduleMuted">{t("loading")}</p> : null}
          {!loading && report && !visibleRows.length ? <p className="moduleMuted">{t("noRows")}</p> : null}
          {visibleRows.length ? (
            <ExportableTable
              filename={`annual-rebate-${year}`}
              sheetName="Annual Rebate"
              className="moduleTableWrap moduleBiTableWrap"
            >
              <table className="moduleTable moduleBiTable">
                <thead>
                  <tr>
                    <BiExcelHead label={t("code")} filterKey="customerCode" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("name")} filterKey="customerName" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("salesman")} filterKey="salesman" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("outstanding")} filterKey="outstanding" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("creditSales")} filterKey="creditSalesTotal" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={`${year} ${t("rebate")}`} filterKey="rebateTotal" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("coverage")} filterKey="coveragePct" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("after")} filterKey="afterRebateOutstanding" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("cosmetic")} filterKey="cosmeticSales" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("paper")} filterKey="paperSales" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("gloves")} filterKey="glovesSales" filters={filters} options={options} onChange={setFilter} />
                    <BiExcelHead label={t("local")} filterKey="localSales" filters={filters} options={options} onChange={setFilter} />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <tr key={row.customerCode}>
                      <td>{row.customerCode}</td>
                      <td>{row.customerName}</td>
                      <td>{row.salesman || "—"}</td>
                      <td className="moduleNum">{money(row.outstanding)}</td>
                      <td className="moduleNum">{money(row.creditSalesTotal)}</td>
                      <td className={`moduleNum ${Number(row.rebateTotal) > 0 ? "moduleBiMonthCell--up" : ""}`}>
                        {money(row.rebateTotal)}
                      </td>
                      <td className="moduleNum">{money(row.coveragePct)}%</td>
                      <td className="moduleNum">{money(row.afterRebateOutstanding)}</td>
                      <td className="moduleNum">{money(row.cosmeticSales)}</td>
                      <td className="moduleNum">{money(row.paperSales)}</td>
                      <td className="moduleNum">{money(row.glovesSales)}</td>
                      <td className="moduleNum">{money(row.localSales)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="moduleBiTotalCol">
                    <td colSpan={3}>{t("total")}</td>
                    <td className="moduleNum">{money(totals.outstanding)}</td>
                    <td className="moduleNum">{money(totals.creditSalesTotal)}</td>
                    <td className="moduleNum">{money(totals.rebateTotal)}</td>
                    <td colSpan={6} />
                  </tr>
                </tfoot>
              </table>
            </ExportableTable>
          ) : null}
        </section>
      </main>
    </MorningAttendanceGate>
  );
}
