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
import { formatKsaDateTime, formatKsaTime, getKsaDateString } from "../../lib/workdayActivity";
import BiExcelHead, { useBiExcelFilters } from "../business-dashboard/BiExcelHead";

const TEXT = {
  title: { en: "Invoice Upload Timing", ar: "توقيت رفع الفواتير" },
  subtitle: {
    en: "Invoices uploaded on the selected KSA day, by each user, with the time between consecutive uploads.",
    ar: "الفواتير المرفوعة في يوم السعودية المحدد، حسب كل مستخدم، مع الوقت بين كل رفع والذي يليه.",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading invoice uploads…", ar: "جاري تحميل رفع الفواتير…" },
  refresh: { en: "Refresh", ar: "تحديث" },
  date: { en: "Report date", ar: "تاريخ التقرير" },
  uploads: { en: "Uploads", ar: "الرفوعات" },
  uploaders: { en: "Users", ar: "المستخدمون" },
  avgGap: { en: "Avg gap", ar: "متوسط الفجوة" },
  medianGap: { en: "Median gap", ar: "وسيط الفجوة" },
  summaryTitle: { en: "By user", ar: "حسب المستخدم" },
  detailTitle: { en: "Upload list", ar: "قائمة الرفع" },
  user: { en: "User", ar: "المستخدم" },
  code: { en: "Code", ar: "الرمز" },
  role: { en: "Role", ar: "الدور" },
  count: { en: "Uploads", ar: "الرفوعات" },
  first: { en: "First upload", ar: "أول رفع" },
  last: { en: "Last upload", ar: "آخر رفع" },
  span: { en: "Span", ar: "المدة" },
  minGap: { en: "Min gap", ar: "أقل فجوة" },
  maxGap: { en: "Max gap", ar: "أكبر فجوة" },
  avgMake: { en: "Avg time to make", ar: "متوسط وقت الإصدار" },
  seq: { en: "#", ar: "#" },
  uploadedAt: { en: "Uploaded (KSA)", ar: "وقت الرفع (السعودية)" },
  gap: { en: "Gap from previous", ar: "الفجوة عن السابق" },
  timeToMake: { en: "Time to make", ar: "وقت الإصدار" },
  order: { en: "Order", ar: "الطلب" },
  invoice: { en: "Invoice file", ar: "ملف الفاتورة" },
  customer: { en: "Customer", ar: "العميل" },
  customerCode: { en: "Customer code", ar: "رمز العميل" },
  salesman: { en: "Salesman", ar: "المندوب" },
  amount: { en: "Amount excl. VAT", ar: "المبلغ بدون ضريبة" },
  total: { en: "Total", ar: "الإجمالي" },
  all: { en: "All", ar: "الكل" },
  noRows: {
    en: "No invoice PDFs were uploaded on this KSA day.",
    ar: "لم تُرفع أي فواتير PDF في يوم السعودية هذا.",
  },
  hint: {
    en: "Gap from previous is the wait between this upload and the same user’s previous upload that day. Time to make is order created → invoice uploaded (stored build seconds when available).",
    ar: "الفجوة عن السابق هي الانتظار بين هذا الرفع ورفع المستخدم نفسه السابق في اليوم. وقت الإصدار من إنشاء الطلب إلى رفع الفاتورة (الثواني المخزّنة عند توفرها).",
  },
  accessDenied: {
    en: "Only admin, manager, or invoice maker can open this report.",
    ar: "هذا التقرير للمدير أو الأدمن أو معد الفواتير.",
  },
  signIn: { en: "Please login again.", ar: "يرجى تسجيل الدخول مرة أخرى." },
};

const PEOPLE_FILTER_KEYS = [
  "uploaderName",
  "uploaderCode",
  "uploaderRole",
  "uploadCount",
  "firstUploadAtIso",
  "lastUploadAtIso",
  "span",
  "avgGap",
  "medianGap",
  "minGap",
  "maxGap",
  "avgTimeToMake",
];

const DETAIL_FILTER_KEYS = [
  "uploaderName",
  "sequence",
  "uploadedAtIso",
  "gapFromPrevious",
  "timeToMake",
  "orderNumber",
  "invoiceFileNumber",
  "customerName",
  "customerCode",
  "salesmanName",
  "amountExclVat",
];

function formatAmount(value) {
  if (value == null || value === "") return "—";
  return Number(value || 0).toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateTime(value) {
  return formatKsaDateTime(value) || "—";
}

function formatTimeOnly(value) {
  return formatKsaTime(value) || "—";
}

function peopleCellValue(row, key) {
  if (key === "uploaderName") return row.uploaderName || "";
  if (key === "uploaderCode") return row.uploaderCode || "";
  if (key === "uploaderRole") return row.uploaderRole || "";
  if (key === "uploadCount") return String(row.uploadCount ?? "");
  if (key === "firstUploadAtIso") return formatTimeOnly(row.firstUploadAtIso);
  if (key === "lastUploadAtIso") return formatTimeOnly(row.lastUploadAtIso);
  if (key === "span") return row.span || "-";
  if (key === "avgGap") return row.avgGap || "-";
  if (key === "medianGap") return row.medianGap || "-";
  if (key === "minGap") return row.minGap || "-";
  if (key === "maxGap") return row.maxGap || "-";
  if (key === "avgTimeToMake") return row.avgTimeToMake || "-";
  return "";
}

function detailCellValue(row, key) {
  if (key === "uploaderName") return row.uploaderName || "";
  if (key === "sequence") return String(row.sequence ?? "");
  if (key === "uploadedAtIso") return formatDateTime(row.uploadedAtIso);
  if (key === "gapFromPrevious") return row.gapFromPrevious || "-";
  if (key === "timeToMake") return row.timeToMake || "-";
  if (key === "orderNumber") return row.orderNumber || "";
  if (key === "invoiceFileNumber") return row.invoiceFileNumber || "";
  if (key === "customerName") return row.customerName || "";
  if (key === "customerCode") return row.customerCode || "";
  if (key === "salesmanName") return row.salesmanName || "";
  if (key === "amountExclVat") return formatAmount(row.amountExclVat);
  return "";
}

function PeopleTable({ rows, t }) {
  const filterValueOf = useCallback((row, key) => peopleCellValue(row, key), []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(
    rows,
    PEOPLE_FILTER_KEYS,
    filterValueOf,
  );
  const totalUploads = useMemo(
    () => visibleRows.reduce((sum, row) => sum + Number(row.uploadCount || 0), 0),
    [visibleRows],
  );

  if (!rows.length) return null;

  return (
    <ExportableTable filename="invoice-upload-timing-by-user" sheetName="By user" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead label={t("user")} filterKey="uploaderName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("code")} filterKey="uploaderCode" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("role")} filterKey="uploaderRole" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("count")} filterKey="uploadCount" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
            <BiExcelHead label={t("first")} filterKey="firstUploadAtIso" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("last")} filterKey="lastUploadAtIso" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("span")} filterKey="span" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("avgGap")} filterKey="avgGap" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("medianGap")} filterKey="medianGap" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("minGap")} filterKey="minGap" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("maxGap")} filterKey="maxGap" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("avgMake")} filterKey="avgTimeToMake" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={row.userId}>
              <td>{row.uploaderName}</td>
              <td>{row.uploaderCode || "—"}</td>
              <td>{row.uploaderRole || "—"}</td>
              <td className="moduleBiTotalCol">{row.uploadCount}</td>
              <td>{formatTimeOnly(row.firstUploadAtIso)}</td>
              <td>{formatTimeOnly(row.lastUploadAtIso)}</td>
              <td>{row.span || "-"}</td>
              <td>{row.avgGap || "-"}</td>
              <td>{row.medianGap || "-"}</td>
              <td>{row.minGap || "-"}</td>
              <td>{row.maxGap || "-"}</td>
              <td>{row.avgTimeToMake || "-"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td>
            <td>{visibleRows.length}</td>
            <td />
            <td className="moduleBiTotalCol">{totalUploads}</td>
            <td />
            <td />
            <td />
            <td />
            <td />
            <td />
            <td />
            <td />
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

function DetailTable({ rows, t }) {
  const filterValueOf = useCallback((row, key) => detailCellValue(row, key), []);
  const { filters, options, visibleRows, setFilter } = useBiExcelFilters(
    rows,
    DETAIL_FILTER_KEYS,
    filterValueOf,
  );
  const totalAmount = useMemo(
    () => visibleRows.reduce((sum, row) => sum + (Number.isFinite(Number(row.amountExclVat)) ? Number(row.amountExclVat) : 0), 0),
    [visibleRows],
  );

  if (!rows.length) {
    return <p className="moduleHint">{t("noRows")}</p>;
  }

  return (
    <ExportableTable filename="invoice-upload-timing-list" sheetName="Uploads" className="moduleTableWrap moduleBiTableWrap">
      <table className="moduleTable moduleBiTable">
        <thead>
          <tr>
            <BiExcelHead label={t("user")} filterKey="uploaderName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("seq")} filterKey="sequence" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("uploadedAt")} filterKey="uploadedAtIso" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("gap")} filterKey="gapFromPrevious" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("timeToMake")} filterKey="timeToMake" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("order")} filterKey="orderNumber" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("invoice")} filterKey="invoiceFileNumber" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("customer")} filterKey="customerName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("customerCode")} filterKey="customerCode" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("salesman")} filterKey="salesmanName" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} />
            <BiExcelHead label={t("amount")} filterKey="amountExclVat" options={options} filters={filters} onChange={setFilter} allLabel={t("all")} className="moduleBiTotalCol" />
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={`${row.uploadedBy}-${row.orderId}-${row.uploadedAtIso}`}>
              <td>{row.uploaderName}</td>
              <td>{row.sequence}</td>
              <td>{formatDateTime(row.uploadedAtIso)}</td>
              <td>{row.gapFromPrevious || "-"}</td>
              <td>{row.timeToMake || "-"}</td>
              <td>{row.orderNumber}</td>
              <td>{row.invoiceFileNumber}</td>
              <td>{row.customerName || "—"}</td>
              <td>{row.customerCode || "—"}</td>
              <td>{row.salesmanName || "—"}</td>
              <td className="moduleBiTotalCol">{formatAmount(row.amountExclVat)}</td>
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
            <td className="moduleBiTotalCol">{formatAmount(totalAmount)}</td>
          </tr>
        </tfoot>
      </table>
    </ExportableTable>
  );
}

