"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import MultiSelectDropdown from "../../components/MultiSelectDropdown";
import { resolveCustomerMasterExportFields } from "../../lib/customerCode.js";
import { normalizeCustomerMasterSearch } from "../../lib/customerMasterQuery.js";
import { formatGpsUpdatedAt, gpsSourceLabel } from "../../lib/customerGpsHistory.js";
import { resolveAuthSession } from "../../lib/authSession";
import { getSupabaseClient } from "../../lib/supabase";
import { fetchSalesScope } from "../../lib/salesScope";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { useAppPopup } from "../../components/AppPopupProvider";
import CustomerDocumentsPanel from "./CustomerDocumentsPanel";
import ExportableTable from "../../components/ExportableTable";

const TEXT = {
  title: { en: "Customer Master", ar: "سجل العملاء" },
  subtitle: {
    en: "View and maintain customer GPS locations for visit distance checks",
    ar: "عرض وتحديث مواقع GPS للعملاء لفحص مسافة الزيارة",
  },
  back: { en: "← Management", ar: "← الإدارة" },
  loading: { en: "Loading customers...", ar: "جاري تحميل العملاء..." },
  search: { en: "Search code or name", ar: "بحث بالكود أو الاسم" },
  missingGps: { en: "Missing GPS only", ar: "بدون GPS فقط" },
  gpsFilter: { en: "GPS filter", ar: "تصفية GPS" },
  gpsAll: { en: "All customers", ar: "كل العملاء" },
  gpsWith: { en: "With GPS", ar: "مع GPS" },
  gpsWithout: { en: "Without GPS", ar: "بدون GPS" },
  refresh: { en: "Refresh", ar: "تحديث" },
  import: { en: "Import GPS Excel", ar: "استيراد GPS من Excel" },
  importHint: {
    en: "Select the Excel file with columns Party Name, Lattitude, Longitutde, then click Upload.",
    ar: "اختر ملف Excel بأعمدة Party Name و Lattitude و Longitutde ثم اضغط رفع.",
  },
  chooseFile: { en: "Choose file", ar: "اختر ملف" },
  capturePhoto: { en: "Capture photo", ar: "التقاط صورة" },
  upload: { en: "Upload GPS", ar: "رفع GPS" },
  uploading: { en: "Uploading...", ar: "جاري الرفع..." },
  clearFile: { en: "Clear", ar: "إلغاء" },
  selectedFile: { en: "Selected file", ar: "الملف المختار" },
  noFileSelected: { en: "No file selected yet.", ar: "لم يتم اختيار ملف بعد." },
  code: { en: "Code", ar: "الكود" },
  customer: { en: "Customer", ar: "العميل" },
  salesman: { en: "Salesman", ar: "المندوب" },
  cityArea: { en: "City / Area", ar: "المدينة / المنطقة" },
  latitude: { en: "Latitude", ar: "خط العرض" },
  longitude: { en: "Longitude", ar: "خط الطول" },
  gpsUpdated: { en: "GPS updated", ar: "تحديث GPS" },
  gpsUpdatedBy: { en: "Updated by", ar: "حدّثه" },
  gpsHistory: { en: "GPS history", ar: "سجل GPS" },
  gpsHistoryTitle: { en: "GPS update history", ar: "سجل تحديثات GPS" },
  gpsSource: { en: "Source", ar: "المصدر" },
  previousGps: { en: "Previous GPS", ar: "GPS السابق" },
  noGpsHistory: { en: "No GPS updates recorded yet. Run sql/setup_customer_gps_history.sql in Supabase if this stays empty after saves.", ar: "لا يوجد سجل لتحديثات GPS بعد." },
  loadingHistory: { en: "Loading GPS history...", ar: "جاري تحميل سجل GPS..." },
  closeHistory: { en: "Close", ar: "إغلاق" },
  status: { en: "Status", ar: "الحالة" },
  actions: { en: "Actions", ar: "الإجراءات" },
  save: { en: "Save", ar: "حفظ" },
  audit: { en: "Audit", ar: "مراجعة" },
  active: { en: "Active", ar: "نشط" },
  inactive: { en: "Inactive", ar: "غير نشط" },
  hasGps: { en: "GPS saved", ar: "GPS محفوظ" },
  noGps: { en: "Missing GPS", ar: "بدون GPS" },
  noRows: { en: "No customers found.", ar: "لا يوجد عملاء." },
  accessDenied: { en: "Only admin or manager can access customer master.", ar: "فقط المدير أو الأدمن يمكنه الوصول لسجل العملاء." },
  page: { en: "Page", ar: "صفحة" },
  of: { en: "of", ar: "من" },
  prev: { en: "Previous", ar: "السابق" },
  next: { en: "Next", ar: "التالي" },
  showing: { en: "Showing", ar: "عرض" },
  filterWithGps: { en: "with GPS", ar: "مع GPS" },
  filterWithoutGps: { en: "without GPS", ar: "بدون GPS" },
  filterAll: { en: "all customers", ar: "كل العملاء" },
  activeFilter: { en: "Status filter", ar: "تصفية الحالة" },
  activeAll: { en: "All statuses", ar: "كل الحالات" },
  activeOnly: { en: "Active only", ar: "نشط فقط" },
  inactiveOnly: { en: "Inactive only", ar: "غير نشط فقط" },
  outstandingFilter: { en: "Outstanding filter", ar: "تصفية المستحقات" },
  outstandingAll: { en: "All balances", ar: "كل الأرصدة" },
  outstandingWith: { en: "With outstanding", ar: "مع مستحقات" },
  outstandingWithout: { en: "No outstanding", ar: "بدون مستحقات" },
  outstanding: { en: "Outstanding", ar: "المستحقات" },
  filterActive: { en: "active", ar: "نشط" },
  filterInactive: { en: "inactive", ar: "غير نشط" },
  filterWithOutstanding: { en: "with outstanding", ar: "مع مستحقات" },
  filterWithoutOutstanding: { en: "no outstanding", ar: "بدون مستحقات" },
  exportExcel: { en: "Export Excel", ar: "تصدير Excel" },
  exporting: { en: "Exporting...", ar: "جاري التصدير..." },
  documents: { en: "Documents", ar: "المستندات" },
  documentsTitle: { en: "Customer documents", ar: "مستندات العميل" },
  closeDocuments: { en: "Close", ar: "إغلاق" },
  documentsHint: {
    en: "Compulsory: CR, VAT, and national address. Optional: Balady license and credit application. Files are linked on CR National Number.",
    ar: "إلزامي: السجل التجاري وضريبة القيمة المضافة والعنوان الوطني. اختياري: رخصة بلدي وطلب التسهيلات. الربط برقم السجل الوطني.",
  },
  missingCompulsory: { en: "Missing compulsory documents", ar: "مستندات إلزامية ناقصة" },
  compulsoryComplete: { en: "Compulsory documents are on file.", ar: "المستندات الإلزامية موجودة." },
  creditExpiry: { en: "Credit application expiry", ar: "انتهاء طلب التسهيلات" },
  creditExpired: { en: "Expired", ar: "منتهٍ" },
  creditMissing: { en: "No credit application on file (optional, used for order approval).", ar: "لا يوجد طلب تسهيلات (اختياري، يُستخدم لاعتماد الطلب)." },
  loadingDocuments: { en: "Loading documents...", ar: "جاري تحميل المستندات..." },
  compulsory: { en: "Compulsory", ar: "إلزامي" },
  optional: { en: "Optional", ar: "اختياري" },
  issueDate: { en: "Issue date", ar: "تاريخ الإصدار" },
  expiryDate: { en: "Expiry date", ar: "تاريخ الانتهاء" },
  datesRequired: { en: "Enter issue date and expiry date before uploading.", ar: "أدخل تاريخ الإصدار وتاريخ الانتهاء قبل الرفع." },
  openFile: { en: "Open file", ar: "فتح الملف" },
  salesmanFilesTitle: { en: "Sent by the salesman, to be checked", ar: "مرسلة من المندوب وتحتاج إلى مراجعة" },
  salesmanFilesHint: {
    en: "These files do not count as approved documents. Open and check each one, then upload it below with its dates and numbers.",
    ar: "لا تُحتسب هذه الملفات كمستندات معتمدة. افتح كل ملف وراجعه، ثم ارفعه أدناه مع التواريخ والأرقام.",
  },
  noFileYet: { en: "No file uploaded yet.", ar: "لم يُرفع ملف بعد." },
  creditCr: { en: "CR on the form", ar: "رقم السجل في النموذج" },
  vatNumber: { en: "VAT registration number", ar: "الرقم الضريبي" },
  uploadDocument: { en: "Upload", ar: "رفع" },
  uploadingDocument: { en: "Uploading...", ar: "جاري الرفع..." },
  transfer: { en: "Transfer", ar: "نقل" },
  transferTitle: { en: "Transfer customer", ar: "نقل العميل" },
  transferHint: {
    en: "Assign to another salesman. Both the previous and new salesman will still see this customer.",
    ar: "تعيين لمندوب آخر. سيبقى العميل ظاهراً للمندوب السابق والمندوب الجديد.",
  },
  transferTo: { en: "New salesman", ar: "المندوب الجديد" },
  currentSalesman: { en: "Current salesman", ar: "المندوب الحالي" },
  sharedWith: { en: "shared with", ar: "مشترك مع" },
  confirmTransfer: { en: "Transfer", ar: "نقل" },
  cancel: { en: "Cancel", ar: "إلغاء" },
  transferring: { en: "Transferring...", ar: "جاري النقل..." },
  selectSalesman: { en: "Select salesman", ar: "اختر المندوب" },
};

