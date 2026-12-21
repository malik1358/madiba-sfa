"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import ExportableTable from "../../components/ExportableTable";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { formatKsaDateTime, getKsaDateString } from "../../lib/workdayActivity";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Order to Invoice", ar: "من الطلب إلى الفاتورة" },
  subtitle: {
    en: "Orders posted on the selected KSA day, invoices made that day, and every submitted order still waiting for an invoice. Division is the order’s pricing city.",
    ar: "الطلبات المُرسلة في يوم السعودية المحدد، والفواتير التي أُصدرت فيه، وكل طلب مُرسل ما زال بانتظار فاتورة. القسم هو مدينة التسعير.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading the order to invoice board…", ar: "جاري تحميل لوحة الطلبات والفواتير…" },
  refresh: { en: "Refresh", ar: "تحديث" },
  date: { en: "Report date", ar: "تاريخ التقرير" },
  asOf: { en: "As at", ar: "حتى" },
  invoicedToday: { en: "Invoiced today", ar: "فُوتر اليوم" },
  pendingNow: { en: "Pending now", ar: "معلّق الآن" },
  waitingOver4h: { en: "Waiting over 4h", ar: "بانتظار أكثر من 4 ساعات" },
  fromEarlier: { en: "from earlier days", ar: "من أيام سابقة" },
  needsApproval: { en: "Needs approval", ar: "بانتظار الموافقة" },
  ordersToday: { en: "Orders received today", ar: "طلبات وصلت اليوم" },
  avgCreated: { en: "Avg creation time", ar: "متوسط مدة إنشاء الفاتورة" },
  avgCreatedHint: { en: "Order created → invoice uploaded", ar: "من إنشاء الطلب إلى رفع الفاتورة" },
  invoicesWord: { en: "invoices", ar: "فواتير" },
  divisionTitle: { en: "Division today", ar: "الأقسام اليوم" },
  divisionHint: {
    en: "Orders today and invoices are for this day. Pending is the open backlog as at the report time, including earlier days.",
    ar: "طلبات اليوم والفواتير لهذا اليوم. المعلّق هو المتراكم المفتوح حتى وقت التقرير، بما فيه الأيام السابقة.",
  },
  division: { en: "Division", ar: "القسم" },
  ordersCol: { en: "Orders today", ar: "طلبات اليوم" },
  invoicesCol: { en: "Invoices", ar: "الفواتير" },
  sales: { en: "Sales (SAR)", ar: "المبيعات (ريال)" },
  share: { en: "Share of sales", ar: "حصة المبيعات" },
  pending: { en: "Pending", ar: "معلّق" },
  pendingValue: { en: "Pending value (SAR)", ar: "قيمة المعلّق (ريال)" },
  performanceTitle: { en: "Invoicer performance", ar: "أداء معدّي الفواتير" },
  performanceHint: {
    en: "Green is the better result. Time taken starts at approval when the order has one, otherwise when the order was posted. The clock runs through the night.",
    ar: "الأخضر هو النتيجة الأفضل. يبدأ الوقت من الموافقة إن وُجدت، وإلا من وقت إرسال الطلب. الساعة تستمر ليلاً.",
  },
  measure: { en: "Measure", ar: "المقياس" },
  leads: { en: "Leads", ar: "المتقدم" },
  invoicedTitle: { en: "Invoiced today", ar: "فُوتر اليوم" },
  time: { en: "Time", ar: "الوقت" },
  invoice: { en: "Invoice", ar: "الفاتورة" },
  order: { en: "Order", ar: "الطلب" },
  customer: { en: "Customer", ar: "العميل" },
  by: { en: "By", ar: "بواسطة" },
  items: { en: "Items", ar: "الأصناف" },
  creationTime: { en: "Creation time", ar: "وقت الإصدار" },
  amount: { en: "Amount (SAR)", ar: "المبلغ (ريال)" },
  noInvoices: { en: "No invoices yet today.", ar: "لا فواتير اليوم بعد." },
  noDivisions: { en: "No orders or invoices for this day.", ar: "لا طلبات أو فواتير لهذا اليوم." },
  pendingTitle: { en: "Pending orders, oldest first", ar: "الطلبات المعلّقة، الأقدم أولاً" },
  pendingHint: { en: "Pink rows have been waiting more than 4 hours.", ar: "الصفوف الوردية بانتظار أكثر من 4 ساعات." },
  divisionSalesman: { en: "Division / salesman", ar: "القسم / المندوب" },
  posted: { en: "Posted", ar: "أُرسل" },
  waiting: { en: "Waiting", ar: "الانتظار" },
  value: { en: "Value (SAR)", ar: "القيمة (ريال)" },
  status: { en: "Status", ar: "الحالة" },
  noPending: { en: "No orders are waiting for an invoice.", ar: "لا طلبات بانتظار فاتورة." },
  approvalTitle: { en: "Needs approval", ar: "بانتظار الموافقة" },
  approvalHint: {
    en: "Submitted orders whose invoice status is Pending for approval.",
    ar: "طلبات مُرسلة حالتها بانتظار الموافقة.",
  },
  why: { en: "Why", ar: "السبب" },
  noApproval: { en: "Nothing is waiting for approval.", ar: "لا شيء بانتظار الموافقة." },
  total: { en: "Total", ar: "الإجمالي" },
  all: { en: "All", ar: "الكل" },
  accessDenied: {
    en: "Only admin, manager, invoice maker, or report user can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير أو مستخدم التقارير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
};

