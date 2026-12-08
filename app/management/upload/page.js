"use client";

import { useEffect, useState } from "react";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import MorningAttendanceGate from "../../components/MorningAttendanceGate";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { getSupabaseClient } from "../../lib/supabase";
import SupabaseUnavailable from "../../components/SupabaseUnavailable";
import { usePopupMessages } from "../../hooks/usePopupMessages";
import { friendlyErrorMessage, REQUEST_TIMEOUT_MESSAGE } from "../../lib/abortError";
import { formatKsaDateTime } from "../../lib/workdayActivity";
import { invalidateCollectionQueuesForUser, invalidateCustomerHistoryCache, invalidateOutstandingCache } from "../../lib/mobileDataCache";

/** Keep under route maxDuration (300s) so the client sees a clear timeout, not a dropped connection. */
const SALES_UPLOAD_FETCH_MS = 280_000;

const TEXT = {
  title: { en: "Upload Sales Data", ar: "رفع بيانات المبيعات" },
  subtitle: { en: "Upload a sales Excel file to refresh only the transaction dates found in that file. All other dates stay unchanged.", ar: "ارفع ملف مبيعات إكسل لتحديث تواريخ المعاملات الموجودة في الملف فقط. باقي التواريخ تبقى كما هي." },
  dashboard: { en: "← Dashboard", ar: "← الرئيسية" },
  lastSalesUpload: { en: "Last sales upload", ar: "آخر رفع للمبيعات" },
  lastOutstandingUpload: { en: "Last outstanding upload", ar: "آخر رفع للمتأخرات" },
  lastReceiptUpload: { en: "Last receipt upload", ar: "آخر رفع للسندات" },
  noSalesUploadYet: { en: "No sales upload yet.", ar: "لا يوجد رفع للمبيعات بعد." },
  noOutstandingUploadYet: { en: "No outstanding upload yet.", ar: "لا يوجد رفع للمتأخرات بعد." },
  noReceiptUploadYet: { en: "No receipt upload yet.", ar: "لا يوجد رفع للسندات بعد." },
  loadingLastUploads: { en: "Loading last upload dates...", ar: "جاري تحميل تواريخ آخر رفع..." },
  downloadFile: { en: "Download file", ar: "تحميل الملف" },
  downloadingFile: { en: "Downloading...", ar: "جاري التحميل..." },
  downloadReceiptTemplate: { en: "Download Receipt template", ar: "تنزيل قالب سندات القبض" },
  downloadPaymentTemplate: { en: "Download Payment template", ar: "تنزيل قالب سندات الصرف" },
  lastStockUpload: { en: "Last end-of-day stock upload", ar: "آخر رفع لمخزون نهاية اليوم" },
  lastStockByCity: { en: "Last file by city", ar: "آخر ملف لكل مدينة" },
  noStockUploadYet: { en: "No end-of-day stock upload yet.", ar: "لا يوجد رفع لمخزون نهاية اليوم بعد." },
  downloadStockTemplate: { en: "Download stock template", ar: "تنزيل قالب المخزون" },
  viewStock: { en: "View city stock", ar: "عرض المخزون حسب المدينة" },
  cityRiyadh: { en: "Riyadh", ar: "الرياض" },
  cityDammam: { en: "Dammam", ar: "الدمام" },
  cityJeddah: { en: "Jeddah", ar: "جدة" },
  stockItemsShort: { en: "items", ar: "أصناف" },
  stockDateLabel: { en: "Stock date if the file has none", ar: "تاريخ المخزون إذا لم يوجد في الملف" },
  stockTitle: { en: "End-of-day stock, city wise", ar: "مخزون نهاية اليوم حسب المدينة" },
  stockBody: {
    en: "Upload the closing stock for Riyadh, Dammam, and Jeddah. Use one row per item with a quantity column for each city, one row per godown, or one sheet named for each city. A file that includes all three cities replaces that stock date. A file for one city updates only that city and keeps the others. The next day is compared with this snapshot.",
    ar: "ارفع مخزون الإغلاق للرياض والدمام وجدة. يمكن أن يكون الملف صفًا لكل صنف مع كمية لكل مدينة، أو صفًا لكل مستودع، أو ورقة باسم كل مدينة. ملف المدن الثلاث يستبدل تاريخ المخزون. ملف مدينة واحدة يحدّث تلك المدينة فقط ويبقي الباقي. اليوم التالي يُقارن بهذه اللقطة.",
  },
  chooseStockFile: { en: "Choose end-of-day stock Excel", ar: "اختر ملف مخزون نهاية اليوم" },
  uploadStock: { en: "Upload end-of-day stock", ar: "رفع مخزون نهاية اليوم" },
  uploadingStock: { en: "Uploading end-of-day stock...", ar: "جاري رفع مخزون نهاية اليوم..." },
  stockProcessing: { en: "Reading city quantities and saving the end-of-day stock snapshot.", ar: "جاري قراءة كميات المدن وحفظ لقطة مخزون نهاية اليوم." },
};

function formatUploadTimestamp(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return formatKsaDateTime(value);
}

