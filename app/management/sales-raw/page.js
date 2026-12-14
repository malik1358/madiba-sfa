"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import MultiSelectDropdown from "../../components/MultiSelectDropdown";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import {
  DEFAULT_SALES_RAW_GROUP_BY,
  SALES_RAW_COLUMNS,
  salesRawAvgRate,
  salesRawColumnLabel,
} from "../../lib/salesRawExplorer";
import { getSupabaseClient } from "../../lib/supabase";
import { formatKsaDateTime } from "../../lib/workdayActivity";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Sales Raw", ar: "بيانات المبيعات الخام" },
  subtitle: {
    en: "Every line on the live sales batch. Tick any columns to group them, pick values from each column, then read the matching lines.",
    ar: "كل سطر في دفعة المبيعات الحالية. حدّد الأعمدة للتجميع، واختر القيم من كل عمود، ثم اقرأ السطور المطابقة.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Reading the live sales batch…", ar: "جاري قراءة دفعة المبيعات الحالية…" },
  apply: { en: "Apply", ar: "تطبيق" },
  refresh: { en: "Refresh from database", ar: "تحديث من قاعدة البيانات" },
  clear: { en: "Clear", ar: "مسح" },
  from: { en: "Date from", ar: "من تاريخ" },
  to: { en: "Date to", ar: "إلى تاريخ" },
  groupBy: { en: "Group by", ar: "تجميع حسب" },
  filters: { en: "Column filters", ar: "تصفية الأعمدة" },
  slice: { en: "Slice", ar: "التجميع" },
  lines: { en: "All columns", ar: "كل الأعمدة" },
  linesHint: {
    en: "Every column from the uploaded sales file. Scroll sideways to reach the rest. The slice below only shows the columns you group by.",
    ar: "كل عمود من ملف المبيعات المرفوع. مرّر أفقياً لبقية الأعمدة. التجميع بالأسفل يعرض الأعمدة التي اخترتها للتجميع فقط.",
  },
  linesCount: { en: "Lines", ar: "السطور" },
  quantity: { en: "Quantity", ar: "الكمية" },
  avgRate: { en: "Avg rate", ar: "متوسط السعر" },
  sales: { en: "Sales amount", ar: "مبلغ المبيعات" },
  profit: { en: "Margin", ar: "الهامش" },
  output: { en: "Output", ar: "المخرج" },
  total: { en: "Total", ar: "الإجمالي" },
  all: { en: "All", ar: "الكل" },
  batch: { en: "Batch", ar: "الدفعة" },
  scanned: { en: "Lines in batch", ar: "سطور الدفعة" },
  matched: { en: "Matching lines", ar: "السطور المطابقة" },
  groups: { en: "Groups", ar: "المجموعات" },
  readAt: { en: "Read at", ar: "وقت القراءة" },
  noSlice: { en: "No lines match these filters.", ar: "لا توجد سطور تطابق هذه التصفية." },
  noLines: { en: "No lines match these filters.", ar: "لا توجد سطور تطابق هذه التصفية." },
  blankDates: {
    en: "Leave the dates blank to use the whole batch. Each column is a dropdown: no ticks means all values, and several ticks match any of them.",
    ar: "اترك التاريخين فارغين لاستخدام الدفعة كاملة. كل عمود قائمة: بدون تحديد يعني كل القيم، وعدة تحديدات تطابق أياً منها.",
  },
  groupHint: {
    en: "Untick every column to see one company total. The slice lists the largest groups when there are more than the screen can show.",
    ar: "أزل تحديد كل الأعمدة لرؤية إجمالي الشركة. يعرض التجميع أكبر المجموعات عندما يزيد العدد عما يمكن عرضه.",
  },
  lineCap: {
    en: "Showing the newest matching lines. Totals above are the full match. Narrow a date or a column to see the rest. Excel filters apply to the lines on this screen.",
    ar: "المعروض هو أحدث السطور المطابقة. الإجمالي أعلاه للمطابقة كاملة. ضيّق التاريخ أو عموداً لرؤية الباقي. تصفية إكسل تنطبق على السطور في هذه الشاشة.",
  },
  groupCap: {
    en: "Showing the groups with the largest sales amount. Totals above are the full match.",
    ar: "المعروض هو المجموعات ذات أكبر مبلغ مبيعات. الإجمالي أعلاه للمطابقة كاملة.",
  },
  accessDenied: {
    en: "Only admin, manager, or invoice maker can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
  timeout: {
    en: "The sales file is still loading. Press Apply again in a moment.",
    ar: "ملف المبيعات ما زال يُحمّل. اضغط تطبيق بعد لحظات.",
  },
};