const MEASURE_TEXT = {
  invoices: { en: "Invoices made", ar: "الفواتير المُصدرة" },
  sales: { en: "Sales value (SAR)", ar: "قيمة المبيعات (ريال)" },
  items: { en: "Items invoiced", ar: "الأصناف المفوترة" },
  itemsPerInvoice: { en: "Items per invoice", ar: "أصناف لكل فاتورة" },
  avgWork: { en: "Average time taken (lower is better)", ar: "متوسط الوقت (الأقل أفضل)" },
  avgPosted: {
    en: "Order to invoice, incl. approval wait (lower is better)",
    ar: "من الطلب إلى الفاتورة شاملاً الانتظار (الأقل أفضل)",
  },
  avgCreated: {
    en: "Average creation time, order created to invoice uploaded (lower is better)",
    ar: "متوسط وقت الإصدار من إنشاء الطلب إلى رفع الفاتورة (الأقل أفضل)",
  },
  fastest: { en: "Fastest invoice (lower is better)", ar: "أسرع فاتورة (الأقل أفضل)" },
  within4h: { en: "Done within 4h", ar: "أُنجزت خلال 4 ساعات" },
};

const DIVISION_KEYS = ["division", "ordersToday", "invoices", "sales", "shareLabel", "pending", "pendingValue"];
const INVOICED_KEYS = ["timeLabel", "invoiceFileNumber", "orderNumber", "division", "customerLabel", "by", "items", "createdLabel", "amount"];
const PENDING_KEYS = ["orderNumber", "divisionSalesman", "customerLabel", "postedLabel", "waitingLabel", "value", "status"];
const APPROVAL_KEYS = ["orderNumber", "division", "customerLabel", "why"];

