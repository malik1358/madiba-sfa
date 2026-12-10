"use client";

import { useCallback, useMemo } from "react";
import BiExcelHead, { useBiExcelFilters } from "./BiExcelHead";
import ExportableTable from "../../components/ExportableTable";
import CategoryGrowthFilters, { filterGrowthRows } from "./CategoryGrowthFilters";
import {
  emptyGrowthFilters,
  formatGrowthPercent,
  formatMoneyAmount,
  formatWholePercent,
  growthPercent,
  monthChangeTone,
  monthGridTotals,
  previousMonthKey,
  previousQuarterKey,
  quarterGridTotals,
  quarterLabel,
} from "../../lib/categoryGrowth";
import { buildSalesmanMomRows, resolveMomComparisonMonths, summarizeSalesmanMom } from "../../lib/salesmanMom";
import { buildTeamMomRows } from "../../lib/salesmanTeamMom";
import { translate } from "../../lib/appLanguage";
import GrowthPeriodGrid from "./GrowthPeriodGrid";
import { GrowthChartPanel, GrowthCompareChart, GrowthSignalChart, GrowthTrendChart } from "./GrowthCharts";
import {
  buildCompareChartItems,
  buildPeriodChartModel,
  buildSignalMix,
  chartMonthPeriodLabel,
} from "../../lib/growthCharts";

