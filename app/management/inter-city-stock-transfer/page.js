"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import { formatEodQty } from "../../lib/eodStock.js";
import { getSupabaseClient } from "../../lib/supabase";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Inter-city Stock Transfer", ar: "نقل المخزون بين المدن" },
  subtitle: {
    en: "Catalogue items where a destination warehouse among Riyadh, Dammam, and Jeddah is out of stock or below its target (max of 15-day cover — 30 days for Jeddah — and a 5-carton minimum). City-to-city Riyadh qty is warehouse + store. Quantities show in cartons (master units) when a conversion exists. Peak weekly sales use the last 5 weeks (Store has no voucher sales — Store peak stays 0, not Riyadh’s peak). When the item sold every month across all cities for more than 6 months up to its latest sale, Peak weekly (dest) uses the 2nd-highest week. Items with Total CBM above 10 always use the 2nd-highest week. Suggested transfer tops the destination up to its target, while the origin warehouse keeps ≥30 days of its own peak weekly sales when it has pace and at least 5 cartons. Jeddah is filled from Riyadh first; Dammam sends only the Jeddah need Riyadh cannot cover, so the same item is not stocked twice. Blocked / under-30 source-cover zeros and already-covered destinations are hidden; blank source cover (no sales pace) with a positive suggestion stays listed. If Jeddah end-of-day stock is not uploaded yet, Riyadh → Jeddah and Dammam → Jeddah still list transfers and treat Jeddah qty as 0; Jeddah → Riyadh and Jeddah → Dammam stay empty until that file is uploaded. CBM = cartons × CBM/Ctn (costing sheet column F). Building materials excluded.",
    ar: "أصناف الكتالوج التي يكون فيها مستودع الوجهة بين الرياض والدمام وجدة نافداً أو أقل من الهدف (الحد الأكبر بين تغطية 15 يوماً — 30 يوماً لجدة — وحد أدنى 5 كراتين). كمية الرياض بين المدن = المستودع + المتجر. الكميات بالكراتين عند توفر التحويل. أعلى مبيعات أسبوعية خلال آخر 5 أسابيع (المتجر بلا قسائم — ذروة المتجر 0، وليست ذروة الرياض). إذا بيع الصنف في جميع المدن مجتمعة كل شهر لأكثر من 6 أشهر حتى آخر بيع، يُستخدم ثاني أعلى أسبوع في أعلى أسبوعي (وجهة). الأصناف التي يتجاوز إجمالي حجمها 10 CBM تستخدم دائماً ثاني أعلى أسبوع. النقل المقترح يكمل الوجهة حتى الهدف، بينما يحتفظ مستودع المصدر بـ 30 يوماً على الأقل من وتيرة مبيعاته الأسبوعية القصوى عند وجود وتيرة و5 كراتين على الأقل. تُملأ جدة من الرياض أولاً؛ الدمام يرسل فقط احتياج جدة الذي لا يغطيه الرياض، حتى لا يُخزَّن الصنف مرتين. تُخفى الأصفار الممنوعة/تحت 30 والوجهات المغطاة بالفعل؛ التغطية الفارغة مع اقتراح موجب تبقى. إذا لم يُرفع مخزون نهاية اليوم لجدة بعد، تبقى قوائم الرياض ← جدة والدمام ← جدة وتعامل كمية جدة كصفر؛ قوائم جدة ← الرياض وجدة ← الدمام تبقى فارغة حتى رفع ذلك الملف. الحجم (CBM) = الكراتين × CBM/كرتون (عمود F). مواد البناء مستثناة.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading report...", ar: "جاري تحميل التقرير..." },
  refresh: { en: "Refresh", ar: "تحديث" },
  code: { en: "Item code", ar: "رمز الصنف" },
  item: { en: "Item", ar: "الصنف" },
  unit: { en: "Unit", ar: "الوحدة" },
  sourceQty: { en: "{city} qty", ar: "كمية {city}" },
  destQty: { en: "{city} qty", ar: "كمية {city}" },
  peakWeekly: { en: "Peak weekly (dest)", ar: "أعلى أسبوعي (وجهة)" },
  sourcePeakWeekly: { en: "Peak weekly ({city})", ar: "أعلى أسبوعي ({city})" },
  peakWeek: { en: "Peak week", ar: "أسبوع الذروة" },
  firstPeak: { en: "1st highest", ar: "الأعلى الأول" },
  secondPeak: { en: "2nd highest (peak {qty})", ar: "ثاني أعلى (الذروة {qty})" },
  dailyDemand: { en: "Daily demand", ar: "الطلب اليومي" },
  targetCover: { en: "{days}-day target", ar: "هدف {days} يوماً" },
  suggested: { en: "Suggested transfer", ar: "النقل المقترح" },
  afterDest: { en: "After at {city}", ar: "بعد النقل في {city}" },
  remainSource: { en: "Left at {city}", ar: "المتبقي في {city}" },
  daysCoverDest: { en: "Days cover after at {city}", ar: "أيام التغطية بعد النقل في {city}" },
  daysCoverSource: { en: "Days cover left at {city}", ar: "أيام التغطية المتبقية في {city}" },
  total: { en: "Total", ar: "الإجمالي" },
  stockDate: { en: "Stock date", ar: "تاريخ المخزون" },
  salesWindow: { en: "Sales window", ar: "فترة المبيعات" },
  riyadh: { en: "Riyadh", ar: "الرياض" },
  dammam: { en: "Dammam", ar: "الدمام" },
  jeddah: { en: "Jeddah", ar: "جدة" },
  store: { en: "Store", ar: "المتجر" },
  riyadhToDammam: { en: "Riyadh → Dammam", ar: "الرياض ← الدمام" },
  dammamToRiyadh: { en: "Dammam → Riyadh", ar: "الدمام ← الرياض" },
  riyadhToJeddah: { en: "Riyadh → Jeddah", ar: "الرياض ← جدة" },
  jeddahToRiyadh: { en: "Jeddah → Riyadh", ar: "جدة ← الرياض" },
  dammamToJeddah: { en: "Dammam → Jeddah", ar: "الدمام ← جدة" },
  jeddahToDammam: { en: "Jeddah → Dammam", ar: "جدة ← الدمام" },
  storeToRiyadh: { en: "Store → Riyadh", ar: "المتجر ← الرياض" },
  items: { en: "Items", ar: "الأصناف" },
  suggestedTotal: { en: "Suggested qty", ar: "الكمية المقترحة" },
  noRows: {
    en: "No catalogue items need transfer in this direction on the latest end-of-day file.",
    ar: "لا توجد أصناف كتالوج تحتاج إلى نقل في هذا الاتجاه في آخر ملف مخزون.",
  },
  thinSource: {
    en: "EOD catalogue stock in {city} is almost empty ({count} items). Re-upload that location’s end-of-day stock file (Imports → End-of-day Stock). A one-city upload does not restore the other cities. For Store, upload a Store/Dukan godown file or a Location Summary that names the store. For Jeddah, upload the Jeddah warehouse file.",
    ar: "مخزون نهاية اليوم في {city} شبه فارغ ({count} أصناف). أعد رفع ملف المخزون (الاستيراد ← مخزون نهاية اليوم). رفع مدينة واحدة لا يعيد مدن الأخرى. لرفع المتجر استخدم ملف Store/Dukan أو ملخص مواقع يسمي المتجر. لجدة ارفع ملف مستودع جدة.",
  },
  stockCoverage: {
    en: "Catalogue stock rows",
    ar: "صفوف مخزون الكتالوج",
  },
  lastUpload: { en: "Last upload", ar: "آخر رفع" },
  citiesInFile: { en: "Locations in last file", ar: "المواقع في آخر ملف" },
  noStock: {
    en: "Upload end-of-day stock for Riyadh, Dammam, and Jeddah first (Imports → End-of-day Stock). Upload Store/Dukan separately when available.",
    ar: "ارفع أولاً مخزون نهاية اليوم للرياض والدمام وجدة. ارفع المتجر/الدكان عند توفره.",
  },
  jeddahMissing: {
    en: "Jeddah end-of-day stock is not on the latest snapshot yet. Riyadh → Jeddah and Dammam → Jeddah treat Jeddah qty as 0 until the Jeddah warehouse file is uploaded (Imports → End-of-day Stock). Transfers still leave at least 30 days at the origin warehouse.",
    ar: "مخزون نهاية اليوم لجدة غير موجود في آخر لقطة. قوائم الرياض ← جدة والدمام ← جدة تعامل كمية جدة كصفر حتى رفع ملف مستودع جدة. النقل يبقى يترك 30 يوماً على الأقل في مستودع المصدر.",
  },
  jeddahOutboundMissing: {
    en: "Jeddah end-of-day stock is not on the latest snapshot yet. Upload the Jeddah warehouse file before using Jeddah → Riyadh or Jeddah → Dammam.",
    ar: "مخزون نهاية اليوم لجدة غير موجود في آخر لقطة. ارفع ملف مستودع جدة قبل استخدام جدة ← الرياض أو جدة ← الدمام.",
  },
  capped: { en: "Capped by source stock", ar: "محدود بمخزون المصدر" },
  reserveCapped: { en: "Capped: source keeps 30 days", ar: "محدود: المصدر يحتفظ بـ 30 يوماً" },
  reserveBlocked: { en: "Blocked: need 30 days at source", ar: "ممنوع: يلزم 30 يوماً في المصدر" },
  cbmPerCtn: { en: "CBM / Ctn", ar: "CBM / كرتون" },
  totalCbm: { en: "Total CBM", ar: "إجمالي CBM" },
  unsoldMin: { en: "Min 5 (not sold yet)", ar: "حد أدنى 5 (لم يُبع بعد)" },
  destMin: { en: "Min 5 at destination", ar: "حد أدنى 5 في الوجهة" },
  remainderAfterRiyadh: { en: "Remainder after Riyadh", ar: "المتبقي بعد الرياض" },
  riyadhMinimum: { en: "Capped: Riyadh keeps 5", ar: "محدود: الرياض يحتفظ بـ 5" },
  sourceMinimum: { en: "Capped: {city} keeps 5", ar: "محدود: {city} يحتفظ بـ 5" },
  accessDenied: {
    en: "Only admin, manager, or invoice maker can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  all: { en: "All", ar: "الكل" },
};