function hasSavedGps(row) {
  const lat = Number(row?.latitude);
  const lng = Number(row?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
}

function formatCoordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : "";
}

function formatOutstanding(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "0";
  return number.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export default function CustomerMasterPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const { showPopup } = useAppPopup();
  const supabaseClient = getSupabaseClient();

  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState("");
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [importSummary, setImportSummary] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [gpsSelection, setGpsSelection] = useState([]);
  const [activeSelection, setActiveSelection] = useState([]);
  const [outstandingSelection, setOutstandingSelection] = useState([]);
  const gpsFilter = gpsSelection.length === 1 ? gpsSelection[0] : "all";
  const activeFilter = activeSelection.length === 1 ? activeSelection[0] : "all";
  const outstandingFilter = outstandingSelection.length === 1 ? outstandingSelection[0] : "all";
  const [drafts, setDrafts] = useState({});
  const [documentsCustomer, setDocumentsCustomer] = useState(null);
  const [historyCustomer, setHistoryCustomer] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [salesmen, setSalesmen] = useState([]);
  const [transferCustomer, setTransferCustomer] = useState(null);
  const [transferSalesmanCode, setTransferSalesmanCode] = useState("");
  const [transferring, setTransferring] = useState(false);

  usePopupMessages({ error, message: importSummary });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextSearch = normalizeCustomerMasterSearch(params.get("search"));
    if (!nextSearch) return;
    setSearch(nextSearch);
    setDebouncedSearch(nextSearch);
  }, []);

  useEffect(() => {
    if (!accessDenied) return;
    showPopup({ message: t("accessDenied"), variant: "error" });
  }, [accessDenied, showPopup, t]);

  useEffect(() => {
    if (!documentsCustomer) return;
    window.requestAnimationFrame(() => {
      document.getElementById("customer-documents-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [documentsCustomer]);

  useEffect(() => {
    if (!historyCustomer) return;
    window.requestAnimationFrame(() => {
      document.getElementById("customer-gps-history-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [historyCustomer]);

  const loadCustomers = useCallback(async (page = 1) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const params = new URLSearchParams({
        page: String(page),
        limit: "50",
      });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (gpsFilter !== "all") params.set("gpsFilter", gpsFilter);
      if (activeFilter !== "all") params.set("activeFilter", activeFilter);
      if (outstandingFilter !== "all") params.set("outstandingFilter", outstandingFilter);

      const response = await fetch(`/api/admin/customers?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await response.json().catch(() => ({}));

      if (response.status === 403) {
        setAccessDenied(true);
        setCustomers([]);
        return;
      }

      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load customers.");
      }

      setCustomers(Array.isArray(payload.customers) ? payload.customers : []);
      setPagination(payload.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 });
      setDrafts({});
    } catch (err) {
      setError(err.message || "Unable to load customers.");
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, gpsFilter, activeFilter, outstandingFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(normalizeCustomerMasterSearch(search));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    loadCustomers(1);
  }, [loadCustomers]);

  useEffect(() => {
    let cancelled = false;
    fetchSalesScope()
      .then((scope) => {
        if (cancelled) return;
        const rows = (Array.isArray(scope?.visibleMembers) ? scope.visibleMembers : [])
          .map((member) => ({
            id: member.id || member.salesman_code,
            salesman_code: String(member.salesman_code || "").trim(),
            salesman_name: String(member.salesman_name || member.salesman_code || "").trim(),
          }))
          .filter((member) => member.salesman_code)
          .sort((left, right) => (left.salesman_name || left.salesman_code).localeCompare(right.salesman_name || right.salesman_code));
        setSalesmen(rows);
      })
      .catch(() => {
        if (!cancelled) setSalesmen([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filterLabel = useMemo(() => {
    const parts = [];
    if (gpsFilter === "with") parts.push(t("filterWithGps"));
    else if (gpsFilter === "without") parts.push(t("filterWithoutGps"));
    else parts.push(t("filterAll"));

    if (activeFilter === "active") parts.push(t("filterActive"));
    else if (activeFilter === "inactive") parts.push(t("filterInactive"));

    if (outstandingFilter === "with") parts.push(t("filterWithOutstanding"));
    else if (outstandingFilter === "without") parts.push(t("filterWithoutOutstanding"));

    return parts.join(" · ");
  }, [activeFilter, gpsFilter, outstandingFilter, t]);

  const rows = useMemo(() => customers, [customers]);

  async function saveCustomerLocation(customer) {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const draft = drafts[customer.customer_code] || {};
    const latitude = draft.latitude ?? formatCoordinate(customer.latitude);
    const longitude = draft.longitude ?? formatCoordinate(customer.longitude);

    setSavingCode(customer.customer_code);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const response = await fetch("/api/admin/customers", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerCode: customer.customer_code,
          latitude,
          longitude,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to save customer location.");
      }

      setCustomers((current) => current.map((row) => (
        row.customer_code === customer.customer_code
          ? { ...row, ...payload.customer, total_outstanding: row.total_outstanding }
          : row
      )));
      setDrafts((current) => {
        const next = { ...current };
        delete next[customer.customer_code];
        return next;
      });
    } catch (err) {
      setError(err.message || "Unable to save customer location.");
    } finally {
      setSavingCode("");
    }
  }

  async function loadGpsHistory(customer) {
    const supabase = getSupabaseClient();
    if (!supabase || !customer?.customer_code) return;

    setHistoryCustomer(customer);
    setHistoryLoading(true);
    setHistoryRows([]);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const response = await fetch(
        `/api/admin/customers/gps-history?customerCode=${encodeURIComponent(customer.customer_code)}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to load GPS history.");
      }
      setHistoryRows(Array.isArray(payload.history) ? payload.history : []);
    } catch (err) {
      setError(err.message || "Unable to load GPS history.");
      setHistoryRows([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function transferCustomerSalesman() {
    const supabase = getSupabaseClient();
    if (!supabase || !transferCustomer) return;

    setTransferring(true);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const response = await fetch("/api/admin/customers", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerCode: transferCustomer.customer_code,
          salesmanCode: transferSalesmanCode,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to transfer customer.");
      }

      setCustomers((current) => current.map((row) => (
        row.customer_code === transferCustomer.customer_code
          ? { ...row, ...payload.customer, total_outstanding: row.total_outstanding }
          : row
      )));
      setTransferCustomer(null);
      setTransferSalesmanCode("");
      setImportSummary(`${transferCustomer.customer_code} transferred to ${payload.customer?.current_salesman_code || transferSalesmanCode}.`);
    } catch (err) {
      setError(err.message || "Unable to transfer customer.");
    } finally {
      setTransferring(false);
    }
  }

  async function exportCustomersToExcel() {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setExporting(true);
    setError("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (gpsFilter !== "all") params.set("gpsFilter", gpsFilter);
      if (activeFilter !== "all") params.set("activeFilter", activeFilter);
      if (outstandingFilter !== "all") params.set("outstandingFilter", outstandingFilter);

      const response = await fetch(`/api/admin/customers/export?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Unable to export customers.");
      }

      const blob = await response.blob();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const filename = `customer-master-${gpsFilter}-${stamp}.xlsx`;
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || "Unable to export customers.");
    } finally {
      setExporting(false);
    }
  }

  async function importLocations(file) {
    const supabase = getSupabaseClient();
    if (!supabase || !file) return;

    setImporting(true);
    setError("");
    setImportSummary("");

    try {
      const session = await resolveAuthSession(supabase, 8000);
      if (!session?.access_token) throw new Error("Please login again.");

      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/admin/customers/locations", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Unable to import customer locations.");
      }

      const summary = payload.summary || {};
      setImportSummary(
        `Updated ${summary.updated || 0} of ${summary.matched || 0} matched rows. `
        + `Skipped invalid: ${summary.skippedInvalid || 0}. Not found: ${summary.notFound || 0}.`,
      );
      setSelectedFile(null);
      await loadCustomers(pagination.page || 1);
    } catch (err) {
      setError(err.message || "Unable to import customer locations.");
    } finally {
      setImporting(false);
    }
  }

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Customer master unavailable"
        message="Supabase credentials are required for customer master."
      />
    );
  }

  if (accessDenied) {
    return (
      <main className="modulePage" dir={dir}>
        <div className="moduleShell" />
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
              <span>{pagination.total || 0}</span>
            </div>

            <div className="moduleFilterRow" style={{ marginBottom: "12px" }}>
              <input
                className="moduleInput"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("search")}
              />
              <label>
                {t("gpsFilter")}
                <MultiSelectDropdown
                  label={t("gpsFilter")}
                  allLabel={t("gpsAll")}
                  language={language}
                  options={[
                    { value: "with", label: t("gpsWith") },
                    { value: "without", label: t("gpsWithout") },
                  ]}
                  selected={gpsSelection}
                  onChange={setGpsSelection}
                />
              </label>
              <label>
                {t("activeFilter")}
                <MultiSelectDropdown
                  label={t("activeFilter")}
                  allLabel={t("activeAll")}
                  language={language}
                  options={[
                    { value: "active", label: t("activeOnly") },
                    { value: "inactive", label: t("inactiveOnly") },
                  ]}
                  selected={activeSelection}
                  onChange={setActiveSelection}
                />
              </label>
              <label>
                {t("outstandingFilter")}
                <MultiSelectDropdown
                  label={t("outstandingFilter")}
                  allLabel={t("outstandingAll")}
                  language={language}
                  options={[
                    { value: "with", label: t("outstandingWith") },
                    { value: "without", label: t("outstandingWithout") },
                  ]}
                  selected={outstandingSelection}
                  onChange={setOutstandingSelection}
                />
              </label>
              <button type="button" className="moduleInlineButton moduleActionButton" onClick={() => loadCustomers(pagination.page || 1)}>
                {t("refresh")}
              </button>
              <button
                type="button"
                className="moduleInlineButton moduleActionButton"
                disabled={exporting || loading}
                onClick={exportCustomersToExcel}
              >
                {exporting ? t("exporting") : t("exportExcel")}
              </button>
            </div>

            <div className="moduleHint" style={{ marginBottom: "12px" }}>
              {t("showing")} {rows.length} / {pagination.total || 0} ({filterLabel})
              {debouncedSearch ? ` · "${debouncedSearch}"` : ""}
            </div>

            <div className="moduleSection" style={{ marginBottom: "12px" }}>
              <div className="moduleSectionHeader">
                <h2>{t("import")}</h2>
              </div>
              <div className="moduleHint">{t("importHint")}</div>
              <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "8px", alignItems: "center" }}>
                <input
                  id="customer-master-gps-file"
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={importing}
                  style={{ display: "none" }}
                  onChange={(event) => {
                    setSelectedFile(event.target.files?.[0] || null);
                    setImportSummary("");
                  }}
                />
                <label htmlFor="customer-master-gps-file" className="moduleInlineButton moduleActionButton" style={{ cursor: importing ? "not-allowed" : "pointer" }}>
                  {t("chooseFile")}
                </label>
                <button
                  type="button"
                  className="modulePrimaryButton"
                  disabled={!selectedFile || importing}
                  onClick={() => {
                    if (selectedFile) importLocations(selectedFile);
                  }}
                >
                  {importing ? t("uploading") : t("upload")}
                </button>
                {selectedFile ? (
                  <button
                    type="button"
                    className="moduleInlineButton moduleActionButton"
                    disabled={importing}
                    onClick={() => {
                      setSelectedFile(null);
                      const input = document.getElementById("customer-master-gps-file");
                      if (input) input.value = "";
                    }}
                  >
                    {t("clearFile")}
                  </button>
                ) : null}
              </div>
              <div className="moduleHint" style={{ marginTop: "8px" }}>
                {selectedFile
                  ? `${t("selectedFile")}: ${selectedFile.name}`
                  : t("noFileSelected")}
              </div>
            </div>

            {documentsCustomer ? (
              <CustomerDocumentsPanel
                customer={documentsCustomer}
                t={t}
                onClose={() => setDocumentsCustomer(null)}
              />
            ) : null}

            {historyCustomer ? (
              <section id="customer-gps-history-panel" className="moduleSection" style={{ marginBottom: "14px" }}>
                <div className="moduleSectionHeader">
                  <h2>{t("gpsHistoryTitle")}</h2>
                  <button type="button" className="moduleInlineButton" onClick={() => { setHistoryCustomer(null); setHistoryRows([]); }}>
                    {t("closeHistory")}
                  </button>
                </div>
                <div className="moduleHint">
                  {historyCustomer.customer_name || historyCustomer.customer_code}
                  {" · "}
                  {historyCustomer.customer_code}
                </div>
                {historyLoading ? (
                  <div className="moduleLoading">{t("loadingHistory")}</div>
                ) : historyRows.length === 0 ? (
                  <div className="moduleHint">{t("noGpsHistory")}</div>
                ) : (
                  <ExportableTable filename="customer-gps-history" sheetName="GPS History" className="moduleTableWrap">
                    <table className="moduleTable">
                      <thead>
                        <tr>
                          <th>{t("gpsUpdated")}</th>
                          <th>{t("gpsUpdatedBy")}</th>
                          <th>{t("gpsSource")}</th>
                          <th>{t("latitude")}</th>
                          <th>{t("longitude")}</th>
                          <th>{t("previousGps")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyRows.map((entry) => (
                          <tr key={entry.id}>
                            <td>{formatGpsUpdatedAt(entry.created_at) || "-"}</td>
                            <td>{entry.updated_by_name || "-"}</td>
                            <td>{gpsSourceLabel(entry.source)}</td>
                            <td>{entry.latitude ?? "-"}</td>
                            <td>{entry.longitude ?? "-"}</td>
                            <td>
                              {entry.previous_latitude != null && entry.previous_longitude != null
                                ? `${entry.previous_latitude}, ${entry.previous_longitude}`
                                : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ExportableTable>
                )}
              </section>
            ) : null}

            <ExportableTable filename="customer-master" sheetName="Customers" className="moduleTableWrap moduleCustomerMasterTableWrap">
              <table className="moduleTable moduleCustomerMasterTable">
                <thead>
                  <tr>
                    <th className="moduleCustomerMasterSticky moduleCustomerMasterCode">{t("code")}</th>
                    <th className="moduleCustomerMasterSticky moduleCustomerMasterName">{t("customer")}</th>
                    <th>{t("salesman")}</th>
                    <th>{t("cityArea")}</th>
                    <th>{t("outstanding")}</th>
                    <th>{t("latitude")}</th>
                    <th>{t("longitude")}</th>
                    <th>{t("gpsUpdated")}</th>
                    <th>{t("gpsUpdatedBy")}</th>
                    <th>{t("status")}</th>
                    <th>{t("actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const draft = drafts[row.customer_code] || {};
                    const display = resolveCustomerMasterExportFields(row);
                    const customerCode = display.customer_code || row.customer_code || "-";
                    const customerName = display.customer_name || row.customer_name || "-";
                    return (
                      <tr key={row.customer_code || customerName} className="moduleCustomerMasterRow">
                        <td data-label={t("code")} className="moduleCustomerMasterSticky moduleCustomerMasterCode">{customerCode}</td>
                        <td data-label={t("customer")} className="moduleCustomerMasterSticky moduleCustomerMasterName">{customerName}</td>
                        <td data-label={t("salesman")}>
                          <div>{row.current_salesman_code || "-"}</div>
                          {row.previous_salesman_code ? (
                            <div className="moduleHint">{t("sharedWith")} {row.previous_salesman_code}</div>
                          ) : null}
                        </td>
                        <td data-label={t("cityArea")}>{`${row.city || "-"} / ${row.area || "-"}`}</td>
                        <td data-label={t("outstanding")}>{formatOutstanding(row.total_outstanding)}</td>
                        <td data-label={t("latitude")}>
                          <input
                            className="moduleInput"
                            value={draft.latitude ?? formatCoordinate(row.latitude)}
                            onChange={(event) => setDrafts((current) => ({
                              ...current,
                              [row.customer_code]: {
                                ...current[row.customer_code],
                                latitude: event.target.value,
                              },
                            }))}
                          />
                        </td>
                        <td data-label={t("longitude")}>
                          <input
                            className="moduleInput"
                            value={draft.longitude ?? formatCoordinate(row.longitude)}
                            onChange={(event) => setDrafts((current) => ({
                              ...current,
                              [row.customer_code]: {
                                ...current[row.customer_code],
                                longitude: event.target.value,
                              },
                            }))}
                          />
                        </td>
                        <td data-label={t("gpsUpdated")}>
                          {formatGpsUpdatedAt(row.gps_updated_at) || "-"}
                          {row.gps_update_source ? (
                            <div className="moduleHint">{gpsSourceLabel(row.gps_update_source)}</div>
                          ) : null}
                        </td>
                        <td data-label={t("gpsUpdatedBy")}>{row.gps_updated_by_name || "-"}</td>
                        <td data-label={t("status")}>
                          <div>{row.is_active ? t("active") : t("inactive")}</div>
                          <div className="moduleHint">{hasSavedGps(row) ? t("hasGps") : t("noGps")}</div>
                        </td>
                        <td data-label={t("actions")} className="moduleCustomerMasterActions">
                          <div className="moduleInlineStack moduleActionStack">
                            <button
                              type="button"
                              className="moduleInlineButton moduleActionButton"
                              disabled={savingCode === row.customer_code}
                              onClick={() => saveCustomerLocation(row)}
                            >
                              {savingCode === row.customer_code ? "..." : t("save")}
                            </button>
                            <button
                              type="button"
                              className="moduleInlineButton moduleActionButton"
                              onClick={() => loadGpsHistory(row)}
                            >
                              {t("gpsHistory")}
                            </button>
                            <Link
                              href={`/management/customer-audit?customer_code=${encodeURIComponent(row.customer_code || "")}`}
                              className="moduleInlineButton moduleActionButton"
                            >
                              {t("audit")}
                            </Link>
                            <button
                              type="button"
                              className="moduleInlineButton moduleActionButton"
                              onClick={() => setDocumentsCustomer(row)}
                            >
                              {t("documents")}
                            </button>
                            <button
                              type="button"
                              className="moduleInlineButton moduleActionButton"
                              onClick={() => {
                                setTransferCustomer(row);
                                setTransferSalesmanCode("");
                              }}
                            >
                              {t("transfer")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ExportableTable>

            {!loading && rows.length === 0 ? <div className="moduleHint">{t("noRows")}</div> : null}
            {loading ? <div className="moduleLoading">{t("loading")}</div> : null}

            <div className="moduleInlineStack moduleActionStack" style={{ marginTop: "12px" }}>
              <button
                type="button"
                className="moduleInlineButton moduleActionButton"
                disabled={pagination.page <= 1 || loading}
                onClick={() => loadCustomers(pagination.page - 1)}
              >
                {t("prev")}
              </button>
              <span className="moduleHint">
                {t("page")} {pagination.page} {t("of")} {pagination.totalPages}
              </span>
              <button
                type="button"
                className="moduleInlineButton moduleActionButton"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() => loadCustomers(pagination.page + 1)}
              >
                {t("next")}
              </button>
            </div>
          </section>
        </div>
      </main>
      {transferCustomer ? (
        <div className="moduleModalOverlay" role="presentation" onClick={() => !transferring && setTransferCustomer(null)}>
          <div className="moduleModal" role="dialog" aria-labelledby="transfer-customer-title" onClick={(event) => event.stopPropagation()}>
            <h2 id="transfer-customer-title">{t("transferTitle")}</h2>
            <p className="moduleHint">{t("transferHint")}</p>
            <div className="moduleModalForm">
              <label>
                {t("code")}
                <div>{transferCustomer.customer_code}</div>
              </label>
              <label>
                {t("customer")}
                <div>{transferCustomer.customer_name}</div>
              </label>
              <label>
                {t("currentSalesman")}
                <div>{transferCustomer.current_salesman_code || "-"}</div>
              </label>
              <label>
                {t("transferTo")}
                <select
                  className="moduleInput"
                  value={transferSalesmanCode}
                  onChange={(event) => setTransferSalesmanCode(event.target.value)}
                >
                  <option value="">{t("selectSalesman")}</option>
                  {salesmen
                    .filter((salesman) => String(salesman.salesman_code || "").trim().toUpperCase()
                      !== String(transferCustomer.current_salesman_code || "").trim().toUpperCase())
                    .map((salesman) => (
                      <option key={salesman.id || salesman.salesman_code} value={salesman.salesman_code}>
                        {(salesman.salesman_name || salesman.salesman_code)
                          + (salesman.salesman_code ? ` (${salesman.salesman_code})` : "")}
                      </option>
                    ))}
                </select>
              </label>
              <div className="moduleOrderActions">
                <button
                  type="button"
                  className="modulePrimaryButton"
                  disabled={!transferSalesmanCode || transferring}
                  onClick={transferCustomerSalesman}
                >
                  {transferring ? t("transferring") : t("confirmTransfer")}
                </button>
                <button
                  type="button"
                  className="moduleInlineButton moduleActionButton"
                  disabled={transferring}
                  onClick={() => setTransferCustomer(null)}
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </MorningAttendanceGate>
  );
}