function formatPreparedAt(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const TEXT = {
  loading: { en: "Opening the prepared sales model...", ar: "جاري فتح نموذج المبيعات الجاهز..." },
  readyModel: {
    en: "Ready from the last sales upload",
    ar: "جاهز من آخر رفع مبيعات",
  },
  staleModel: {
    en: "A newer sales file was uploaded. Showing the last ready model while it refreshes.",
    ar: "تم رفع ملف مبيعات أحدث. يتم عرض آخر نموذج جاهز أثناء التحديث.",
  },
  empty: {
    en: "No uploaded sales found. Import a sales file first, then open this report.",
    ar: "لا توجد مبيعات مرفوعة. استورد ملف المبيعات أولاً ثم افتح هذا التقرير.",
  },
  emptySlice: {
    en: "No salesmen match the current slice.",
    ar: "لا يوجد مندوبون يطابقون الشريحة الحالية.",
  },
  missingTable: {
    en: "Sales table is not available yet, so this report cannot be built.",
    ar: "جدول المبيعات غير متاح بعد، لذلك لا يمكن بناء هذا التقرير.",
  },
  summary: { en: "Salesman month-on-month performance", ar: "أداء المندوب شهراً بعد شهر" },
  summaryHint: {
    en: "Latest complete month vs the month before it. Improving means sales are rising month after month. Current month is MTD only and is not used in the streak.",
    ar: "آخر شهر مكتمل مقابل الشهر السابق. التحسن يعني ارتفاع المبيعات شهراً بعد شهر. الشهر الحالي حتى اليوم فقط ولا يُحسب في التسلسل.",
  },
  summaryHintProfit: {
    en: "Latest complete month vs the month before it. Improving means profit is rising month after month. Current month is MTD only and is not used in the streak.",
    ar: "آخر شهر مكتمل مقابل الشهر السابق. التحسن يعني ارتفاع الربح شهراً بعد شهر. الشهر الحالي حتى اليوم فقط ولا يُحسب في التسلسل.",
  },
  lastMonthProfit: { en: "Last complete month profit", ar: "ربح آخر شهر مكتمل" },
  priorMonthProfit: { en: "Month before profit", ar: "ربح الشهر السابق" },
  mtdProfit: { en: "Current MTD profit", ar: "ربح الحالي حتى اليوم" },
  compareChartProfit: { en: "Last complete month profit vs month before", ar: "ربح آخر شهر مكتمل مقابل الشهر السابق" },
  filterHint: {
    en: "Filter the salesman scorecard by any imported sales field, then Apply.",
    ar: "صفّ بطاقة المندوبين بأي حقل مبيعات ثم اضغط تطبيق.",
  },
  salesmen: { en: "Salesmen", ar: "المندوبون" },
  teams: { en: "Teams", ar: "الفرق" },
  teamSummary: { en: "Team month-on-month performance", ar: "أداء الفريق شهراً بعد شهر" },
  teamSummaryHint: {
    en: "Each team is the first-level leader plus the people who report to that leader, including inactive mapped staff. People with no boss stay as their own row. TRENDYOL and NOON are Ecom sales. Voucher type Riyadh Store Sales is Store sales.",
    ar: "كل فريق هو القائد ومن يتبعه، بمن فيهم غير النشطين المربوطين. من بلا مدير يظهر وحده. ترينديول ونون مبيعات إلكترونية. نوع السند Riyadh Store Sales مبيعات المتجر.",
  },
  teamScorecard: { en: "Team month-on-month scorecard", ar: "بطاقة الفريق شهراً بعد شهر" },
  team: { en: "Team", ar: "الفريق" },
  people: { en: "People", ar: "الأفراد" },
  teamMonthly: { en: "Team last 12 months", ar: "الفريق آخر 12 شهراً" },
  teamQuarterly: { en: "Team last 8 quarters", ar: "الفريق آخر 8 أرباع" },
  teamAlerts: { en: "Teams not improving", ar: "فرق لا تتحسن" },
  noTeamAlerts: { en: "No team is flagged as not improving.", ar: "لا يوجد فريق مُعلَّم بأنه لا يتحسن." },
  improving: { en: "Improving", ar: "يتحسن" },
  slipping: { en: "Slipping / flat", ar: "يتراجع / ثابت" },
  notImproving: { en: "Not improving", ar: "لا يتحسن" },
  redAlerts: { en: "Salesmen not improving", ar: "مندوبون لا يتحسنون" },
  noAlerts: { en: "No salesman is flagged as not improving.", ar: "لا يوجد مندوب مُعلَّم بأنه لا يتحسن." },
  scorecard: { en: "Month-on-month scorecard", ar: "بطاقة شهر بعد شهر" },
  salesman: { en: "Salesman", ar: "المندوب" },
  lastMonth: { en: "Last complete month", ar: "آخر شهر مكتمل" },
  priorMonth: { en: "Month before", ar: "الشهر السابق" },
  mom: { en: "MoM", ar: "مقابل الشهر السابق" },
  avgMom: { en: "Avg MoM (6 mo)", ar: "متوسط النمو (6 أشهر)" },
  upMonths: { en: "Up months", ar: "أشهر صاعدة" },
  downMonths: { en: "Down months", ar: "أشهر هابطة" },
  streak: { en: "Streak", ar: "التسلسل" },
  mtd: { en: "Current MTD", ar: "الحالي حتى اليوم" },
  signal: { en: "Measure", ar: "القياس" },
  monthly: { en: "Last 12 months", ar: "آخر 12 شهراً" },
  quarterly: { en: "Last 8 quarters", ar: "آخر 8 أرباع" },
  total: { en: "Total", ar: "الإجمالي" },
  monthlyHint: {
    en: "Green is higher than the previous month. Red is lower. The current month is month-to-date only.",
    ar: "الأخضر أعلى من الشهر السابق. الأحمر أقل. الشهر الحالي حتى اليوم فقط.",
  },
  quarterlyHint: {
    en: "Green is higher than the previous quarter. Red is lower. The current quarter is quarter-to-date only.",
    ar: "الأخضر أعلى من الربع السابق. الأحمر أقل. الربع الحالي حتى اليوم فقط.",
  },
  chartHint: {
    en: "Hover a period for amounts. Click a name to hide or show that line. Charts follow the current filters.",
    ar: "مرّر على الفترة لمشاهدة المبالغ. انقر اسماً لإخفاء الخط أو إظهاره. الرسوم تتبع التصفية الحالية.",
  },
  monthChartHint: {
    en: "Hover a period for amounts. Click a name to hide or show that line. The open month on this chart uses the KPI open-month estimate (actual ÷ workday pace), not raw MTD. Tables still show MTD.",
    ar: "مرّر على الفترة لمشاهدة المبالغ. انقر اسماً لإخفاء الخط أو إظهاره. الشهر المفتوح في هذا الرسم يستخدم تقدير مؤشر الأداء حسب الوتيرة (الفعلي ÷ وتيرة أيام العمل)، وليس حتى اليوم الخام. الجداول تبقى حتى اليوم.",
  },
  compareChart: { en: "Last complete month vs month before", ar: "آخر شهر مكتمل مقابل الشهر السابق" },
  signalChart: { en: "Measure mix", ar: "مزيج القياس" },
  trendChart: { en: "Trend", ar: "الاتجاه" },
};

const STATUS_OPTIONS = [
  { key: "green", en: "Improving", ar: "يتحسن" },
  { key: "orange", en: "Slipping / flat", ar: "يتراجع / ثابت" },
  { key: "red", en: "Not improving", ar: "لا يتحسن" },
  { key: "neutral", en: "Limited history", ar: "تاريخ محدود" },
];

function statusClass(status) {
  if (status === "red") return "moduleKpiStatus moduleKpiStatus--behind";
  if (status === "orange") return "moduleKpiStatus moduleKpiStatus--onTrack";
  if (status === "green") return "moduleKpiStatus moduleKpiStatus--achieved";
  return "moduleKpiStatus moduleKpiStatus--neutral";
}

function trendClass(value) {
  if (value == null || !Number.isFinite(value)) return "";
  if (value <= -15) return "moduleBiMonthCell--down moduleBiTrend--downHard";
  if (value < 0) return "moduleBiMonthCell--down moduleBiTrend--down";
  if (value >= 5) return "moduleBiMonthCell--up moduleBiTrend--up";
  return "";
}

function periodCellClass(tone) {
  return tone ? `moduleBiMonthCell--${tone}` : "";
}

function monthLabel(month, currentMonth) {
  const match = String(month || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return month || "—";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  const label = date.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
  return month === currentMonth ? `${label} MTD` : label;
}

function streakLabel(row) {
  if (row.improvingStreak >= 2) return `${row.improvingStreak} up`;
  if (row.decliningStreak >= 2) return `${row.decliningStreak} down`;
  if (row.improvingStreak === 1) return "1 up";
  if (row.decliningStreak === 1) return "1 down";
  return "—";
}

function MomScorecardTable({
  filename,
  sheetName,
  nameHeader,
  rows,
  latestCompleteMonth,
  priorCompleteMonth,
  showPeople = false,
  peopleHeader = "People",
  t,
}) {
  const lastMonthHeader = latestCompleteMonth
    ? `${t("lastMonth")} (${monthLabel(latestCompleteMonth, "")})`
    : t("lastMonth");
  const priorMonthHeader = priorCompleteMonth
    ? `${t("priorMonth")} (${monthLabel(priorCompleteMonth, "")})`
    : t("priorMonth");
  const keys = useMemo(
    () => ["name", ...(showPeople ? ["people"] : []), "latest", "prior", "mom", "avgMom", "up", "down", "streak", "mtd", "signal"],
    [showPeople],
  );
  const valueOf = useCallback((row, key) => {
    if (key === "name") return row.label || "-";
    if (key === "people") return String(row.memberCount || 0);
    if (key === "latest") return row.latestCompleteAmount ? formatMoneyAmount(row.latestCompleteAmount) : "—";
    if (key === "prior") return row.priorMonthAmount ? formatMoneyAmount(row.priorMonthAmount) : "—";
    if (key === "mom") return formatGrowthPercent(row.momPercent);
    if (key === "avgMom") return formatGrowthPercent(row.avgMomPercent);
    if (key === "up") return String(row.upMonths ?? "—");
    if (key === "down") return String(row.downMonths ?? "—");
    if (key === "streak") return streakLabel(row);
    if (key === "mtd") return row.mtdAmount ? formatMoneyAmount(row.mtdAmount) : "—";
    return row.trajectory?.label || "—";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, keys, valueOf);
  const footer = useMemo(() => ({
    people: visibleRows.reduce((sum, row) => sum + Number(row.memberCount || 0), 0),
    latest: visibleRows.reduce((sum, row) => sum + Number(row.latestCompleteAmount || 0), 0),
    prior: visibleRows.reduce((sum, row) => sum + Number(row.priorMonthAmount || 0), 0),
    mtd: visibleRows.reduce((sum, row) => sum + Number(row.mtdAmount || 0), 0),
  }), [visibleRows]);
  return (
    <ExportableTable filename={filename} sheetName={sheetName} className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead label={nameHeader} filterKey="name" options={options} filters={filters} onChange={setFilter} />
            {showPeople ? (
              <BiExcelHead label={peopleHeader} filterKey="people" options={options} filters={filters} onChange={setFilter} />
            ) : null}
            <BiExcelHead label={lastMonthHeader} filterKey="latest" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={priorMonthHeader} filterKey="prior" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("mom")} filterKey="mom" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("avgMom")} filterKey="avgMom" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("upMonths")} filterKey="up" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("downMonths")} filterKey="down" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("streak")} filterKey="streak" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("mtd")} filterKey="mtd" options={options} filters={filters} onChange={setFilter} />
            <BiExcelHead label={t("signal")} filterKey="signal" options={options} filters={filters} onChange={setFilter} />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={row.label}>
              <td>{row.label}</td>
              {showPeople ? <td>{row.memberCount || 0}</td> : null}
              <td className={periodCellClass(monthChangeTone(row.latestCompleteAmount, row.priorMonthAmount, row.priorMonthAmount != null))}>
                <span className="moduleBiAmountDelta">
                  <strong>{row.latestCompleteAmount ? formatMoneyAmount(row.latestCompleteAmount) : "—"}</strong>
                  {row.priorMonthAmount != null ? <em>{formatWholePercent(growthPercent(row.latestCompleteAmount, row.priorMonthAmount))}</em> : null}
                </span>
              </td>
              <td>{row.priorMonthAmount ? formatMoneyAmount(row.priorMonthAmount) : "—"}</td>
              <td className={trendClass(row.momPercent)}>{formatGrowthPercent(row.momPercent)}</td>
              <td className={trendClass(row.avgMomPercent)}>{formatGrowthPercent(row.avgMomPercent)}</td>
              <td className="moduleBiMonthCell--up">{row.upMonths}</td>
              <td className="moduleBiMonthCell--down">{row.downMonths}</td>
              <td className={row.improvingStreak >= 1 ? "moduleBiMonthCell--up" : row.decliningStreak >= 1 ? "moduleBiMonthCell--down" : ""}>{streakLabel(row)}</td>
              <td className={periodCellClass(monthChangeTone(row.mtdAmount, row.latestCompleteAmount, row.latestCompleteAmount != null))}>
                <span className="moduleBiAmountDelta">
                  <strong>{row.mtdAmount ? formatMoneyAmount(row.mtdAmount) : "—"}</strong>
                  {row.latestCompleteAmount != null ? <em>{formatWholePercent(growthPercent(row.mtdAmount, row.latestCompleteAmount))}</em> : null}
                </span>
              </td>
              <td>
                <span className={statusClass(row.trajectory.status)}>{row.trajectory.label}</span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="moduleBiTotalRow">
            <td>{t("total")}</td>
            {showPeople ? <td>{footer.people || "—"}</td> : null}
            <td className="moduleBiTotalCol">
              <span className="moduleBiAmountDelta">
                <strong>{footer.latest ? formatMoneyAmount(footer.latest) : "—"}</strong>
                {footer.prior ? <em>{formatWholePercent(growthPercent(footer.latest, footer.prior))}</em> : null}
              </span>
            </td>
            <td className="moduleBiTotalCol">{footer.prior ? formatMoneyAmount(footer.prior) : "—"}</td>
            <td>—</td>
            <td>—</td>
            <td>—</td>
            <td>—</td>
            <td>—</td>
            <td className="moduleBiTotalCol">
              <span className="moduleBiAmountDelta">
                <strong>{footer.mtd ? formatMoneyAmount(footer.mtd) : "—"}</strong>
                {footer.latest ? <em>{formatWholePercent(growthPercent(footer.mtd, footer.latest))}</em> : null}
              </span>
            </td>
            <td>—</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function translateForMeasure(language, dictionary, measure) {
  const t = translate(language, dictionary);
  return (key) => {
    if (measure === "profit") {
      const profitLabel = t(`${key}Profit`);
      if (profitLabel !== `${key}Profit`) return profitLabel;
    }
    return t(key);
  };
}