const DIRECTION_CITIES = {
  riyadhToDammam: { source: "riyadh", destination: "dammam" },
  dammamToRiyadh: { source: "dammam", destination: "riyadh" },
  riyadhToJeddah: { source: "riyadh", destination: "jeddah" },
  jeddahToRiyadh: { source: "jeddah", destination: "riyadh" },
  dammamToJeddah: { source: "dammam", destination: "jeddah" },
  jeddahToDammam: { source: "jeddah", destination: "dammam" },
};

const DIRECTION_ORDER = Object.keys(DIRECTION_CITIES).filter((key) => key !== "storeToRiyadh");

function sourceStockCountFor(direction, summary = {}) {
  const source = DIRECTION_CITIES[direction]?.source;
  if (source === "dammam") return Number(summary.dammamStockItems || 0);
  if (source === "jeddah") return Number(summary.jeddahStockItems || 0);
  if (source === "store") return Number(summary.storeStockItems || 0);
  return Number(summary.riyadhStockItems || 0);
}

function withCity(template, cityName) {
  return String(template || "").replaceAll("{city}", cityName);
}

const FILTER_KEYS = [
  "itemCode",
  "itemName",
  "unit",
  "sourceQty",
  "destinationQty",
  "peakWeeklyQty",
  "sourcePeakWeeklyQty",
  "peakWeekKey",
  "dailyDemand",
  "targetCoverQty",
  "suggestedQty",
  "afterAtDestination",
  "remainingAtSource",
  "daysCoverAfterAtDestination",
  "daysCoverAfterAtSource",
  "cbmPerCtn",
  "totalCbm",
];

