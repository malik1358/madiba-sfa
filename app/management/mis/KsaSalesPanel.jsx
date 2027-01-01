"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchJsonWithTimeout, resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { KSA_SALES_PERIODS } from "../../lib/misKsaSales";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TABS = [
  { id: "overview", en: "Overview", ar: "نظرة عامة" },
  { id: "customers", en: "Customers", ar: "العملاء" },
  { id: "divisions", en: "Divisions", ar: "الأقسام" },
  { id: "returns", en: "Returns", ar: "المرتجعات" },
  { id: "salesmen", en: "Salesmen", ar: "المندوبون" },
  { id: "pending", en: "Pending orders", ar: "الطلبات المعلقة" },
];

function money(value) {
  return Math.round(Number(value) || 0).toLocaleString("en-US");
}

function pct(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value) || 0;
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function changeClass(value) {
  const n = Number(value) || 0;
  if (n > 0) return "moduleBiMonthCell--up";
  if (n < 0) return "moduleBiMonthCell--down";
  return "";
}

function dayLabel(iso) {
  const day = String(iso || "").slice(8, 10);
  const month = Number(String(iso || "").slice(5, 7));
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!day || !month) return iso || "—";
  return `${Number(day)} ${names[month - 1]}`;
}

function monthLabel(ym) {
  const [year, month] = String(ym || "").split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(month) - 1] || month} ${year}`;
}

function Kpi({ label, value, note, noteClass = "" }) {
  return (
    <div className="misKpi misKpi--teal">
      <div className="misKpiLabel">{label}</div>
      <div className="misKpiValue">{value}</div>
      {note ? <div className={`misKpiNote ${noteClass}`}>{note}</div> : null}
    </div>
  );
}

function Bars({ rows, valueKey, labelKey }) {
  const max = Math.max(1, ...rows.map((row) => Math.abs(Number(row[valueKey]) || 0)));
  return (
    <div className="misKsaBars">
      {rows.map((row) => {
        const value = Number(row[valueKey]) || 0;
        return (
          <div key={row[labelKey]} className="misKsaBar">
            <div className="misKsaBarTrack">
              <div className="misKsaBarFill" style={{ height: `${Math.max(4, (Math.abs(value) / max) * 100)}%` }} />
            </div>
            <strong>{money(value)}</strong>
            <span>{row[labelKey]}</span>
          </div>
        );
      })}
    </div>
  );
}

function FilterTable({ columns, rows, footer, empty }) {
  const keys = columns.map((column) => column.key);
  const valueOf = useCallback((row, key) => {
    const column = columns.find((item) => item.key === key);
    return column?.text ? column.text(row) : row[key];
  }, [columns]);
  const excel = useBiExcelFilters(rows, keys, valueOf);
  return (
    <div className="moduleTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            {columns.map((column) => (
              <BiExcelHead
                key={column.key}
                label={column.label}
                filterKey={column.key}
                options={excel.options}
                filters={excel.filters}
                onChange={excel.setFilter}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {excel.visibleRows.length ? excel.visibleRows.map((row, index) => (
            <tr key={row.id || `${index}`}>
              {columns.map((column) => (
                <td key={column.key} className={column.className ? column.className(row) : undefined}>
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          )) : (
            <tr><td colSpan={columns.length}>{empty}</td></tr>
          )}
        </tbody>
        {footer ? <tfoot><tr>{footer}</tr></tfoot> : null}
      </table>
    </div>
  );
}

export default function KsaSalesPanel({ language = "en" }) {
  const ar = language === "ar";
  const [period, setPeriod] = useState("last-7");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [division, setDivision] = useState("");
  const [tab, setTab] = useState("overview");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      if (!supabase) throw new Error("Supabase is not configured.");
      const session = await resolveAuthSession(supabase, 12000);
      if (!session?.access_token) throw new Error("Please login again.");
      const params = new URLSearchParams({ period });
      if (period === "custom") {
        if (from) params.set("from", from);
        if (to) params.set("to", to);
      }
      if (division) params.set("division", division);
      const { response, payload } = await fetchJsonWithTimeout(
        `/api/business-dashboard/mis/ksa-sales?${params.toString()}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } },
        240000,
      );
      if (!response.ok || !payload?.success) throw new Error(payload?.error || "Unable to load KSA sales.");
      setReport(payload.report);
    } catch (err) {
      setError(err?.message || "Unable to load KSA sales.");
    } finally {
      setLoading(false);
    }
  }, [period, from, to, division]);

  useEffect(() => {
    load();
  }, [load]);

  const headline = report?.headline;
  const periodLabel = useMemo(() => {
    const item = KSA_SALES_PERIODS.find((entry) => entry.key === period);
    return item ? (ar ? item.label.ar : item.label.en) : period;
  }, [period, ar]);

  return (
    <div className="misKsaSales">
      <div className="misToolbar misKsaToolbar">
        <label>
          {ar ? "الفترة" : "Period"}
          <select value={period} onChange={(event) => setPeriod(event.target.value)}>
            {KSA_SALES_PERIODS.map((item) => (
              <option key={item.key} value={item.key}>{ar ? item.label.ar : item.label.en}</option>
            ))}
          </select>
        </label>
        {period === "custom" ? (
          <>
            <label>
              {ar ? "من" : "From"}
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label>
              {ar ? "إلى" : "To"}
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </>
        ) : null}
        <label>
          {ar ? "القسم" : "Division"}
          <select value={division} onChange={(event) => setDivision(event.target.value)}>
            <option value="">{ar ? "كل الأقسام" : "All divisions"}</option>
            {(report?.divisionOptions || []).map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <button type="button" className="moduleButton" onClick={load} disabled={loading}>
          {ar ? "تحديث" : "Refresh"}
        </button>
      </div>

      {report ? (
        <p className="misMeta">
          {ar ? "المعروض" : "Showing"} {report.period.dateFrom} {ar ? "إلى" : "to"} {report.period.dateTo}.
          {" "}
          {report.lastSalesDate
            ? `${ar ? "آخر قيد مبيعات" : "Last sales entry"} ${report.lastSalesDate}.`
            : (ar ? "لا توجد مبيعات في هذه الفترة." : "No sales in this window.")}
          {" "}
          {ar ? "المبالغ تشمل الضريبة." : "All amounts include VAT."}
          {" "}
          {periodLabel}.
        </p>
      ) : null}

      <div className="misDeckTabs" role="tablist" aria-label="KSA sales reports">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`misDeckTab${tab === item.id ? " misDeckTab--active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {ar ? item.ar : item.en}
          </button>
        ))}
      </div>

      {loading ? <div className="moduleCard"><p>{ar ? "جاري تحميل مبيعات السعودية…" : "Loading KSA sales…"}</p></div> : null}
      {error ? <div className="moduleCard"><p>{error}</p></div> : null}

      {!loading && report && tab === "overview" ? (
        <section className="moduleCard">
          <div className="misKpiGrid">
            <Kpi label={ar ? "صافي المبيعات" : "Net sales"} value={money(headline.netSales)} note={`${pct(headline.netSalesChangePct)} ${ar ? "مقابل الفترة السابقة" : "from the period before"}`} noteClass={changeClass(headline.netSalesChangePct)} />
            <Kpi label={ar ? "الفواتير" : "Invoices"} value={String(headline.invoices)} note={`${pct(headline.invoicesChangePct)} ${ar ? "مقابل الفترة السابقة" : "from the period before"}`} noteClass={changeClass(headline.invoicesChangePct)} />
            <Kpi label={ar ? "متوسط الفاتورة" : "Average invoice"} value={money(headline.averageInvoice)} note={`${pct(headline.averageInvoiceChangePct)} ${ar ? "مقابل الفترة السابقة" : "from the period before"}`} noteClass={changeClass(headline.averageInvoiceChangePct)} />
            <Kpi label={ar ? "عملاء اشتروا" : "Customers who bought"} value={String(headline.customersWhoBought)} note={`${pct(headline.customersChangePct)} ${ar ? "مقابل الفترة السابقة" : "from the period before"}`} noteClass={changeClass(headline.customersChangePct)} />
            <Kpi label={ar ? "مرتجع" : "Returned"} value={`${headline.returnedPct}%`} note={`${money(headline.returnsTotal)} · ${ar ? "كان" : "was"} ${headline.priorReturnedPct}%`} />
            <Kpi label={ar ? "المحصل" : "Collected"} value={money(headline.collected)} note={`${pct(headline.collectedChangePct)} ${ar ? "مقابل الفترة السابقة" : "from the period before"}`} noteClass={changeClass(headline.collectedChangePct)} />
          </div>
          <h3>{ar ? "صافي المبيعات حسب اليوم" : "Net sales by day"}</h3>
          <p className="misMeta">{ar ? "الفواتير ناقص إشعارات الدائن." : "Invoices less credit notes."}</p>
          <Bars rows={report.days.map((row) => ({ ...row, label: dayLabel(row.date) }))} valueKey="net" labelKey="label" />
          <h3>{ar ? "الحصة حسب القسم" : "Share by division"}</h3>
          <p className="misMeta">{ar ? "مبيعات الفواتير قبل المرتجعات." : "Invoiced sales before returns."}</p>
          <FilterTable
            empty={ar ? "لا توجد مبيعات." : "No sales."}
            rows={report.divisionShare.map((row) => ({ ...row, id: row.division }))}
            columns={[
              { key: "division", label: ar ? "القسم" : "Division" },
              { key: "sales", label: "SAR", render: (row) => money(row.sales) },
              { key: "share", label: ar ? "الحصة" : "Share", render: (row) => `${row.share}%` },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td>{money(headline.grossSales)}</td>
                <td>100%</td>
              </>
            )}
          />
          <h3>{ar ? "المبيعات حسب الفرع والنوع" : "Sales by branch and type"}</h3>
          <p className="misMeta">{ar ? "كما أُدخلت في تالي، قبل المرتجعات." : "As the sale is entered in Tally, before returns."}</p>
          <FilterTable
            empty={ar ? "لا توجد فواتير." : "No invoices."}
            rows={report.branches.map((row) => ({ ...row, id: row.branch }))}
            columns={[
              { key: "branch", label: ar ? "الفرع والنوع" : "Branch and type" },
              { key: "invoices", label: ar ? "الفواتير" : "Invoices" },
              { key: "sales", label: "SAR", render: (row) => money(row.sales) },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td>{report.branches.reduce((sum, row) => sum + row.invoices, 0)}</td>
                <td>{money(report.branches.reduce((sum, row) => sum + row.sales, 0))}</td>
              </>
            )}
          />
        </section>
      ) : null}

      {!loading && report && tab === "customers" ? (
        <section className="moduleCard">
          <h3>{ar ? "العملاء" : "Customers"}</h3>
          <p className="misMeta">
            {ar ? "أكبر 12 عميلاً يصنعون" : "The twelve largest customers make"} {report.topCustomerShare}% {ar ? "من الصافي." : "of net sales."}
          </p>
          <Bars
            rows={report.customers.slice(0, 12).map((row) => ({ label: row.customerName || row.customerCode, net: row.net }))}
            valueKey="net"
            labelKey="label"
          />
          <FilterTable
            empty={ar ? "لا يوجد عملاء." : "No customers."}
            rows={report.customers.map((row) => ({ ...row, id: row.customerCode || row.customerName }))}
            columns={[
              { key: "customer", label: ar ? "العميل" : "Customer", text: (row) => `${row.customerCode} ${row.customerName}`, render: (row) => `${row.customerCode} ${row.customerName}` },
              { key: "division", label: ar ? "القسم" : "Division" },
              { key: "invoices", label: ar ? "الفواتير" : "Invoices" },
              { key: "lastInvoice", label: ar ? "آخر فاتورة" : "Last invoice", render: (row) => dayLabel(row.lastInvoice) },
              { key: "sales", label: ar ? "المبيعات" : "Sales", render: (row) => money(row.sales) },
              { key: "returns", label: ar ? "المرتجعات" : "Returns", render: (row) => money(row.returns) },
              { key: "net", label: ar ? "الصافي" : "Net sales", render: (row) => money(row.net) },
              { key: "share", label: ar ? "الحصة" : "Share", render: (row) => `${row.share}%` },
            ]}
            footer={(
              <>
                <td>{ar ? "إجمالي العملاء" : "Total of all customers"}</td>
                <td />
                <td>{headline.invoices}</td>
                <td />
                <td>{money(headline.grossSales)}</td>
                <td>{money(headline.returnsTotal)}</td>
                <td>{money(headline.netSales)}</td>
                <td>100%</td>
              </>
            )}
          />
          <h3>{ar ? "اشتروا سابقاً وليس في هذه الفترة" : "Bought before, not in this period"}</h3>
          <p className="misMeta">
            {report.lapsedCount} {ar ? "عميلاً اشتروا في الفترة السابقة ولم يشتروا هنا. يظهر أكبر 25." : "customers bought in the period before and not in the period chosen. The 25 largest are shown."}
          </p>
          <FilterTable
            empty={ar ? "لا يوجد عملاء متوقفون." : "No lapsed customers."}
            rows={report.lapsed.map((row) => ({ ...row, id: row.customerCode }))}
            columns={[
              { key: "customer", label: ar ? "العميل" : "Customer", text: (row) => `${row.customerCode} ${row.customerName}`, render: (row) => `${row.customerCode} ${row.customerName}` },
              { key: "division", label: ar ? "القسم" : "Division" },
              { key: "lastInvoice", label: ar ? "آخر فاتورة" : "Last invoice", render: (row) => dayLabel(row.lastInvoice) },
              { key: "salesThen", label: ar ? "مبيعات سابقة" : "Sales then, SAR", render: (row) => money(row.salesThen) },
            ]}
            footer={(
              <>
                <td>{ar ? "إجمالي الظاهر" : "Total shown"}</td>
                <td />
                <td />
                <td>{money(report.lapsed.reduce((sum, row) => sum + row.salesThen, 0))}</td>
              </>
            )}
          />
        </section>
      ) : null}

      {!loading && report && tab === "divisions" ? (
        <section className="moduleCard">
          <h3>{ar ? "صافي المبيعات حسب القسم" : "Net sales by division"}</h3>
          <Bars rows={report.divisions.map((row) => ({ label: row.division, net: row.net }))} valueKey="net" labelKey="label" />
          <FilterTable
            empty={ar ? "لا توجد أقسام." : "No divisions."}
            rows={report.divisions.map((row) => ({ ...row, id: row.division }))}
            columns={[
              { key: "division", label: ar ? "القسم" : "Division" },
              { key: "invoices", label: ar ? "الفواتير" : "Invoices" },
              { key: "sales", label: ar ? "المبيعات" : "Sales", render: (row) => money(row.sales) },
              { key: "returns", label: ar ? "المرتجعات" : "Returns", render: (row) => money(row.returns) },
              { key: "returnedPct", label: ar ? "نسبة المرتجع" : "Returned", render: (row) => (row.returnedPct == null ? "—" : `${row.returnedPct}%`) },
              { key: "net", label: ar ? "الصافي" : "Net sales", render: (row) => money(row.net) },
              { key: "share", label: ar ? "الحصة" : "Share", render: (row) => `${row.share}%` },
              { key: "collected", label: ar ? "المحصل" : "Collected", render: (row) => money(row.collected) },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td>{headline.invoices}</td>
                <td>{money(headline.grossSales)}</td>
                <td>{money(headline.returnsTotal)}</td>
                <td>{headline.returnedPct}%</td>
                <td>{money(headline.netSales)}</td>
                <td>100%</td>
                <td>{money(headline.collected)}</td>
              </>
            )}
          />
          <h3>{ar ? "شهراً بشهر" : "Month by month"}</h3>
          <p className="misMeta">{ar ? "صافي المبيعات. يعرض كل شهر في التقرير مهما كانت الفترة." : "Net sales. This table shows every month in the report, whatever period is chosen."}</p>
          <FilterTable
            empty={ar ? "لا توجد أشهر." : "No months."}
            rows={report.monthRows.map((row) => ({ ...row, id: row.division }))}
            columns={[
              { key: "division", label: ar ? "القسم" : "Division" },
              ...report.months.map((ym) => ({
                key: ym,
                label: monthLabel(ym),
                text: (row) => row.values[ym],
                render: (row) => money(row.values[ym]),
                className: () => "moduleBiMonthCell--current",
              })),
              { key: "total", label: ar ? "الإجمالي" : "Total", render: (row) => money(row.total), className: () => "moduleBiTotalCol" },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                {report.months.map((ym) => (
                  <td key={ym}>{money(report.monthRows.reduce((sum, row) => sum + (row.values[ym] || 0), 0))}</td>
                ))}
                <td className="moduleBiTotalCol">{money(report.monthRows.reduce((sum, row) => sum + row.total, 0))}</td>
              </>
            )}
          />
        </section>
      ) : null}

      {!loading && report && tab === "returns" ? (
        <section className="moduleCard">
          <h3>
            {money(headline.returnsTotal)} {ar ? "عادت،" : "came back,"} {headline.returnedPct}% {ar ? "من المبيعات" : "of sales"}
          </h3>
          <p className="misMeta">
            {report.creditNoteCount} {ar ? "إشعار دائن لـ" : "credit notes for"} {report.returns.length} {ar ? "عميلاً." : "customers."}
          </p>
          <Bars rows={report.returns.slice(0, 12).map((row) => ({ label: row.customerName || row.customerCode, returned: row.returned }))} valueKey="returned" labelKey="label" />
          <h3>{ar ? "المرتجعات حسب القسم" : "Returns by division"}</h3>
          <Bars
            rows={report.divisions.filter((row) => row.returns > 0).map((row) => ({ label: row.division, returns: row.returns }))}
            valueKey="returns"
            labelKey="label"
          />
          <FilterTable
            empty={ar ? "لا مرتجعات." : "No returns."}
            rows={report.returns.map((row) => ({ ...row, id: `${row.customerCode}-${row.customerName}` }))}
            columns={[
              { key: "customer", label: ar ? "العميل" : "Customer", text: (row) => `${row.customerCode} ${row.customerName}`, render: (row) => `${row.customerCode} ${row.customerName}` },
              { key: "division", label: ar ? "القسم" : "Division" },
              { key: "creditNotes", label: ar ? "إشعارات الدائن" : "Credit notes" },
              { key: "returned", label: ar ? "المرتجع" : "Returned, SAR", render: (row) => money(row.returned) },
              { key: "sales", label: ar ? "مبيعات الفترة" : "Sales in the period", render: (row) => money(row.sales) },
              {
                key: "returnedPct",
                label: ar ? "نسبة المرتجع" : "Returned",
                text: (row) => (row.soldEarlier ? "Sold earlier" : `${row.returnedPct}%`),
                render: (row) => (row.soldEarlier ? (ar ? "بيع سابق" : "Sold earlier") : `${row.returnedPct}%`),
              },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td />
                <td>{report.creditNoteCount}</td>
                <td>{money(headline.returnsTotal)}</td>
                <td />
                <td />
              </>
            )}
          />
        </section>
      ) : null}

      {!loading && report && tab === "salesmen" ? (
        <section className="moduleCard">
          <h3>{ar ? "طلبات مفوترة حسب المندوب" : "Invoiced orders by salesman"}</h3>
          <p className="misMeta">
            {ar
              ? "من طلبات التطبيق. مبيعات تالي الشهرية حسب المندوب تبقى في شريحة الفريق حتى لا تتكرر."
              : "From submitted app orders. Monthly Tally salesman sales stay on the Team slide, so this list is not repeated there."}
          </p>
          <Bars rows={report.salesmen.filter((row) => row.invoicedAmount > 0).map((row) => ({ label: row.salesman, invoicedAmount: row.invoicedAmount }))} valueKey="invoicedAmount" labelKey="label" />
          <h3>{ar ? "طلبات ما زالت معلقة" : "Orders still pending"}</h3>
          <p className="misMeta">{ar ? "كما هي الآن، مهما كانت الفترة." : "As of now, whatever period is chosen."}</p>
          <Bars rows={report.salesmen.filter((row) => row.pendingAmount > 0).map((row) => ({ label: row.salesman, pendingAmount: row.pendingAmount }))} valueKey="pendingAmount" labelKey="label" />
          <FilterTable
            empty={ar ? "لا مندوبين." : "No salesmen."}
            rows={report.salesmen.map((row) => ({ ...row, id: row.salesman }))}
            columns={[
              { key: "salesman", label: ar ? "المندوب" : "Salesman" },
              { key: "ordersPlaced", label: ar ? "طلبات الفترة" : "Orders placed" },
              { key: "invoiced", label: ar ? "مفوتر" : "Invoiced" },
              { key: "invoicedAmount", label: ar ? "المفوتر" : "Invoiced, SAR", render: (row) => money(row.invoicedAmount) },
              { key: "average", label: ar ? "المتوسط" : "Average, SAR", render: (row) => (row.average == null ? "—" : money(row.average)) },
              { key: "creditNotes", label: ar ? "إشعارات دائن تالي" : "Credit notes, SAR", render: (row) => money(row.creditNotes) },
              { key: "pendingNow", label: ar ? "معلق الآن" : "Pending now" },
              { key: "pendingAmount", label: ar ? "المعلق" : "Pending, SAR", render: (row) => money(row.pendingAmount) },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td>{report.salesmen.reduce((sum, row) => sum + row.ordersPlaced, 0)}</td>
                <td>{report.salesmen.reduce((sum, row) => sum + row.invoiced, 0)}</td>
                <td>{money(report.salesmen.reduce((sum, row) => sum + row.invoicedAmount, 0))}</td>
                <td />
                <td>{money(report.salesmen.reduce((sum, row) => sum + row.creditNotes, 0))}</td>
                <td>{report.pendingOrders.length}</td>
                <td>{money(report.pendingAmount)}</td>
              </>
            )}
          />
        </section>
      ) : null}

      {!loading && report && tab === "pending" ? (
        <section className="moduleCard">
          <h3>
            {report.pendingOrders.length} {ar ? "طلبات منتظرة،" : "orders waiting,"} SAR {money(report.pendingAmount)}
          </h3>
          <p className="misMeta">
            {ar ? "لقطة للإدارة فقط. متابعة الاعتماد والفوترة تبقى في الطلبات المعلقة." : "Management snapshot only. Approval and invoicing stay on Old Pending Orders."}
            {" "}
            <Link href="/management/pending-orders">{ar ? "فتح الطلبات المعلقة" : "Open pending orders"}</Link>
          </p>
          <Bars rows={report.pendingOrders.map((row) => ({ label: row.orderNumber, amount: row.amount }))} valueKey="amount" labelKey="label" />
          <FilterTable
            empty={ar ? "لا طلبات معلقة." : "No pending orders."}
            rows={report.pendingOrders.map((row) => ({ ...row, id: row.orderId }))}
            columns={[
              { key: "orderNumber", label: ar ? "الطلب" : "Order" },
              { key: "customer", label: ar ? "العميل" : "Customer", text: (row) => `${row.customerName} ${row.customerCode}`, render: (row) => `${row.customerName}${row.customerCode ? ` (${row.customerCode})` : ""}` },
              { key: "salesman", label: ar ? "المندوب" : "Salesman" },
              { key: "placed", label: ar ? "تاريخ الطلب" : "Placed", render: (row) => dayLabel(row.placed) },
              { key: "waitingDays", label: ar ? "الانتظار" : "Waiting", render: (row) => `${row.waitingDays} ${ar ? "يوم" : "days"}` },
              { key: "amount", label: "SAR", render: (row) => money(row.amount) },
              { key: "bucket", label: ar ? "الحالة" : "Status", render: (row) => row.bucket },
              { key: "lastWord", label: ar ? "آخر ملاحظة" : "Last word" },
            ]}
            footer={(
              <>
                <td>{ar ? "الإجمالي" : "Total"}</td>
                <td />
                <td />
                <td />
                <td />
                <td>{money(report.pendingAmount)}</td>
                <td />
                <td />
              </>
            )}
          />
        </section>
      ) : null}
    </div>
  );
}