function initialQuery() {
  return {
    from: "",
    to: "",
    selected: {},
    groupBy: [...DEFAULT_SALES_RAW_GROUP_BY],
  };
}

function formatAmount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return number.toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatQty(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return number.toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-SA");
}

function displayText(value) {
  const text = String(value ?? "").trim();
  return text || "-";
}

function sumOf(rows, key) {
  return rows.reduce((sum, row) => sum + (Number(row?.[key]) || 0), 0);
}

function SliceTable({ rows, groupBy, hasProfit, t, language }) {
  const columns = useMemo(
    () => SALES_RAW_COLUMNS.filter((column) => groupBy.includes(column.key)),
    [groupBy],
  );
  const filterKeys = useMemo(() => {
    const keys = columns.map((column) => column.key);
    keys.push("line_count", "quantity", "avg_rate", "sales_amount", "output_amount");
    if (hasProfit) keys.push("profit_amount");
    return keys;
  }, [columns, hasProfit]);
  const valueOf = useCallback((row, key) => {
    if (key === "line_count") return formatCount(row.line_count);
    if (key === "quantity") return formatQty(row.quantity);
    if (key === "sales_amount") return formatAmount(row.sales_amount);
    if (key === "profit_amount") return formatAmount(row.profit_amount);
    if (key === "output_amount") return formatAmount(row.output_amount);
    if (key === "avg_rate") {
      const rate = salesRawAvgRate(row.sales_amount, row.quantity);
      return rate == null ? "-" : formatAmount(rate);
    }
    return displayText(row[key]);
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, filterKeys, valueOf);
  const lineCount = sumOf(visibleRows, "line_count");
  const quantity = sumOf(visibleRows, "quantity");
  const sales = sumOf(visibleRows, "sales_amount");
  const profit = sumOf(visibleRows, "profit_amount");
  const output = sumOf(visibleRows, "output_amount");
  const avgRate = salesRawAvgRate(sales, quantity);

  if (!rows.length) return <p className="moduleHint">{t("noSlice")}</p>;

  return (
    <ExportableTable filename="sales-raw-slice" sheetName="Slice" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            {columns.map((column) => (
              <BiExcelHead
                key={column.key}
                label={salesRawColumnLabel(column, language)}
                filterKey={column.key}
                options={options}
                filters={filters}
                onChange={setFilter}
                allLabel={t("all")}
              />
            ))}
            <BiExcelHead label={t("linesCount")} filterKey="line_count" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("quantity")} filterKey="quantity" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("avgRate")} filterKey="avg_rate" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("sales")} filterKey="sales_amount" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
            {hasProfit ? (
              <BiExcelHead label={t("profit")} filterKey="profit_amount" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            ) : null}
            <BiExcelHead label={t("output")} filterKey="output_amount" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row, index) => (
            <tr key={`${index}-${groupBy.map((key) => row[key] || "").join("\u0001")}`}>
              {columns.map((column) => (
                <td key={column.key}>{displayText(row[column.key])}</td>
              ))}
              <td>{formatCount(row.line_count)}</td>
              <td>{formatQty(row.quantity)}</td>
              <td>{valueOf(row, "avg_rate")}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.sales_amount)}</td>
              {hasProfit ? <td>{formatAmount(row.profit_amount)}</td> : null}
              <td>{formatAmount(row.output_amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            {columns.length ? (
              <>
                <td>{t("total")}</td>
                {columns.slice(1).map((column) => <td key={column.key} />)}
                <td>{formatCount(lineCount)}</td>
              </>
            ) : (
              <td>{`${t("total")} · ${formatCount(lineCount)}`}</td>
            )}
            <td>{formatQty(quantity)}</td>
            <td>{avgRate == null ? "-" : formatAmount(avgRate)}</td>
            <td className="moduleBiTotalCol">{formatAmount(sales)}</td>
            {hasProfit ? <td>{formatAmount(profit)}</td> : null}
            <td>{formatAmount(output)}</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function LineTable({ rows, hasProfit, t, language }) {
  const columns = useMemo(
    () => SALES_RAW_COLUMNS.filter((column) => column.line && (!column.optional || hasProfit)),
    [hasProfit],
  );
  const filterKeys = useMemo(() => columns.map((column) => column.key), [columns]);
  const valueOf = useCallback((row, key) => {
    const column = columns.find((entry) => entry.key === key);
    if (!column) return displayText(row[key]);
    if (column.key === "created_at") {
      const formatted = formatKsaDateTime(row[key]);
      return formatted === "-" ? displayText(row[key]) : formatted;
    }
    if (column.measure && column.key === "quantity") return formatQty(row[key]);
    if (column.measure || column.numeric) return formatAmount(row[key]);
    return displayText(row[key]);
  }, [columns]);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, filterKeys, valueOf);
  const quantity = sumOf(visibleRows, "quantity");
  const sales = sumOf(visibleRows, "sales_amount");
  const profit = sumOf(visibleRows, "profit_amount");
  const output = sumOf(visibleRows, "output_amount");

  if (!rows.length) return <p className="moduleHint">{t("noLines")}</p>;

  return (
    <ExportableTable filename="sales-raw-lines" tableId="sales-raw-all-columns" sheetName="Lines" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable moduleSalesRawTable">
        <thead>
          <tr>
            {columns.map((column) => (
              <BiExcelHead
                key={column.key}
                label={salesRawColumnLabel(column, language)}
                filterKey={column.key}
                options={options}
                filters={filters}
                onChange={setFilter}
                allLabel={t("all")}
                className={column.total ? "moduleBiTotalCol" : ""}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row, index) => (
            <tr key={`${row.id || "row"}-${index}`}>
              {columns.map((column) => (
                <td key={column.key} className={column.total ? "moduleBiTotalCol" : ""}>
                  {valueOf(row, column.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            {columns.map((column, index) => {
              if (index === 0) return <td key={column.key}>{t("total")}</td>;
              if (column.key === "quantity") return <td key={column.key}>{formatQty(quantity)}</td>;
              if (column.key === "sales_amount") {
                return <td key={column.key} className="moduleBiTotalCol">{formatAmount(sales)}</td>;
              }
              if (column.key === "profit_amount") return <td key={column.key}>{formatAmount(profit)}</td>;
              if (column.key === "output_amount") return <td key={column.key}>{formatAmount(output)}</td>;
              return <td key={column.key} />;
            })}
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

export default function SalesRawPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const [query, setQuery] = useState(initialQuery);
  const queryRef = useRef(query);
  queryRef.current = query;
  const requestRef = useRef(0);
  const languageRef = useRef(language);
  languageRef.current = language;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [report, setReport] = useState(null);

  const loadReport = useCallback(async (refresh = false) => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      const session = await resolveAuthSession(supabase);
      const token = session?.access_token || "";
      if (!token) {
        if (requestId === requestRef.current) setSignedOut(true);
        return;
      }
      if (requestId === requestRef.current) setSignedOut(false);
      const current = queryRef.current;
      const response = await fetch("/api/sales-raw", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: current.from,
          to: current.to,
          selected: current.selected,
          groupBy: current.groupBy,
          refresh,
        }),
        cache: "no-store",
        signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(110000) : undefined,
      });
      const payload = await response.json();
      if (requestId !== requestRef.current) return;
      if (response.status === 401) {
        setSignedOut(true);
        return;
      }
      if (response.status === 403) {
        setAccessDenied(true);
        return;
      }
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load sales raw data.");
      }
      setReport(payload);
    } catch (err) {
      if (requestId !== requestRef.current) return;
      const message = String(err?.name || "");
      const timedOut = message === "TimeoutError" || message === "AbortError";
      const timeoutText = TEXT.timeout[languageRef.current] || TEXT.timeout.en;
      setError(timedOut ? timeoutText : (err.message || "Unable to load sales raw data."));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(false);
  }, [loadReport]);

  const filterColumns = SALES_RAW_COLUMNS.filter((column) => column.filter && (!column.optional || report?.hasProfit !== false));
  const groupColumns = SALES_RAW_COLUMNS.filter((column) => column.group);
  const groups = Array.isArray(report?.groups) ? report.groups : [];
  const lines = Array.isArray(report?.lines) ? report.lines : [];
  const hasProfit = Boolean(report?.hasProfit);

  function updateSelected(key, values) {
    setQuery((current) => {
      const selected = { ...current.selected };
      const options = report?.options?.[key] || [];
      const next = Array.isArray(values) ? values.map((item) => String(item)) : [];
      if (!next.length || (options.length > 0 && next.length >= options.length)) delete selected[key];
      else selected[key] = next;
      return { ...current, selected };
    });
  }

  function toggleGroup(key) {
    setQuery((current) => {
      const selected = current.groupBy.includes(key);
      const groupBy = selected
        ? current.groupBy.filter((entry) => entry !== key)
        : [...current.groupBy, key];
      return { ...current, groupBy };
    });
  }

  function clearQuery() {
    const next = initialQuery();
    queryRef.current = next;
    setQuery(next);
    void loadReport(false);
  }

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Sales raw unavailable"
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
      <main className="modulePage moduleSalesRawPage" dir={dir}>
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

          <section className="moduleSection" data-allow-build-reload="true">
            <div className="moduleSectionHeader">
              <h2>{t("filters")}</h2>
              <button type="button" className="moduleInlineButton" onClick={() => loadReport(false)} disabled={loading}>{t("apply")}</button>
              <button type="button" className="moduleInlineButton" onClick={() => loadReport(true)} disabled={loading}>{t("refresh")}</button>
              <button type="button" className="moduleInlineButton" onClick={clearQuery} disabled={loading}>{t("clear")}</button>
            </div>
            <p className="moduleHint">{t("blankDates")}</p>
            <div className="moduleFormGrid moduleBiFilterGrid">
              <label>
                <span>{t("from")}</span>
                <input
                  type="date"
                  value={query.from}
                  onChange={(event) => setQuery((current) => ({ ...current, from: event.target.value }))}
                />
              </label>
              <label>
                <span>{t("to")}</span>
                <input
                  type="date"
                  value={query.to}
                  onChange={(event) => setQuery((current) => ({ ...current, to: event.target.value }))}
                />
              </label>
              {filterColumns.map((column) => (
                <label key={column.key}>
                  <span>{salesRawColumnLabel(column, language)}</span>
                  <MultiSelectDropdown
                    label={salesRawColumnLabel(column, language)}
                    language={language}
                    options={report?.options?.[column.key] || []}
                    selected={query.selected[column.key] || []}
                    onChange={(values) => updateSelected(column.key, values)}
                    allLabel={t("all")}
                    maxVisible={150}
                    disabled={!report}
                  />
                </label>
              ))}
            </div>

            <h2 className="moduleBiFilterHeading">{t("groupBy")}</h2>
            <p className="moduleHint">{t("groupHint")}</p>
            <div className="moduleBiStatusFilters">
              {groupColumns.map((column) => (
                <button
                  key={column.key}
                  type="button"
                  className={query.groupBy.includes(column.key) ? "moduleChipButton active" : "moduleChipButton"}
                  onClick={() => toggleGroup(column.key)}
                >
                  {salesRawColumnLabel(column, language)}
                </button>
              ))}
            </div>

            {error ? <p className="moduleHint">{error}</p> : null}
            {loading ? <div className="moduleLoading">{t("loading")}</div> : null}

            {report ? (
              <>
                <p className="moduleHint">
                  {t("batch")}: {report.batchId || "-"}
                  {" · "}
                  {t("scanned")}: {formatCount(report.scannedRows)}
                  {" · "}
                  {t("matched")}: {formatCount(report.matchedLines)}
                  {" · "}
                  {t("groups")}: {formatCount(report.groupCount)}
                  {" · "}
                  {t("sales")}: {formatAmount(report.totals?.sales_amount)}
                  {" · "}
                  {t("quantity")}: {formatQty(report.totals?.quantity)}
                  {hasProfit ? ` · ${t("profit")}: ${formatAmount(report.totals?.profit_amount)}` : ""}
                  {` · ${t("output")}: ${formatAmount(report.totals?.output_amount)}`}
                  {report.scannedAt ? ` · ${t("readAt")}: ${formatKsaDateTime(report.scannedAt)}` : ""}
                </p>

                <div className="moduleSectionHeader">
                  <h2>{t("lines")}</h2>
                  <span>{formatCount(lines.length)}</span>
                </div>
                <p className="moduleHint">{t("linesHint")}</p>
                {report.linesTruncated ? <p className="moduleHint">{t("lineCap")}</p> : null}
                <LineTable rows={lines} hasProfit={hasProfit} t={t} language={language} />

                <div className="moduleSectionHeader">
                  <h2>{t("slice")}</h2>
                  <span>{formatCount(groups.length)}</span>
                </div>
                {report.groupsTruncated ? <p className="moduleHint">{t("groupCap")}</p> : null}
                <SliceTable
                  rows={groups}
                  groupBy={Array.isArray(report.groupBy) ? report.groupBy : []}
                  hasProfit={hasProfit}
                  t={t}
                  language={language}
                />
              </>
            ) : null}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