function formatQty(value) {
  if (value == null || value === "") return "—";
  return formatEodQty(value);
}

function formatCbm(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return "0";
  return numeric.toLocaleString("en-SA", { maximumFractionDigits: 3 });
}

function formatDaysCover(value) {
  if (value == null || value === "") return "—";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return numeric.toLocaleString("en-SA", { maximumFractionDigits: 1 });
}

function cellValue(row, key) {
  if (key === "itemCode") return row.itemCode || "";
  if (key === "itemName") return row.itemName || "";
  if (key === "unit") return row.unit || "";
  if (key === "peakWeekKey") return row.peakWeekKey || "";
  if (key === "daysCoverAfterAtDestination" || key === "daysCoverAfterAtSource" || key === "daysCoverAfter") {
    return formatDaysCover(row[key]);
  }
  if (key === "cbmPerCtn" || key === "totalCbm") return formatCbm(row[key]);
  return formatQty(row[key]);
}

function DirectionTable({
  directionKey,
  rows,
  t,
  filename,
  coverDays = 15,
  emptyHint = "",
}) {
  const cities = DIRECTION_CITIES[directionKey] || DIRECTION_CITIES.riyadhToDammam;
  const sourceCityName = t(cities.source);
  const destinationCityName = t(cities.destination);
  const sourceQtyLabel = withCity(t("sourceQty"), sourceCityName);
  const destQtyLabel = withCity(t("destQty"), destinationCityName);
  const afterDestLabel = withCity(t("afterDest"), destinationCityName);
  const remainSourceLabel = withCity(t("remainSource"), sourceCityName);
  const sourcePeakLabel = withCity(t("sourcePeakWeekly"), sourceCityName);
  const daysCoverDestLabel = withCity(t("daysCoverDest"), destinationCityName);
  const daysCoverSourceLabel = withCity(t("daysCoverSource"), sourceCityName);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, FILTER_KEYS, cellValue);
  const totals = useMemo(() => {
    let sourceQty = 0;
    let suggestedQty = 0;
    let targetCoverQty = 0;
    let peakWeeklyQty = 0;
    let totalCbm = 0;
    visibleRows.forEach((row) => {
      sourceQty += Number(row.sourceQty || 0);
      suggestedQty += Number(row.suggestedQty || 0);
      targetCoverQty += Number(row.targetCoverQty || 0);
      peakWeeklyQty += Number(row.peakWeeklyQty || 0);
      totalCbm += Number(row.totalCbm || 0);
    });
    return {
      sourceQty,
      suggestedQty,
      targetCoverQty,
      peakWeeklyQty,
      totalCbm,
    };
  }, [visibleRows]);

  if (!rows.length) {
    return <div className="moduleHint">{emptyHint || t("noRows")}</div>;
  }

  return (
    <ExportableTable filename={filename} sheetName={directionKey} className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead label={t("code")} filterKey="itemCode" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("item")} filterKey="itemName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("unit")} filterKey="unit" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={sourceQtyLabel} filterKey="sourceQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={destQtyLabel} filterKey="destinationQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("peakWeekly")} filterKey="peakWeeklyQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={sourcePeakLabel} filterKey="sourcePeakWeeklyQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("peakWeek")} filterKey="peakWeekKey" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("dailyDemand")} filterKey="dailyDemand" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("targetCover").replace("{days}", String(coverDays))} filterKey="targetCoverQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("suggested")} filterKey="suggestedQty" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
            <BiExcelHead label={afterDestLabel} filterKey="afterAtDestination" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={remainSourceLabel} filterKey="remainingAtSource" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={daysCoverDestLabel} filterKey="daysCoverAfterAtDestination" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={daysCoverSourceLabel} filterKey="daysCoverAfterAtSource" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("cbmPerCtn")} filterKey="cbmPerCtn" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("totalCbm")} filterKey="totalCbm" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={`${directionKey}-${row.itemCode}`}>
              <td>{row.itemCode}</td>
              <td>{row.itemName}</td>
              <td>{row.unit || "—"}</td>
              <td>{formatQty(row.sourceQty)}</td>
              <td>{formatQty(row.destinationQty)}</td>
              <td>
                {row.usedSecondPeak || Number(row.peakWeeklyQty) > 0 ? (
                  <div className="moduleBiAmountDelta">
                    <span>{formatQty(row.peakWeeklyQty)}</span>
                    <em>
                      {row.usedSecondPeak
                        ? t("secondPeak").replace("{qty}", formatQty(row.highestPeakWeeklyQty))
                        : t("firstPeak")}
                    </em>
                  </div>
                ) : formatQty(row.peakWeeklyQty)}
              </td>
              <td>{formatQty(row.sourcePeakWeeklyQty)}</td>
              <td>{row.peakWeekKey || "—"}</td>
              <td>{formatQty(row.dailyDemand)}</td>
              <td>{formatQty(row.targetCoverQty)}</td>
              <td className="moduleBiTotalCol moduleBiMonthCell--current">
                <div className="moduleBiAmountDelta">
                  <span>{formatQty(row.suggestedQty)}</span>
                  {row.blockedBySourceReserve ? <em>{t("reserveBlocked")}</em> : null}
                  {!row.blockedBySourceReserve && row.cappedBySourceReserve ? <em>{t("reserveCapped")}</em> : null}
                  {!row.blockedBySourceReserve && !row.cappedBySourceReserve && row.cappedBySource ? <em>{t("capped")}</em> : null}
                  {!row.blockedBySourceReserve && !row.cappedBySourceReserve && !row.cappedBySource && row.usedUnsoldMinimum ? <em>{t("unsoldMin")}</em> : null}
                  {!row.blockedBySourceReserve && !row.cappedBySourceReserve && !row.cappedBySource && !row.usedUnsoldMinimum && row.usedDestinationMinimum ? <em>{t("destMin")}</em> : null}
                  {!row.blockedBySourceReserve && !row.cappedBySourceReserve && !row.cappedBySource && !row.usedUnsoldMinimum && !row.usedDestinationMinimum && row.remainderAfterRiyadh ? <em>{t("remainderAfterRiyadh")}</em> : null}
                  {row.cappedBySourceMinimum ? <em>{withCity(t("sourceMinimum"), sourceCityName)}</em> : null}
                </div>
              </td>
              <td className="moduleBiMonthCell--up">{formatQty(row.afterAtDestination)}</td>
              <td className={Number(row.remainingAtSource) < Number(row.sourceQty) ? "moduleBiMonthCell--down" : ""}>
                {formatQty(row.remainingAtSource)}
              </td>
              <td className="moduleBiMonthCell--up">{formatDaysCover(row.daysCoverAfterAtDestination ?? row.daysCoverAfter)}</td>
              <td className={
                row.daysCoverAfterAtSource != null
                && Number.isFinite(Number(row.daysCoverAfterAtSource))
                && Number(row.daysCoverAfterAtSource) < 30
                  ? "moduleBiMonthCell--down"
                  : ""
              }>
                {formatDaysCover(row.daysCoverAfterAtSource)}
              </td>
              <td>{formatCbm(row.cbmPerCtn)}</td>
              <td className="moduleBiTotalCol moduleBiMonthCell--current">{formatCbm(row.totalCbm)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{visibleRows.length}</td>
            <td />
            <td>{formatQty(totals.sourceQty)}</td>
            <td />
            <td>{formatQty(totals.peakWeeklyQty)}</td>
            <td />
            <td />
            <td />
            <td>{formatQty(totals.targetCoverQty)}</td>
            <td className="moduleBiTotalCol">{formatQty(totals.suggestedQty)}</td>
            <td />
            <td />
            <td />
            <td />
            <td />
            <td className="moduleBiTotalCol">{formatCbm(totals.totalCbm)}</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

export default function InterCityStockTransferPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [report, setReport] = useState(null);
  const [direction, setDirection] = useState("riyadhToDammam");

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
      const response = await fetch("/api/inter-city-stock-transfer", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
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
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const activeDirection = report?.directions?.[direction] || null;
  const rows = useMemo(
    () => (Array.isArray(activeDirection?.rows) ? activeDirection.rows : []),
    [activeDirection],
  );

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Inter-city stock transfer unavailable"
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

  const windowLabel = report?.window
    ? `${report.window.fromDate} → ${report.window.toDate}`
    : "";
  const summary = report?.summary || {};
  const cities = DIRECTION_CITIES[direction] || DIRECTION_CITIES.riyadhToDammam;
  const sourceStockCount = sourceStockCountFor(direction, summary);
  const thinThreshold = direction === "storeToRiyadh" ? 1 : 20;
  const thinSourceHint = sourceStockCount < thinThreshold
    ? withCity(t("thinSource"), t(cities.source)).replace("{count}", String(sourceStockCount))
    : "";
  const jeddahInbound = cities.destination === "jeddah";
  const jeddahOutbound = cities.source === "jeddah";
  const jeddahMissingHint = report?.jeddahStockReady === false && (jeddahInbound || jeddahOutbound)
    ? (jeddahOutbound ? t("jeddahOutboundMissing") : t("jeddahMissing"))
    : "";
  const emptyHint = (jeddahOutbound ? jeddahMissingHint : "") || thinSourceHint || t("noRows");
  const citiesPresentLabel = Array.isArray(report?.citiesPresent) && report.citiesPresent.length
    ? report.citiesPresent.map((city) => t(city) || city).join(", ")
    : "—";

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
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{t("title")}</h2>
              <span>{rows.length}</span>
              <button type="button" className="moduleInlineButton" onClick={loadReport}>{t("refresh")}</button>
            </div>
            <p className="moduleHint">
              {t("stockDate")}: {report?.stockDate || "—"}
              {report?.fileName ? ` · ${t("lastUpload")}: ${report.fileName}` : ""}
              {` · ${t("citiesInFile")}: ${citiesPresentLabel}`}
              {windowLabel ? ` · ${t("salesWindow")}: ${windowLabel}` : ""}
            </p>
            <p className="moduleHint">
              {`${t("stockCoverage")}: ${t("riyadh")} ${summary.riyadhStockItems || 0} · ${t("dammam")} ${summary.dammamStockItems || 0} · ${t("jeddah")} ${summary.jeddahStockItems || 0} · ${t("store")} ${summary.storeStockItems || 0}`}
              {DIRECTION_ORDER.map((key) => (
                ` · ${t(key)}: ${summary[`${key}Items`] || 0} (${t("suggestedTotal")} ${formatQty(summary[`${key}SuggestedQty`] || 0)} · ${t("totalCbm")} ${formatCbm(summary[`${key}TotalCbm`] || 0)})`
              )).join("")}
            </p>
            {jeddahMissingHint && !loading ? <p className="moduleHint">{jeddahMissingHint}</p> : null}
            {thinSourceHint && !loading ? <p className="moduleHint">{thinSourceHint}</p> : null}

            <div className="moduleInlineActions" style={{ marginBottom: "12px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {DIRECTION_ORDER.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`moduleInlineButton${direction === key ? " moduleInlineButton--active" : ""}`}
                  onClick={() => setDirection(key)}
                >
                  {t(key)}{" "}
                  <bdi dir="ltr">
                    ({summary[`${key}Items`] || 0} · {formatCbm(summary[`${key}TotalCbm`] ?? report?.directions?.[key]?.totalCbm ?? 0)} CBM)
                  </bdi>
                </button>
              ))}
            </div>

            {error ? <p className="moduleHint">{error}</p> : null}
            {loading ? (
              <div className="moduleLoading">{t("loading")}</div>
            ) : !report?.stockDate ? (
              <div className="moduleHint">{t("noStock")}</div>
            ) : (
              <DirectionTable
                directionKey={direction}
                rows={rows}
                t={t}
                filename={`inter-city-stock-${direction}`}
                coverDays={activeDirection?.coverDays || 15}
                emptyHint={emptyHint}
              />
            )}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