export default function UploadSalesPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [partialDates, setPartialDates] = useState(null);
  const [outstandingFile, setOutstandingFile] = useState(null);
  const [outstandingUploading, setOutstandingUploading] = useState(false);
  const [outstandingResult, setOutstandingResult] = useState(null);
  const [outstandingError, setOutstandingError] = useState("");
  const [receiptFile, setReceiptFile] = useState(null);
  const [includePaymentVouchers, setIncludePaymentVouchers] = useState(false);
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [receiptResult, setReceiptResult] = useState(null);
  const [receiptError, setReceiptError] = useState("");
  const [itemUnitFile, setItemUnitFile] = useState(null);
  const [itemUnitUploading, setItemUnitUploading] = useState(false);
  const [itemUnitResult, setItemUnitResult] = useState(null);
  const [itemUnitError, setItemUnitError] = useState("");
  const [lastSalesUpload, setLastSalesUpload] = useState(null);
  const [lastOutstandingUpload, setLastOutstandingUpload] = useState(null);
  const [lastReceiptUpload, setLastReceiptUpload] = useState(null);
  const [lastItemUnitUpload, setLastItemUnitUpload] = useState(null);
  const [stockFile, setStockFile] = useState(null);
  const [stockDate, setStockDate] = useState("");
  const [stockUploading, setStockUploading] = useState(false);
  const [stockResult, setStockResult] = useState(null);
  const [stockError, setStockError] = useState("");
  const [lastStockUpload, setLastStockUpload] = useState(null);
  const [loadingLastUploads, setLoadingLastUploads] = useState(true);
  const [downloadingKind, setDownloadingKind] = useState("");
  const [templateDownloading, setTemplateDownloading] = useState("");

  const uploadSuccessMessage = result
    ? String(result.message || result.fileName || "Sales data updated successfully.").trim()
    : "";
  const outstandingSuccessMessage = outstandingResult
    ? String(outstandingResult.message || outstandingResult.fileName || "Outstanding data updated successfully.").trim()
    : "";
  const receiptSuccessMessage = receiptResult
    ? String(receiptResult.message || receiptResult.fileName || "Receipt register updated successfully.").trim()
    : "";
  const itemUnitSuccessMessage = itemUnitResult
    ? String(itemUnitResult.message || itemUnitResult.fileName || "Item master units updated successfully.").trim()
    : "";
  const stockSuccessMessage = stockResult
    ? String(stockResult.message || stockResult.fileName || "End-of-day stock updated successfully.").trim()
    : "";

  usePopupMessages({
    error: error || outstandingError || receiptError || itemUnitError || stockError,
    message: uploadSuccessMessage || outstandingSuccessMessage || receiptSuccessMessage || itemUnitSuccessMessage || stockSuccessMessage,
  });

  const supabaseClient = getSupabaseClient();

  async function loadLastUploadInfo() {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setLoadingLastUploads(false);
      return;
    }

    setLoadingLastUploads(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        setLastSalesUpload(null);
        setLastOutstandingUpload(null);
        setLastReceiptUpload(null);
        setLastItemUnitUpload(null);
        setLastStockUpload(null);
        return;
      }

      const [salesBatchResult, outstandingResponse, salesFileMetaResponse, receiptResponse, itemUnitResponse, stockResponse] = await Promise.all([
        supabase
          .from("import_batches")
          .select("file_name,completed_at,started_at,status,customer_count,total_rows")
          .eq("status", "ACTIVE")
          .order("completed_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle(),
        fetch("/api/outstanding", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }),
        fetch("/api/upload-files?kind=sales&meta=1", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }),
        fetch("/api/receipts", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }),
        fetch("/api/tally-item-units", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }),
        fetch("/api/eod-stock?summary=1", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }),
      ]);

      if (salesBatchResult.error) throw salesBatchResult.error;

      const salesFileMeta = await salesFileMetaResponse.json().catch(() => ({}));

      setLastSalesUpload(salesBatchResult.data ? {
        fileName: salesBatchResult.data.file_name || "",
        uploadedAt: salesBatchResult.data.completed_at || salesBatchResult.data.started_at || "",
        rowsCount: salesBatchResult.data.total_rows || 0,
        customersCount: salesBatchResult.data.customer_count || 0,
        canDownload: Boolean(salesFileMetaResponse.ok && salesFileMeta.success && salesFileMeta.available),
      } : null);

      const outstandingPayload = await outstandingResponse.json().catch(() => ({}));
      setLastOutstandingUpload(
        outstandingResponse.ok
        && outstandingPayload.success
        && outstandingPayload.uploadedAt
          ? {
              fileName: outstandingPayload.fileName || "",
              uploadedAt: outstandingPayload.uploadedAt,
              rowsCount: outstandingPayload.rowsCount || 0,
              canDownload: Boolean(outstandingPayload.canDownload),
            }
          : null,
      );

      const receiptPayload = await receiptResponse.json().catch(() => ({}));
      setLastReceiptUpload(
        receiptResponse.ok
        && receiptPayload.success
        && receiptPayload.uploadedAt
          ? {
              fileName: receiptPayload.fileName || "",
              uploadedAt: receiptPayload.uploadedAt,
              rowsCount: receiptPayload.rowsCount || 0,
              matchedCount: receiptPayload.matchedCount || 0,
              canDownload: Boolean(receiptPayload.canDownload),
            }
          : null,
      );

      const itemUnitPayload = await itemUnitResponse.json().catch(() => ({}));
      setLastItemUnitUpload(
        itemUnitResponse.ok
        && itemUnitPayload.success
        && !itemUnitPayload.setupRequired
          ? {
              unitsCount: Number(itemUnitPayload.unitsCount || 0),
              uploadedAt: itemUnitPayload.updatedAt || "",
            }
          : null,
      );

      const stockPayload = await stockResponse.json().catch(() => ({}));
      const cityUploads = stockPayload.cityUploads && typeof stockPayload.cityUploads === "object"
        ? stockPayload.cityUploads
        : {};
      setLastStockUpload(
        stockResponse.ok
        && stockPayload.success
        && (stockPayload.uploadedAt || Object.values(cityUploads).some(Boolean))
          ? {
              fileName: stockPayload.fileName || "",
              uploadedAt: stockPayload.uploadedAt,
              stockDate: stockPayload.stockDate || "",
              itemCount: stockPayload.itemCount || 0,
              canDownload: Boolean(stockPayload.canDownload),
              cityUploads,
              cityItemCounts: stockPayload.cityItemCounts || {},
              cityLabels: stockPayload.cityLabels || {},
            }
          : null,
      );
    } catch {
      setLastSalesUpload(null);
      setLastOutstandingUpload(null);
      setLastReceiptUpload(null);
      setLastItemUnitUpload(null);
      setLastStockUpload(null);
    } finally {
      setLoadingLastUploads(false);
    }
  }

  useEffect(() => {
    loadLastUploadInfo();
  }, []);

  async function downloadUploadedFile(kind, fallbackName, city = "") {
    const normalizedKind = String(kind || "").trim().toLowerCase();
    const normalizedCity = String(city || "").trim().toLowerCase();
    const downloadKey = normalizedCity ? `${normalizedKind}:${normalizedCity}` : normalizedKind;
    if (!["sales", "outstanding", "receipt", "eod-stock"].includes(normalizedKind) || downloadingKind) return;

    setDownloadingKind(downloadKey);
    setError("");
    setOutstandingError("");
    setReceiptError("");
    setStockError("");

    try {
      const supabase = getSupabaseClient();
      if (!supabase) throw new Error("Supabase is not configured.");

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your login session has expired. Please login again.");
      }

      const cityQuery = normalizedKind === "eod-stock" && normalizedCity
        ? `&city=${encodeURIComponent(normalizedCity)}`
        : "";
      const response = await fetch(`/api/upload-files?kind=${normalizedKind}${cityQuery}`, {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Unable to download uploaded file.");
      }

      const blob = await response.blob();
      const headerName = response.headers.get("Content-Disposition") || "";
      const matchedName = headerName.match(/filename="([^"]+)"/i)?.[1];
      const fileName = matchedName || fallbackName || `${normalizedKind}.xlsx`;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      if (normalizedKind === "outstanding") {
        setOutstandingError(err.message || "Unable to download uploaded file.");
      } else if (normalizedKind === "receipt") {
        setReceiptError(err.message || "Unable to download uploaded file.");
      } else if (normalizedKind === "eod-stock") {
        setStockError(err.message || "Unable to download uploaded file.");
      } else {
        setError(err.message || "Unable to download uploaded file.");
      }
    } finally {
      setDownloadingKind("");
    }
  }

  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Upload unavailable"
        message="The upload page requires Supabase credentials to authenticate and process sales files."
      />
    );
  }

  async function uploadFile({ confirmPartialDates = false } = {}) {
    if (!file) {
      setError("Please select an Excel file first.");
      return;
    }

    setUploading(true);
    setError("");
    setResult(null);
    if (confirmPartialDates) setPartialDates(null);

    try {
      const supabase = getSupabaseClient();

      if (!supabase) {
        throw new Error("Supabase is not configured.");
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        throw new Error(
          "Your login session has expired. Please login again."
        );
      }

      const formData = new FormData();
      formData.append("file", file);
      if (confirmPartialDates) {
        formData.append("confirmPartialDates", "1");
      }

      const response = await fetch("/api/import-sales", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
        signal: AbortSignal.timeout(SALES_UPLOAD_FETCH_MS),
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 409 && data?.requiresConfirmation) {
        setPartialDates({
          message: data.error || "",
          dates: Array.isArray(data.partialDates) ? data.partialDates : [],
        });
        return;
      }

      if (!response.ok || !data.success) {
        throw new Error(
          data.error || "Sales data upload failed."
        );
      }

      setPartialDates(null);
      setResult(data);
      await invalidateOutstandingCache();
      await invalidateCustomerHistoryCache();
      await invalidateCollectionQueuesForUser();
      await loadLastUploadInfo();
    } catch (err) {
      const fallback =
        String(err?.name || "") === "TimeoutError" || String(err?.message || "").toLowerCase().includes("timed out")
          ? `${REQUEST_TIMEOUT_MESSAGE} Large year-to-date sales files can take a few minutes — wait, then try again.`
          : "Sales data upload failed.";
      setError(friendlyErrorMessage(err, fallback));
    } finally {
      setUploading(false);
    }
  }

  async function uploadOutstandingFile() {
    if (!outstandingFile) {
      setOutstandingError("Please select an outstanding Excel file first.");
      return;
    }

    setOutstandingUploading(true);
    setOutstandingError("");
    setOutstandingResult(null);

    try {
      const supabase = getSupabaseClient();

      if (!supabase) {
        throw new Error("Supabase is not configured.");
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your login session has expired. Please login again.");
      }

      const formData = new FormData();
      formData.append("file", outstandingFile);

      const response = await fetch("/api/outstanding", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Outstanding upload failed.");
      }

      setOutstandingResult(data);
      await invalidateOutstandingCache();
      await invalidateCustomerHistoryCache();
      await invalidateCollectionQueuesForUser();
      await loadLastUploadInfo();
    } catch (err) {
      setOutstandingError(err.message || "Outstanding upload failed.");
    } finally {
      setOutstandingUploading(false);
    }
  }

  async function downloadReceiptUploadTemplate(kind) {
    setReceiptError("");
    setTemplateDownloading(kind);
    try {
      const XLSX = await import("xlsx");
      const {
        paymentRegisterTemplateMatrix,
        receiptRegisterTemplateMatrix,
      } = await import("../../lib/receiptRegister.js");
      const workbook = XLSX.utils.book_new();
      if (kind === "payment") {
        const sheet = XLSX.utils.aoa_to_sheet(paymentRegisterTemplateMatrix());
        XLSX.utils.book_append_sheet(workbook, sheet, "Payment");
        XLSX.writeFile(workbook, "payment-register-upload-template.xlsx");
        return;
      }
      const sheet = XLSX.utils.aoa_to_sheet(receiptRegisterTemplateMatrix());
      XLSX.utils.book_append_sheet(workbook, sheet, "Receipt");
      XLSX.writeFile(workbook, "receipt-register-upload-template.xlsx");
    } catch (err) {
      setReceiptError(err.message || "Unable to download template.");
    } finally {
      setTemplateDownloading("");
    }
  }

  async function uploadReceiptFile() {
    if (!receiptFile) {
      setReceiptError("Please select a receipt Excel file first.");
      return;
    }

    setReceiptUploading(true);
    setReceiptError("");
    setReceiptResult(null);

    try {
      const supabase = getSupabaseClient();

      if (!supabase) {
        throw new Error("Supabase is not configured.");
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your login session has expired. Please login again.");
      }

      const formData = new FormData();
      formData.append("file", receiptFile);
      if (includePaymentVouchers) {
        formData.append("includePaymentVouchers", "1");
      }

      const response = await fetch("/api/receipts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Receipt register upload failed.");
      }

      setReceiptResult(data);
      await invalidateOutstandingCache();
      await invalidateCustomerHistoryCache();
      await invalidateCollectionQueuesForUser();
      await loadLastUploadInfo();
    } catch (err) {
      setReceiptError(err.message || "Receipt register upload failed.");
    } finally {
      setReceiptUploading(false);
    }
  }

  async function uploadItemUnitFile() {
    if (!itemUnitFile) {
      setItemUnitError("Please select an ITEM MASTER Excel file first.");
      return;
    }

    setItemUnitUploading(true);
    setItemUnitError("");
    setItemUnitResult(null);

    try {
      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error("Supabase is not configured.");
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your login session has expired. Please login again.");
      }

      const formData = new FormData();
      formData.append("file", itemUnitFile);

      const response = await fetch("/api/tally-item-units", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        const detail = String(data.error || data.message || "").trim();
        throw new Error(
          detail
          || (response.status === 404
            ? "Item master unit API is not deployed yet. Wait for the latest release, then retry."
            : response.status === 403
              ? "Only admin, manager, or invoice maker can import item master units."
              : `Item master unit upload failed (HTTP ${response.status}).`),
        );
      }

      setItemUnitResult(data);
      await loadLastUploadInfo();
    } catch (err) {
      setItemUnitError(err.message || "Item master unit upload failed.");
    } finally {
      setItemUnitUploading(false);
    }
  }

  async function downloadStockTemplate() {
    setStockError("");
    setTemplateDownloading("eod-stock");
    try {
      const XLSX = await import("xlsx");
      const { eodStockTemplateMatrix } = await import("../../lib/eodStock.js");
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(eodStockTemplateMatrix());
      XLSX.utils.book_append_sheet(workbook, sheet, "Stock");
      XLSX.writeFile(workbook, "end-of-day-stock-citywise-template.xlsx");
    } catch (err) {
      setStockError(err.message || "Unable to download template.");
    } finally {
      setTemplateDownloading("");
    }
  }

  async function uploadStockFile() {
    if (!stockFile) {
      setStockError("Please select an end-of-day stock Excel file first.");
      return;
    }

    setStockUploading(true);
    setStockError("");
    setStockResult(null);

    try {
      const supabase = getSupabaseClient();
      if (!supabase) throw new Error("Supabase is not configured.");

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your login session has expired. Please login again.");
      }

      const formData = new FormData();
      formData.append("file", stockFile);
      if (stockDate) formData.append("stockDate", stockDate);

      const response = await fetch("/api/eod-stock", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || "End-of-day stock upload failed.");
      }

      setStockResult(data);
      await loadLastUploadInfo();
    } catch (err) {
      setStockError(err.message || "End-of-day stock upload failed.");
    } finally {
      setStockUploading(false);
    }
  }

  return (
    <MorningAttendanceGate>
    <main className="uploadPage" dir={dir}>
      <div className="uploadContainer">

        <div className="uploadHeader">
          <div>
            <p className="uploadEyebrow">MADIBA SFA</p>
            <h1>{t("title")}</h1>
            <p>{t("subtitle")}</p>
          </div>

          <div className="moduleHeaderMeta"><AppLanguageSwitch language={language} setLanguage={setLanguage} /><a href="/" className="backButton">{t("dashboard")}</a></div>
        </div>

        <div className="uploadWarning">
          <strong>Incremental Date Upload</strong>
          <p>
            Upload a sales Excel export for the dates you want to refresh.
            Only those transaction dates are replaced. The rest of the live
            sales history stays intact, so you do not need to upload the full
            history every time.
          </p>
        </div>

        <div className="uploadMeta">
          {loadingLastUploads ? (
            <p>{t("loadingLastUploads")}</p>
          ) : lastSalesUpload ? (
            <div className="uploadMetaRow">
              <p>
                <strong>{t("lastSalesUpload")}:</strong>{" "}
                {formatUploadTimestamp(lastSalesUpload.uploadedAt)}
                {lastSalesUpload.fileName ? ` | ${lastSalesUpload.fileName}` : ""}
                {lastSalesUpload.rowsCount ? ` | ${Number(lastSalesUpload.rowsCount).toLocaleString()} rows` : ""}
              </p>
              {lastSalesUpload.canDownload ? (
                <button
                  type="button"
                  className="uploadDownloadButton"
                  onClick={() => downloadUploadedFile("sales", lastSalesUpload.fileName)}
                  disabled={Boolean(downloadingKind)}
                >
                  {downloadingKind === "sales" ? t("downloadingFile") : t("downloadFile")}
                </button>
              ) : null}
            </div>
          ) : (
            <p>{t("noSalesUploadYet")}</p>
          )}
        </div>

        <div className="uploadCard">

          <label className="fileDrop">

            <div className="fileIcon">📊</div>

            <strong>
              {file
                ? file.name
                : "Choose Excel Sales File"}
            </strong>

            <span>
              {file
                ? `${(file.size / 1024 / 1024).toFixed(
                    2
                  )} MB`
                : ".xlsx or .xls"}
            </span>

            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setResult(null);
                setError("");
                setPartialDates(null);
              }}
            />

          </label>

          <button
            className="replaceButton"
            onClick={() => uploadFile()}
            disabled={!file || uploading}
          >
            {uploading
              ? "Processing Sales Data..."
              : "Validate & Update Sales Data"}
          </button>

          {partialDates && (
            <div className="partialDatesBox">
              <strong>This file looks like a partial export</strong>
              <p>
                Overlapping vouchers on these dates will be updated. Other
                vouchers already stored for the same dates are kept. Prefer a
                full day export (all salesmen / voucher types for each date),
                not a Power BI visual with Day/Month filters or a Total-only
                slice:
              </p>

              <table className="partialDatesTable">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Stored lines</th>
                    <th>In file</th>
                    <th>Salesmen missing from file</th>
                  </tr>
                </thead>
                <tbody>
                  {partialDates.dates.map((day) => (
                    <tr key={day.date}>
                      <td>{day.date}</td>
                      <td>{day.stored_lines}</td>
                      <td>{day.incoming_lines}</td>
                      <td>
                        {day.missing_salesmen?.length
                          ? day.missing_salesmen.join(", ")
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <p>
                Upload a full export for these dates instead, or continue if this
                file is the update you intended.
              </p>

              <div className="partialDatesActions">
                <button
                  className="replaceButton"
                  onClick={() => setPartialDates(null)}
                  disabled={uploading}
                >
                  Cancel
                </button>
                <button
                  className="partialDatesForce"
                  onClick={() => uploadFile({ confirmPartialDates: true })}
                  disabled={uploading}
                >
                  Upload anyway
                </button>
              </div>
            </div>
          )}

          {uploading && (
            <div className="processingBox">
              <div className="spinner"></div>

              <div>
                <strong>
                  Please keep this page open
                </strong>
                <p>
                  Reading Excel, validating transactions, updating only the
                  dates found in the file, and refreshing customer assignments.
                </p>
              </div>
            </div>
          )}

          {result && (
            <div className="uploadSuccess">
              <div className="resultGrid">

                <div>
                  <span>Rows In File</span>
                  <strong>
                    {Number(
                      result.rows
                    ).toLocaleString()}
                  </strong>
                </div>

                <div>
                  <span>Dates Updated</span>
                  <strong>
                    {Number(
                      result.datesUpdated || (Array.isArray(result.uploadDates) ? result.uploadDates.length : 0)
                    ).toLocaleString()}
                  </strong>
                </div>

                <div>
                  <span>Customers In File</span>
                  <strong>
                    {Number(
                      result.customers
                    ).toLocaleString()}
                  </strong>
                </div>

                <div>
                  <span>Live Rows</span>
                  <strong>
                    {Number(
                      result.liveRows ?? result.rows
                    ).toLocaleString()}
                  </strong>
                </div>

                <div>
                  <span>Live Customers</span>
                  <strong>
                    {Number(
                      result.liveCustomers ?? result.customers
                    ).toLocaleString()}
                  </strong>
                </div>

                <div>
                  <span>Live Date Range</span>
                  <strong>
                    {(result.liveMinDate || result.minDate || "-")}
                    {" -> "}
                    {(result.liveMaxDate || result.maxDate || "-")}
                  </strong>
                </div>

              </div>

              <div className="snapshotActivated">
                {result.mergedIntoExisting
                  ? `✓ Updated ${Number(result.datesUpdated || 0).toLocaleString()} date(s) in the live dataset`
                  : "✓ New sales dataset is now LIVE"}
              </div>

              {Number(result.profitRows || 0) > 0 ? (
                <p>
                  Profit read from {result.profitColumn || "GP"} on{" "}
                  {Number(result.profitRows).toLocaleString()} rows.
                </p>
              ) : (
                <p className="uploadWarning">
                  No profit/GP amount was found. Add a GP, Gross Profit, Profit,
                  or Margin amount column (not %) and upload again. Headers in
                  this file: {(result.excelHeaders || []).join(", ") || "none"}
                </p>
              )}

            </div>
          )}

        </div>

        <div className="uploadCard" style={{ marginTop: "18px" }}>
          <div className="uploadWarning">
            <strong>Outstanding Customerwise Upload</strong>
            <p>
              Upload the evening outstanding file. Previous outstanding data is cleared and replaced with this file.
            </p>
          </div>

          <div className="uploadMeta">
            {loadingLastUploads ? (
              <p>{t("loadingLastUploads")}</p>
            ) : lastOutstandingUpload ? (
              <div className="uploadMetaRow">
                <p>
                  <strong>{t("lastOutstandingUpload")}:</strong>{" "}
                  {formatUploadTimestamp(lastOutstandingUpload.uploadedAt)}
                  {lastOutstandingUpload.fileName ? ` | ${lastOutstandingUpload.fileName}` : ""}
                  {lastOutstandingUpload.rowsCount ? ` | ${Number(lastOutstandingUpload.rowsCount).toLocaleString()} customers` : ""}
                </p>
                {lastOutstandingUpload.canDownload ? (
                  <button
                    type="button"
                    className="uploadDownloadButton"
                    onClick={() => downloadUploadedFile("outstanding", lastOutstandingUpload.fileName)}
                    disabled={Boolean(downloadingKind)}
                  >
                    {downloadingKind === "outstanding" ? t("downloadingFile") : t("downloadFile")}
                  </button>
                ) : null}
              </div>
            ) : (
              <p>{t("noOutstandingUploadYet")}</p>
            )}
          </div>

          <label className="fileDrop">
            <div className="fileIcon">📁</div>
            <strong>{outstandingFile ? outstandingFile.name : "Choose Outstanding Excel File"}</strong>
            <span>{outstandingFile ? `${(outstandingFile.size / 1024 / 1024).toFixed(2)} MB` : ".xlsx or .xls"}</span>

            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => {
                setOutstandingFile(e.target.files?.[0] || null);
                setOutstandingResult(null);
                setOutstandingError("");
              }}
            />
          </label>

          <button
            className="replaceButton"
            onClick={uploadOutstandingFile}
            disabled={!outstandingFile || outstandingUploading}
          >
            {outstandingUploading ? "Uploading Outstanding..." : "Upload & Replace Outstanding Data"}
          </button>

          {outstandingResult && (
            <div className="uploadSuccess">
              <div className="resultGrid">
                <div>
                  <span>Customers Loaded</span>
                  <strong>{Number(outstandingResult.rowsCount || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Uploaded At</span>
                  <strong>{formatUploadTimestamp(outstandingResult.uploadedAt)}</strong>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="uploadCard" style={{ marginTop: "18px" }}>
          <div className="uploadWarning">
            <strong>Receipt Register Upload</strong>
            <p>
              Upload the receipt Excel export (columns: TRANSACTIONDATE, VOUCHERTYPENAME,
              VOUCHERNUMBER, LEDGERNAME, Dr, Cr). A credit is a receipt. A debit is a
              payment and reduces that receipt (Round Off on Dr is stored negative).
              Receipt and JV-Collection rows are imported.
              New vouchers are added and matching vouchers are updated; other existing receipts
              stay in place (partial files no longer wipe the rest of a day). Ledger names are
              mapped to customers by code/name. For parties that are both customer and supplier,
              turn on Payment vouchers below and upload the Payment Register (same columns with Dr)
              so FIFO settlement can match the Tally party ledger. Use the template buttons if you
              need a blank Excel layout with sample rows.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "10px" }}>
              <button
                type="button"
                className="uploadDownloadButton"
                onClick={() => downloadReceiptUploadTemplate("receipt")}
                disabled={Boolean(templateDownloading)}
              >
                {templateDownloading === "receipt" ? t("downloadingFile") : t("downloadReceiptTemplate")}
              </button>
              <button
                type="button"
                className="uploadDownloadButton"
                onClick={() => downloadReceiptUploadTemplate("payment")}
                disabled={Boolean(templateDownloading)}
              >
                {templateDownloading === "payment" ? t("downloadingFile") : t("downloadPaymentTemplate")}
              </button>
            </div>
          </div>

          <div className="uploadMeta">
            {loadingLastUploads ? (
              <p>{t("loadingLastUploads")}</p>
            ) : lastReceiptUpload ? (
              <div className="uploadMetaRow">
                <p>
                  <strong>{t("lastReceiptUpload")}:</strong>{" "}
                  {formatUploadTimestamp(lastReceiptUpload.uploadedAt)}
                  {lastReceiptUpload.fileName ? ` | ${lastReceiptUpload.fileName}` : ""}
                  {lastReceiptUpload.rowsCount ? ` | ${Number(lastReceiptUpload.rowsCount).toLocaleString()} receipts` : ""}
                  {lastReceiptUpload.matchedCount ? ` | ${Number(lastReceiptUpload.matchedCount).toLocaleString()} mapped` : ""}
                </p>
                {lastReceiptUpload.canDownload ? (
                  <button
                    type="button"
                    className="uploadDownloadButton"
                    onClick={() => downloadUploadedFile("receipt", lastReceiptUpload.fileName)}
                    disabled={Boolean(downloadingKind)}
                  >
                    {downloadingKind === "receipt" ? t("downloadingFile") : t("downloadFile")}
                  </button>
                ) : null}
              </div>
            ) : (
              <p>{t("noReceiptUploadYet")}</p>
            )}
          </div>

          <label className="fileDrop">
            <div className="fileIcon">🧾</div>
            <strong>{receiptFile ? receiptFile.name : "Choose Receipt Excel File"}</strong>
            <span>{receiptFile ? `${(receiptFile.size / 1024 / 1024).toFixed(2)} MB` : ".xlsx or .xls"}</span>

            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => {
                setReceiptFile(e.target.files?.[0] || null);
                setReceiptResult(null);
                setReceiptError("");
              }}
            />
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              marginTop: "14px",
              cursor: "pointer",
              lineHeight: 1.4,
            }}
          >
            <input
              type="checkbox"
              checked={includePaymentVouchers}
              onChange={(e) => setIncludePaymentVouchers(e.target.checked)}
              style={{ marginTop: "3px" }}
            />
            <span>
              <strong>Also import Payment vouchers</strong>
              <br />
              <span style={{ opacity: 0.85, fontSize: "0.92em" }}>
                For parties that are both customer and supplier. Accepts Payment Register
                exports with a Dr amount column. Payment vouchers are stored as negative
                amounts on the receipt side so FIFO / collected totals match the Tally
                party ledger.
              </span>
            </span>
          </label>

          <button
            className="replaceButton"
            onClick={uploadReceiptFile}
            disabled={!receiptFile || receiptUploading}
          >
            {receiptUploading ? "Uploading Receipt Register..." : "Validate & Update Receipt Register"}
          </button>

          {receiptUploading && (
            <div className="processingBox">
              <div className="spinner"></div>
              <div>
                <strong>Please keep this page open</strong>
                <p>
                  Reading receipt rows (Receipt + JV-Collection
                  {includePaymentVouchers ? " + Payment" : ""}), mapping ledger names to customers,
                  and upserting new or changed vouchers into the live register.
                </p>
              </div>
            </div>
          )}

          {receiptResult && (
            <div className="uploadSuccess">
              <div className="resultGrid">
                <div>
                  <span>Rows In File</span>
                  <strong>{Number(receiptResult.rows || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>New Rows</span>
                  <strong>{Number(receiptResult.rowsAdded || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Updated Rows</span>
                  <strong>{Number(receiptResult.rowsUpdated || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Already On File</span>
                  <strong>{Number(receiptResult.rowsUnchanged || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Mapped To Customers</span>
                  <strong>{Number(receiptResult.matchedCount || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Unmapped Rows</span>
                  <strong>{Number(receiptResult.unmatchedCount || 0).toLocaleString()}</strong>
                </div>
                {Number(receiptResult.skippedPaymentCount || 0) > 0 ? (
                  <div>
                    <span>Payment Rows Skipped</span>
                    <strong>{Number(receiptResult.skippedPaymentCount || 0).toLocaleString()}</strong>
                  </div>
                ) : null}
                <div>
                  <span>Live Receipts</span>
                  <strong>{Number(receiptResult.liveRows || receiptResult.rowsCount || 0).toLocaleString()}</strong>
                </div>
              </div>
              <div className="snapshotActivated">
                {receiptResult.message
                  ? `✓ ${String(receiptResult.message)}`
                  : receiptResult.mergedIntoExisting
                    ? `✓ Upserted ${Number(receiptResult.rowsAdded || 0).toLocaleString()} new / ${Number(receiptResult.rowsUpdated || 0).toLocaleString()} updated; existing receipts kept`
                    : "✓ Receipt register is now LIVE"}
              </div>
            </div>
          )}
        </div>

        <div className="uploadCard" style={{ marginTop: "18px" }}>
          <div className="uploadMeta">
            {loadingLastUploads ? (
              <p>{t("loadingLastUploads")}</p>
            ) : lastItemUnitUpload ? (
              <p>
                <strong>Last item master units:</strong>{" "}
                {formatUploadTimestamp(lastItemUnitUpload.uploadedAt)}
                {lastItemUnitUpload.unitsCount
                  ? ` | ${Number(lastItemUnitUpload.unitsCount).toLocaleString()} items with units`
                  : ""}
              </p>
            ) : (
              <p>No item master units imported yet.</p>
            )}
          </div>

          <label className="fileDrop">
            <div className="fileIcon">📦</div>
            <strong>{itemUnitFile ? itemUnitFile.name : "Choose ITEM MASTER Excel"}</strong>
            <span>
              {itemUnitFile
                ? `${(itemUnitFile.size / 1024 / 1024).toFixed(2)} MB`
                : "Columns: TALLY ITEM NAME, MASTER UNIT (.xlsx/.xls)"}
            </span>
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => {
                setItemUnitFile(e.target.files?.[0] || null);
                setItemUnitResult(null);
                setItemUnitError("");
              }}
            />
          </label>

          <button
            className="replaceButton"
            onClick={uploadItemUnitFile}
            disabled={!itemUnitFile || itemUnitUploading}
          >
            {itemUnitUploading ? "Importing Item Units..." : "Import Item Master Units"}
          </button>

          {itemUnitUploading && (
            <div className="processingBox">
              <div className="spinner"></div>
              <div>
                <strong>Please keep this page open</strong>
                <p>
                  Reading Tally item names and master units, then updating the catalog
                  used by pending-order Tally Excel export.
                </p>
              </div>
            </div>
          )}

          {itemUnitResult && (
            <div className="uploadSuccess">
              <div className="resultGrid">
                <div>
                  <span>Parsed Rows</span>
                  <strong>{Number(itemUnitResult.parsed || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Updated</span>
                  <strong>{Number(itemUnitResult.updated || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Created</span>
                  <strong>{Number(itemUnitResult.created || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Unmatched Codes</span>
                  <strong>{Number(itemUnitResult.skipped || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Units In Master</span>
                  <strong>{Number(itemUnitResult.unitsCount || 0).toLocaleString()}</strong>
                </div>
              </div>
              <div className="snapshotActivated">
                ✓ Item master units are ready for Tally Excel export
              </div>
            </div>
          )}
        </div>

        <div className="uploadCard" style={{ marginTop: "18px" }}>
          <div className="uploadWarning">
            <strong>{t("stockTitle")}</strong>
            <p>{t("stockBody")}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "10px" }}>
              <button
                type="button"
                className="uploadDownloadButton"
                onClick={downloadStockTemplate}
                disabled={Boolean(templateDownloading)}
              >
                {templateDownloading === "eod-stock" ? t("downloadingFile") : t("downloadStockTemplate")}
              </button>
              <a className="uploadDownloadButton" href="/management/eod-stock" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}>{t("viewStock")}</a>
            </div>
          </div>

          <div className="uploadMeta">
            {loadingLastUploads ? (
              <p>{t("loadingLastUploads")}</p>
            ) : lastStockUpload ? (
              <>
                <div className="uploadMetaRow">
                  <p>
                    <strong>{t("lastStockUpload")}:</strong>{" "}
                    {formatUploadTimestamp(lastStockUpload.uploadedAt)}
                    {lastStockUpload.stockDate ? ` | ${lastStockUpload.stockDate}` : ""}
                    {lastStockUpload.fileName ? ` | ${lastStockUpload.fileName}` : ""}
                    {lastStockUpload.itemCount ? ` | ${Number(lastStockUpload.itemCount).toLocaleString()} ${t("stockItemsShort")}` : ""}
                  </p>
                  {lastStockUpload.canDownload && lastStockUpload.fileName ? (
                    <button
                      type="button"
                      className="uploadDownloadButton"
                      onClick={() => downloadUploadedFile("eod-stock", lastStockUpload.fileName)}
                      disabled={Boolean(downloadingKind)}
                    >
                      {downloadingKind === "eod-stock" ? t("downloadingFile") : t("downloadFile")}
                    </button>
                  ) : null}
                </div>
                <p style={{ margin: "10px 0 6px", fontWeight: 600 }}>{t("lastStockByCity")}</p>
                {["riyadh", "dammam", "jeddah"].map((city) => {
                  const upload = lastStockUpload.cityUploads?.[city] || null;
                  const label = lastStockUpload.cityLabels?.[city]
                    || (city === "riyadh" ? t("cityRiyadh") : city === "dammam" ? t("cityDammam") : t("cityJeddah"));
                  const itemCount = Number(upload?.itemCount || lastStockUpload.cityItemCounts?.[city] || 0);
                  const downloadKey = `eod-stock:${city}`;
                  return (
                    <div className="uploadMetaRow" key={city}>
                      <p>
                        <strong>{label}:</strong>{" "}
                        {upload
                          ? `${formatUploadTimestamp(upload.uploadedAt)}${upload.stockDate ? ` | ${upload.stockDate}` : ""}${upload.fileName ? ` | ${upload.fileName}` : ""}${itemCount ? ` | ${itemCount.toLocaleString()} ${t("stockItemsShort")}` : ""}`
                          : "—"}
                      </p>
                      {upload?.canDownload || upload?.filePath ? (
                        <button
                          type="button"
                          className="uploadDownloadButton"
                          onClick={() => downloadUploadedFile("eod-stock", upload.fileName, city)}
                          disabled={Boolean(downloadingKind)}
                        >
                          {downloadingKind === downloadKey ? t("downloadingFile") : t("downloadFile")}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </>
            ) : (
              <p>{t("noStockUploadYet")}</p>
            )}
          </div>

          <label className="fileDrop">
            <div className="fileIcon">🏙️</div>
            <strong>{stockFile ? stockFile.name : t("chooseStockFile")}</strong>
            <span>{stockFile ? `${(stockFile.size / 1024 / 1024).toFixed(2)} MB` : ".xlsx or .xls"}</span>
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => {
                setStockFile(e.target.files?.[0] || null);
                setStockResult(null);
                setStockError("");
              }}
            />
          </label>

          <label style={{ display: "block", marginTop: "14px" }}>
            <span>{t("stockDateLabel")}</span>
            <input
              type="date"
              value={stockDate}
              onChange={(e) => setStockDate(e.target.value)}
              style={{ display: "block", marginTop: "6px" }}
            />
          </label>

          <button
            className="replaceButton"
            onClick={uploadStockFile}
            disabled={!stockFile || stockUploading}
          >
            {stockUploading ? t("uploadingStock") : t("uploadStock")}
          </button>

          {stockUploading && (
            <div className="processingBox">
              <div className="spinner"></div>
              <div>
                <strong>Please keep this page open</strong>
                <p>{t("stockProcessing")}</p>
              </div>
            </div>
          )}

          {stockResult && (
            <div className="uploadSuccess">
              <div className="resultGrid">
                <div>
                  <span>Stock Date</span>
                  <strong>{stockResult.stockDate || "-"}</strong>
                </div>
                <div>
                  <span>Items</span>
                  <strong>{Number(stockResult.itemCount || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Riyadh</span>
                  <strong>{Number(stockResult.cities?.riyadh?.qty || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Dammam</span>
                  <strong>{Number(stockResult.cities?.dammam?.qty || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span>Jeddah</span>
                  <strong>{Number(stockResult.cities?.jeddah?.qty || 0).toLocaleString()}</strong>
                </div>
              </div>
              <div className="snapshotActivated">
                {stockResult.message || "End-of-day stock is saved."}
              </div>
            </div>
          )}
        </div>

      </div>
    </main>
    </MorningAttendanceGate>
  );
}