export default function InvoiceUploadTimingPage() {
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
      const response = await fetch(`/api/invoice-upload-timing?${params.toString()}`, {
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

  const people = useMemo(() => (Array.isArray(report?.people) ? report.people : []), [report]);
  const rows = useMemo(() => (Array.isArray(report?.rows) ? report.rows : []), [report]);

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Invoice upload timing unavailable"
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
            <p className="moduleHint">
              {t("uploads")}: {report?.summary?.uploadCount ?? 0}
              {" · "}
              {t("uploaders")}: {report?.summary?.uploaderCount ?? 0}
              {" · "}
              {t("avgGap")}: {report?.summary?.avgGap || "-"}
              {" · "}
              {t("medianGap")}: {report?.summary?.medianGap || "-"}
            </p>
            <p className="moduleHint">{t("hint")}</p>
            {error ? <p className="moduleHint">{error}</p> : null}
            {loading ? (
              <div className="moduleLoading">{t("loading")}</div>
            ) : (
              <>
                <div className="moduleSectionHeader">
                  <h2>{t("summaryTitle")}</h2>
                  <span>{people.length}</span>
                </div>
                <PeopleTable rows={people} t={t} />
                <div className="moduleSectionHeader">
                  <h2>{t("detailTitle")}</h2>
                  <span>{rows.length}</span>
                </div>
                <DetailTable rows={rows} t={t} />
              </>
            )}
          </section>
        </div>
      </main>
    </MorningAttendanceGate>
  );
}