function formatBoardDuration(secondsValue) {
  if (secondsValue == null) return "-";
  const seconds = Math.floor(Number(secondsValue));
  if (!Number.isFinite(seconds) || seconds < 0) return "-";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  return amount.toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCount(value) {
  const count = Number(value);
  if (!Number.isFinite(count)) return "0";
  return count.toLocaleString("en-SA");
}

function DivisionTable({ rows, salesTotal, t }) {
  const filterValueOf = useCallback((row, key) => {
    if (key === "division") return row.division || "";
    if (key === "ordersToday") return formatCount(row.ordersToday);
    if (key === "invoices") return formatCount(row.invoices);
    if (key === "sales") return formatAmount(row.sales);
    if (key === "shareLabel") return row.shareLabel || "0%";
    if (key === "pending") return formatCount(row.pending);
    if (key === "pendingValue") return formatAmount(row.pendingValue);
    return "";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, DIVISION_KEYS, filterValueOf);
  const totals = useMemo(() => visibleRows.reduce((sum, row) => ({
    ordersToday: sum.ordersToday + Number(row.ordersToday || 0),
    invoices: sum.invoices + Number(row.invoices || 0),
    sales: sum.sales + Number(row.sales || 0),
    pending: sum.pending + Number(row.pending || 0),
    pendingValue: sum.pendingValue + Number(row.pendingValue || 0),
  }), { ordersToday: 0, invoices: 0, sales: 0, pending: 0, pendingValue: 0 }), [visibleRows]);
  const share = salesTotal > 0 ? `${((totals.sales / salesTotal) * 100).toFixed(1)}%` : "0%";
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  return (
    <ExportableTable filename="order-invoice-board-divisions" sheetName="Divisions" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead {...headProps} label={t("division")} filterKey="division" />
            <BiExcelHead {...headProps} label={t("ordersCol")} filterKey="ordersToday" />
            <BiExcelHead {...headProps} label={t("invoicesCol")} filterKey="invoices" />
            <BiExcelHead {...headProps} label={t("sales")} filterKey="sales" className="moduleBiTotalCol" />
            <BiExcelHead {...headProps} label={t("share")} filterKey="shareLabel" />
            <BiExcelHead {...headProps} label={t("pending")} filterKey="pending" />
            <BiExcelHead {...headProps} label={t("pendingValue")} filterKey="pendingValue" className="moduleBiTotalCol" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.length ? visibleRows.map((row) => (
            <tr key={row.division}>
              <td>{row.division}</td>
              <td>{formatCount(row.ordersToday)}</td>
              <td>{formatCount(row.invoices)}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.sales)}</td>
              <td>{row.shareLabel || "0%"}</td>
              <td>{formatCount(row.pending)}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.pendingValue)}</td>
            </tr>
          )) : (
            <tr>
              <td colSpan={7}>{t("noDivisions")}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{formatCount(totals.ordersToday)}</td>
            <td>{formatCount(totals.invoices)}</td>
            <td className="moduleBiTotalCol">{formatAmount(totals.sales)}</td>
            <td>{share}</td>
            <td>{formatCount(totals.pending)}</td>
            <td className="moduleBiTotalCol">{formatAmount(totals.pendingValue)}</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function PerformanceTable({ people, measures, language, t }) {
  const rows = useMemo(() => (measures || []).map((measure) => ({
    ...measure,
    measureLabel: MEASURE_TEXT[measure.key]?.[language === "ar" ? "ar" : "en"] || measure.key,
  })), [measures, language]);
  const keys = useMemo(() => ["measure", "leader", ...(people || []).map((person) => person.userId)], [people]);
  const filterValueOf = useCallback((row, key) => {
    if (key === "measure") return row.measureLabel || "";
    if (key === "leader") return row.leaderLabel || "-";
    return row.cells?.[key]?.text || "-";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, keys, filterValueOf);
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  return (
    <ExportableTable filename="order-invoice-board-invoicers" sheetName="Invoicers" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead {...headProps} label={t("measure")} filterKey="measure" />
            {(people || []).map((person) => (
              <BiExcelHead {...headProps} key={person.userId} label={person.name} filterKey={person.userId} />
            ))}
            <BiExcelHead {...headProps} label={t("leads")} filterKey="leader" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={row.key}>
              <td>{row.measureLabel}</td>
              {(people || []).map((person) => {
                const cell = row.cells?.[person.userId] || { text: "-", leads: false };
                return (
                  <td key={person.userId} className={cell.leads ? "moduleBiMonthCell--up" : undefined}>
                    {cell.text}
                  </td>
                );
              })}
              <td className={row.leaderLabel && row.leaderLabel !== "-" ? "moduleBiMonthCell--up" : undefined}>
                {row.leaderLabel || "-"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ExportableTable>
  );
}

function InvoicedTable({ rows, t }) {
  const filterValueOf = useCallback((row, key) => {
    if (key === "timeLabel") return row.timeLabel || "";
    if (key === "invoiceFileNumber") return row.invoiceFileNumber || "";
    if (key === "orderNumber") return row.orderNumber || "";
    if (key === "division") return row.division || "";
    if (key === "customerLabel") return row.customerLabel || "";
    if (key === "by") return row.by || "";
    if (key === "items") return formatCount(row.items);
    if (key === "createdLabel") return row.createdLabel || "-";
    if (key === "amount") return formatAmount(row.amount);
    return "";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, INVOICED_KEYS, filterValueOf);
  const totals = useMemo(() => visibleRows.reduce((sum, row) => ({
    items: sum.items + Number(row.items || 0),
    amount: sum.amount + Number(row.amount || 0),
    createdTotal: sum.createdTotal + (Number.isFinite(Number(row.createdSeconds)) ? Number(row.createdSeconds) : 0),
    createdCount: sum.createdCount + (Number.isFinite(Number(row.createdSeconds)) ? 1 : 0),
  }), { items: 0, amount: 0, createdTotal: 0, createdCount: 0 }), [visibleRows]);
  const avgCreated = totals.createdCount ? totals.createdTotal / totals.createdCount : null;
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  return (
    <ExportableTable filename="order-invoice-board-invoiced" sheetName="Invoiced" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead {...headProps} label={t("time")} filterKey="timeLabel" />
            <BiExcelHead {...headProps} label={t("invoice")} filterKey="invoiceFileNumber" />
            <BiExcelHead {...headProps} label={t("order")} filterKey="orderNumber" />
            <BiExcelHead {...headProps} label={t("division")} filterKey="division" />
            <BiExcelHead {...headProps} label={t("customer")} filterKey="customerLabel" />
            <BiExcelHead {...headProps} label={t("by")} filterKey="by" />
            <BiExcelHead {...headProps} label={t("items")} filterKey="items" />
            <BiExcelHead {...headProps} label={t("creationTime")} filterKey="createdLabel" />
            <BiExcelHead {...headProps} label={t("amount")} filterKey="amount" className="moduleBiTotalCol" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.length ? visibleRows.map((row) => (
            <tr key={`${row.orderId}-${row.uploadedMs}`}>
              <td>{row.timeLabel}</td>
              <td>{row.invoiceFileNumber}</td>
              <td>{row.orderNumber}</td>
              <td>{row.division}</td>
              <td>{row.customerLabel}</td>
              <td>{row.by}</td>
              <td>{formatCount(row.items)}</td>
              <td>{row.createdLabel || "-"}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.amount)}</td>
            </tr>
          )) : (
            <tr>
              <td colSpan={9}>{t("noInvoices")}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{formatCount(visibleRows.length)}</td>
            <td />
            <td />
            <td />
            <td />
            <td>{formatCount(totals.items)}</td>
            <td>{formatBoardDuration(avgCreated)}</td>
            <td className="moduleBiTotalCol">{formatAmount(totals.amount)}</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function PendingTable({ rows, t }) {
  const filterValueOf = useCallback((row, key) => {
    if (key === "orderNumber") return row.orderNumber || "";
    if (key === "divisionSalesman") return row.divisionSalesman || "";
    if (key === "customerLabel") return row.customerLabel || "";
    if (key === "postedLabel") return row.postedLabel || "";
    if (key === "waitingLabel") return row.waitingLabel || "";
    if (key === "value") return formatAmount(row.value);
    if (key === "status") return row.status || "";
    return "";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, PENDING_KEYS, filterValueOf);
  const totalValue = useMemo(
    () => visibleRows.reduce((sum, row) => sum + Number(row.value || 0), 0),
    [visibleRows],
  );
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  return (
    <ExportableTable filename="order-invoice-board-pending" sheetName="Pending" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead {...headProps} label={t("order")} filterKey="orderNumber" />
            <BiExcelHead {...headProps} label={t("divisionSalesman")} filterKey="divisionSalesman" />
            <BiExcelHead {...headProps} label={t("customer")} filterKey="customerLabel" />
            <BiExcelHead {...headProps} label={t("posted")} filterKey="postedLabel" />
            <BiExcelHead {...headProps} label={t("waiting")} filterKey="waitingLabel" />
            <BiExcelHead {...headProps} label={t("value")} filterKey="value" className="moduleBiTotalCol" />
            <BiExcelHead {...headProps} label={t("status")} filterKey="status" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.length ? visibleRows.map((row) => (
            <tr key={row.orderId} className={row.over4h ? "orderInvoiceBoardLate" : undefined}>
              <td>{row.orderNumber}</td>
              <td>{row.divisionSalesman}</td>
              <td>{row.customerLabel}</td>
              <td>{row.postedLabel}</td>
              <td>{row.waitingLabel}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.value)}</td>
              <td>{row.status}</td>
            </tr>
          )) : (
            <tr>
              <td colSpan={7}>{t("noPending")}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{formatCount(visibleRows.length)}</td>
            <td />
            <td />
            <td />
            <td className="moduleBiTotalCol">{formatAmount(totalValue)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function ApprovalTable({ rows, t }) {
  const filterValueOf = useCallback((row, key) => {
    if (key === "orderNumber") return row.orderNumber || "";
    if (key === "division") return row.division || "";
    if (key === "customerLabel") return row.customerLabel || "";
    if (key === "why") return row.why || "";
    return "";
  }, []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(rows, APPROVAL_KEYS, filterValueOf);
  const headProps = { options, filters, onChange: setFilter, allLabel: t("all") };

  return (
    <ExportableTable filename="order-invoice-board-approval" sheetName="Approval" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead {...headProps} label={t("order")} filterKey="orderNumber" />
            <BiExcelHead {...headProps} label={t("division")} filterKey="division" />
            <BiExcelHead {...headProps} label={t("customer")} filterKey="customerLabel" />
            <BiExcelHead {...headProps} label={t("why")} filterKey="why" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.length ? visibleRows.map((row) => (
            <tr key={row.orderId}>
              <td>{row.orderNumber}</td>
              <td>{row.division}</td>
              <td>{row.customerLabel}</td>
              <td>{row.why}</td>
            </tr>
          )) : (
            <tr>
              <td colSpan={4}>{t("noApproval")}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{formatCount(visibleRows.length)}</td>
            <td />
            <td />
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

export default function OrderInvoiceBoardPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const supabaseClient = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [reportDate, setReportDate] = useState(() => getKsaDateString());
  const [report, setReport] = useState(null);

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
      const params = new URLSearchParams({ date: reportDate });
      const response = await fetch(`/api/order-invoice-board?${params.toString()}`, {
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
  }, [reportDate]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const summary = report?.summary || {};
  const people = useMemo(() => (Array.isArray(report?.invoicers) ? report.invoicers : []), [report]);
  const divisions = useMemo(() => (Array.isArray(report?.divisions) ? report.divisions : []), [report]);
  const invoiced = useMemo(() => (Array.isArray(report?.invoiced) ? report.invoiced : []), [report]);
  const pending = useMemo(() => (Array.isArray(report?.pending) ? report.pending : []), [report]);
  const approvals = useMemo(() => (Array.isArray(report?.approvals) ? report.approvals : []), [report]);
  const asOfLabel = formatKsaDateTime(report?.window?.asOfIso) || "—";

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Order to invoice unavailable"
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
              <Link href="/management" className="moduleBackLink">{t("back")}</Link>
            </div>
          </div>

          <section className="moduleSection">
            <div className="moduleSectionHeader">
              <h2>{t("title")}</h2>
              <label className="moduleInlineField">
                <span>{t("date")}</span>
                <input
                  type="date"
                  value={reportDate}
                  onChange={(event) => setReportDate(event.target.value)}
                />
              </label>
              <button type="button" className="moduleInlineButton" onClick={loadReport}>{t("refresh")}</button>
            </div>
            <p className="moduleHint">{t("asOf")} {asOfLabel}</p>
            {error ? <p className="moduleHint">{error}</p> : null}
            {loading ? (
              <div className="moduleLoading">{t("loading")}</div>
            ) : (
              <>
                <div className="moduleMetricGrid moduleMetricGridCols6 orderInvoiceBoardCards">
                  <article className="moduleMetricCard orderInvoiceBoardCard--invoiced">
                    <span>{t("invoicedToday")}</span>
                    <strong>{formatCount(summary.invoicedCount)}</strong>
                    <em>SAR {formatAmount(summary.invoicedValue)}</em>
                  </article>
                  <article className="moduleMetricCard orderInvoiceBoardCard--pending">
                    <span>{t("pendingNow")}</span>
                    <strong>{formatCount(summary.pendingCount)}</strong>
                    <em>SAR {formatAmount(summary.pendingValue)}</em>
                  </article>
                  <article className="moduleMetricCard orderInvoiceBoardCard--late">
                    <span>{t("waitingOver4h")}</span>
                    <strong>{formatCount(summary.lateCount)}</strong>
                    <em>{formatCount(summary.lateFromEarlierDays)} {t("fromEarlier")}</em>
                  </article>
                  <article className="moduleMetricCard orderInvoiceBoardCard--approval">
                    <span>{t("needsApproval")}</span>
                    <strong>{formatCount(summary.approvalCount)}</strong>
                  </article>
                  <article className="moduleMetricCard orderInvoiceBoardCard--received">
                    <span>{t("ordersToday")}</span>
                    <strong>{formatCount(summary.ordersTodayCount)}</strong>
                  </article>
                  <article className="moduleMetricCard orderInvoiceBoardCard--created">
                    <span>{t("avgCreated")}</span>
                    <strong>{summary.avgCreatedLabel || "-"}</strong>
                    <em>{t("avgCreatedHint")}</em>
                  </article>
                </div>

                <p className="orderInvoiceBoardPeople">
                  {people.map((person) => (
                    <span key={person.userId}>
                      {person.name} {formatCount(person.invoiceCount)} {t("invoicesWord")} | SAR {formatAmount(person.salesValue)} | {t("avgCreated")} {person.avgCreatedLabel || "-"}
                    </span>
                  ))}
                </p>

                <div className="moduleSectionHeader">
                  <h2>{t("divisionTitle")}</h2>
                </div>
                <p className="moduleHint">{t("divisionHint")}</p>
                <DivisionTable rows={divisions} salesTotal={Number(summary.invoicedValue) || 0} t={t} />

                <div className="moduleSectionHeader">
                  <h2>{t("performanceTitle")}</h2>
                </div>
                <p className="moduleHint">{t("performanceHint")}</p>
                <PerformanceTable people={people} measures={report?.measures || []} language={language} t={t} />

                <div className="moduleSectionHeader">
                  <h2>{t("invoicedTitle")}</h2>
                  <span>{formatCount(invoiced.length)}</span>
                </div>
                <InvoicedTable rows={invoiced} t={t} />

                <div className="moduleSectionHeader">
                  <h2>{t("pendingTitle")}</h2>
                  <span>{formatCount(pending.length)} · SAR {formatAmount(summary.pendingValue)}</span>
                </div>
                <p className="moduleHint">{t("pendingHint")}</p>
                <PendingTable rows={pending} t={t} />

                <div className="moduleSectionHeader">
                  <h2>{t("approvalTitle")}</h2>
                  <span>{formatCount(approvals.length)}</span>
                </div>
                <p className="moduleHint">{t("approvalHint")}</p>
                <ApprovalTable rows={approvals} t={t} />
              </>
            )}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