export default function SalesmanMomReport({
  language,
  loading,
  report,
  measure = "sales",
  draft,
  catalogs,
  applied,
  search,
  statusFilter,
  onSearchChange,
  onStatusFilterChange,
  onDraftChange,
  onApply,
  onClear,
}) {
  const amountMeasure = measure === "profit" || report?.measure === "profit" ? "profit" : "sales";
  const t = translateForMeasure(language, TEXT, amountMeasure);
  const allRows = useMemo(() => buildSalesmanMomRows(report || {}), [report]);
  const teamRows = useMemo(() => buildTeamMomRows(report || {}), [report]);
  const visibleRows = useMemo(
    () => filterGrowthRows(allRows, {
      search,
      statusFilter,
      statusOf: (row) => row.trajectory?.status,
    }),
    [allRows, search, statusFilter],
  );
  const visibleTeamRows = useMemo(
    () => filterGrowthRows(teamRows, {
      search,
      statusFilter,
      statusOf: (row) => row.trajectory?.status,
    }),
    [teamRows, search, statusFilter],
  );
  const summary = useMemo(() => summarizeSalesmanMom(allRows), [allRows]);
  const teamSummary = useMemo(() => summarizeSalesmanMom(teamRows), [teamRows]);
  const recentMonths = report?.recentMonths || [];
  const currentMonth = report?.currentMonth || "";
  const recentQuarters = report?.recentQuarters || [];
  const currentQuarter = report?.currentQuarter || "";
  const monthTotals = useMemo(
    () => monthGridTotals(visibleRows, recentMonths),
    [visibleRows, recentMonths],
  );
  const quarterTotals = useMemo(
    () => quarterGridTotals(visibleRows, recentQuarters),
    [visibleRows, recentQuarters],
  );
  const teamMonthTotals = useMemo(
    () => monthGridTotals(visibleTeamRows, recentMonths),
    [visibleTeamRows, recentMonths],
  );
  const teamQuarterTotals = useMemo(
    () => quarterGridTotals(visibleTeamRows, recentQuarters),
    [visibleTeamRows, recentQuarters],
  );
  const { latestCompleteMonth, priorCompleteMonth } = resolveMomComparisonMonths(report || {});
  const salesmanMonthChart = useMemo(
    () => buildPeriodChartModel(visibleRows, recentMonths, (row) => row.monthValues, {
      estimateOpenMonth: true,
      openMonth: currentMonth,
      salesAsOfDate: report?.lastDate || "",
    }),
    [currentMonth, recentMonths, report?.lastDate, visibleRows],
  );
  const salesmanQuarterChart = useMemo(
    () => buildPeriodChartModel(visibleRows, recentQuarters, (row) => row.quarterValues),
    [visibleRows, recentQuarters],
  );
  const salesmanCompare = useMemo(() => buildCompareChartItems(visibleRows), [visibleRows]);
  const salesmanSignals = useMemo(
    () => buildSignalMix(visibleRows, (row) => row.trajectory?.status),
    [visibleRows],
  );
  const teamMonthChart = useMemo(
    () => buildPeriodChartModel(visibleTeamRows, recentMonths, (row) => row.monthValues, {
      estimateOpenMonth: true,
      openMonth: currentMonth,
      salesAsOfDate: report?.lastDate || "",
    }),
    [currentMonth, recentMonths, report?.lastDate, visibleTeamRows],
  );
  const teamQuarterChart = useMemo(
    () => buildPeriodChartModel(visibleTeamRows, recentQuarters, (row) => row.quarterValues),
    [visibleTeamRows, recentQuarters],
  );
  const teamCompare = useMemo(() => buildCompareChartItems(visibleTeamRows), [visibleTeamRows]);
  const teamSignals = useMemo(
    () => buildSignalMix(visibleTeamRows, (row) => row.trajectory?.status),
    [visibleTeamRows],
  );
  const lastMonthHeader = latestCompleteMonth
    ? `${t("lastMonth")} (${monthLabel(latestCompleteMonth, "")})`
    : t("lastMonth");
  const priorMonthHeader = priorCompleteMonth
    ? `${t("priorMonth")} (${monthLabel(priorCompleteMonth, "")})`
    : t("priorMonth");
  const signalLabels = {
    green: t("improving"),
    orange: t("slipping"),
    red: t("notImproving"),
    neutral: language === "ar" ? STATUS_OPTIONS[3].ar : STATUS_OPTIONS[3].en,
  };

  const filters = (
    <CategoryGrowthFilters
      language={language}
      loading={loading}
      draft={draft}
      catalogs={catalogs}
      applied={applied}
      search={search}
      onSearchChange={onSearchChange}
      statusFilter={statusFilter}
      onStatusFilterChange={onStatusFilterChange}
      onDraftChange={onDraftChange}
      onGroupByChange={() => {}}
      onApply={onApply}
      onClear={onClear}
      lockGroupBy="salesman"
      statusOptions={STATUS_OPTIONS}
      hint={t("filterHint")}
    />
  );

  if (loading) {
    return (
      <>
        {filters}
        <div className="moduleLoading">{t("loading")}</div>
      </>
    );
  }

  if (report?.meta?.missingTable) {
    return (
      <>
        {filters}
        <div className="moduleHint">{t("missingTable")}</div>
      </>
    );
  }

  if (!allRows.length) {
    return (
      <>
        {filters}
        <div className="moduleHint">{t("empty")}</div>
      </>
    );
  }

  return (
    <>
      {filters}
      <section id="bi-salesman-mom" className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("summary")}</h2>
        </div>
        <p className="moduleHint">{t("summaryHint")}</p>
        {report.meta?.preparedAt ? (
          <p className="moduleHint">
            {report.meta.stale ? t("staleModel") : `${t("readyModel")}: ${formatPreparedAt(report.meta.preparedAt)}`}
          </p>
        ) : null}
        <div className="moduleMetricGrid">
          <section className="moduleMetricCard">
            <span>{t("salesmen")}</span>
            <strong>{summary.salesmanCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--green">
            <span>{t("improving")}</span>
            <strong>{summary.improvingCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--orange">
            <span>{t("slipping")}</span>
            <strong>{summary.slippingCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--red">
            <span>{t("notImproving")}</span>
            <strong>{summary.notImprovingCount}</strong>
          </section>
        </div>
        {visibleRows.length > 0 ? (
          <div className="moduleBiChartGrid">
            <GrowthChartPanel title={t("signalChart")}>
              <GrowthSignalChart counts={salesmanSignals} labels={signalLabels} />
            </GrowthChartPanel>
            <GrowthChartPanel title={t("compareChart")}>
              <GrowthCompareChart
                items={salesmanCompare}
                latestLabel={lastMonthHeader}
                priorLabel={priorMonthHeader}
                formatValue={formatMoneyAmount}
              />
            </GrowthChartPanel>
          </div>
        ) : null}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("redAlerts")}</h2>
        </div>
        {summary.alerts.length === 0 ? (
          <div className="moduleHint">{t("noAlerts")}</div>
        ) : (
          <div className="moduleBusinessAlertList">
            {summary.alerts.map((alert) => (
              <article key={alert.code} className="moduleBusinessAlert moduleBusinessAlert--red">
                <div className="moduleBusinessAlertBody">
                  <strong>{alert.title}</strong>
                  <p>{alert.detail}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("scorecard")}</h2>
        </div>
        {visibleRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <MomScorecardTable
            filename="salesman-month-on-month"
            sheetName="Salesman MoM"
            nameHeader={t("salesman")}
            rows={visibleRows}
            latestCompleteMonth={latestCompleteMonth}
            priorCompleteMonth={priorCompleteMonth}
            t={t}
          />
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("quarterly")}</h2>
        </div>
        <p className="moduleHint">{t("quarterlyHint")}</p>
        {visibleRows.length > 0 ? (
          <GrowthChartPanel title={t("trendChart")} hint={t("chartHint")}>
            <GrowthTrendChart
              periods={salesmanQuarterChart.periods}
              series={salesmanQuarterChart.series}
              periodLabel={quarterLabel}
              formatValue={formatMoneyAmount}
            />
          </GrowthChartPanel>
        ) : null}
        {visibleRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <GrowthPeriodGrid
            filename="salesman-month-on-month-quarters"
            sheetName="Last 8 Quarters"
            rowHeader={t("salesman")}
            rows={visibleRows}
            periods={recentQuarters}
            currentPeriod={currentQuarter}
            periodLabel={quarterLabel}
            valuesOf={(row) => row.quarterValues}
            previousKeyOf={(period, index, periods) => (index > 0 ? periods[index - 1] : previousQuarterKey(period))}
            totals={quarterTotals}
            totalLabel={t("total")}
            rowKeyOf={(row) => row.label}
          />
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("monthly")}</h2>
        </div>
        <p className="moduleHint">{t("monthlyHint")}</p>
        {visibleRows.length > 0 ? (
          <GrowthChartPanel title={t("trendChart")} hint={t("monthChartHint")}>
            <GrowthTrendChart
              periods={salesmanMonthChart.periods}
              series={salesmanMonthChart.series}
              periodLabel={(month) => chartMonthPeriodLabel(month, currentMonth, {
                estimated: salesmanMonthChart.openMonthEstimated,
              })}
              formatValue={formatMoneyAmount}
            />
          </GrowthChartPanel>
        ) : null}
        {visibleRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <GrowthPeriodGrid
            filename="salesman-month-on-month-months"
            sheetName="Last 12 Months"
            rowHeader={t("salesman")}
            rows={visibleRows}
            periods={recentMonths}
            currentPeriod={currentMonth}
            periodLabel={monthLabel}
            previousKeyOf={(period, index, periods) => (index > 0 ? periods[index - 1] : previousMonthKey(period))}
            totals={monthTotals}
            totalLabel={t("total")}
            rowKeyOf={(row) => row.label}
          />
        )}
      </section>

      <section id="bi-teams" className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("teamSummary")}</h2>
        </div>
        <p className="moduleHint">{t("teamSummaryHint")}</p>
        <div className="moduleMetricGrid">
          <section className="moduleMetricCard">
            <span>{t("teams")}</span>
            <strong>{teamSummary.salesmanCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--green">
            <span>{t("improving")}</span>
            <strong>{teamSummary.improvingCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--orange">
            <span>{t("slipping")}</span>
            <strong>{teamSummary.slippingCount}</strong>
          </section>
          <section className="moduleMetricCard moduleBusinessKpi--red">
            <span>{t("notImproving")}</span>
            <strong>{teamSummary.notImprovingCount}</strong>
          </section>
        </div>
        {visibleTeamRows.length > 0 ? (
          <div className="moduleBiChartGrid">
            <GrowthChartPanel title={t("signalChart")}>
              <GrowthSignalChart counts={teamSignals} labels={signalLabels} />
            </GrowthChartPanel>
            <GrowthChartPanel title={t("compareChart")}>
              <GrowthCompareChart
                items={teamCompare}
                latestLabel={lastMonthHeader}
                priorLabel={priorMonthHeader}
                formatValue={formatMoneyAmount}
              />
            </GrowthChartPanel>
          </div>
        ) : null}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("teamAlerts")}</h2>
        </div>
        {teamSummary.alerts.length === 0 ? (
          <div className="moduleHint">{t("noTeamAlerts")}</div>
        ) : (
          <div className="moduleBusinessAlertList">
            {teamSummary.alerts.map((alert) => (
              <article key={alert.code} className="moduleBusinessAlert moduleBusinessAlert--red">
                <div className="moduleBusinessAlertBody">
                  <strong>{alert.title}</strong>
                  <p>{alert.detail}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("teamScorecard")}</h2>
        </div>
        {visibleTeamRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <MomScorecardTable
            filename="team-month-on-month"
            sheetName="Team MoM"
            nameHeader={t("team")}
            rows={visibleTeamRows}
            latestCompleteMonth={latestCompleteMonth}
            priorCompleteMonth={priorCompleteMonth}
            showPeople
            peopleHeader={t("people")}
            t={t}
          />
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("teamQuarterly")}</h2>
        </div>
        <p className="moduleHint">{t("quarterlyHint")}</p>
        {visibleTeamRows.length > 0 ? (
          <GrowthChartPanel title={t("trendChart")} hint={t("chartHint")}>
            <GrowthTrendChart
              periods={teamQuarterChart.periods}
              series={teamQuarterChart.series}
              periodLabel={quarterLabel}
              formatValue={formatMoneyAmount}
            />
          </GrowthChartPanel>
        ) : null}
        {visibleTeamRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <GrowthPeriodGrid
            filename="team-month-on-month-quarters"
            sheetName="Team Last 8 Quarters"
            rowHeader={t("team")}
            rows={visibleTeamRows}
            periods={recentQuarters}
            currentPeriod={currentQuarter}
            periodLabel={quarterLabel}
            valuesOf={(row) => row.quarterValues}
            previousKeyOf={(period, index, periods) => (index > 0 ? periods[index - 1] : previousQuarterKey(period))}
            totals={teamQuarterTotals}
            totalLabel={t("total")}
            rowKeyOf={(row) => row.label}
          />
        )}
      </section>

      <section className="moduleSection">
        <div className="moduleSectionHeader">
          <h2>{t("teamMonthly")}</h2>
        </div>
        <p className="moduleHint">{t("monthlyHint")}</p>
        {visibleTeamRows.length > 0 ? (
          <GrowthChartPanel title={t("trendChart")} hint={t("monthChartHint")}>
            <GrowthTrendChart
              periods={teamMonthChart.periods}
              series={teamMonthChart.series}
              periodLabel={(month) => chartMonthPeriodLabel(month, currentMonth, {
                estimated: teamMonthChart.openMonthEstimated,
              })}
              formatValue={formatMoneyAmount}
            />
          </GrowthChartPanel>
        ) : null}
        {visibleTeamRows.length === 0 ? (
          <div className="moduleHint">{t("emptySlice")}</div>
        ) : (
          <GrowthPeriodGrid
            filename="team-month-on-month-months"
            sheetName="Team Last 12 Months"
            rowHeader={t("team")}
            rows={visibleTeamRows}
            periods={recentMonths}
            currentPeriod={currentMonth}
            periodLabel={monthLabel}
            previousKeyOf={(period, index, periods) => (index > 0 ? periods[index - 1] : previousMonthKey(period))}
            totals={teamMonthTotals}
            totalLabel={t("total")}
            rowKeyOf={(row) => row.label}
          />
        )}
      </section>
    </>
  );
}

export function emptySalesmanMomFilters() {
  return { ...emptyGrowthFilters(), groupBy: "salesman" };
}
