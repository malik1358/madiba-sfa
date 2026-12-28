import { OUTSTANDING_DATASET_KEY } from "./outstanding.js";
import { parseOutstandingWorkbookBytes } from "./outstandingDatasetGuard.js";
import { RECEIPT_DATASET_KEY, buildReceiptRow, normalizeReceiptDataset } from "./receiptRegister.js";
import { parseStoredOutstandingUploadedAt } from "./receivableDays.js";
import {
  buildSkuPaidCleanReport,
  parseOutstandingReportDate,
  pickOutstandingFileForDate,
} from "./skuPaidCleanAging.js";
import { UPLOAD_FILES_BUCKET, downloadStoredUpload } from "./uploadFilesStorage.js";
import { getKsaDateString } from "./workdayActivity.js";

const SALES_SELECT = [
  "id",
  "transaction_date",
  "voucher_type",
  "customer_code",
  "customer_name",
  "salesman_code",
  "salesman_name",
  "item_code",
  "item_name",
  "category",
  "quantity",
  "sales_amount",
].join(",");

const PAGE_SIZE = 1000;
const PAGE_CONCURRENCY = 6;

function parseJson(value) {
  try {
    return JSON.parse(String(value || "null"));
  } catch {
    return null;
  }
}

async function fetchSalesPage(admin, from, selectOptions) {
  const { data, error, count } = await admin
    .from("active_sales")
    .select(SALES_SELECT, selectOptions)
    .order("transaction_date", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  return { page: Array.isArray(data) ? data : [], count };
}

async function pageActiveSales(admin) {
  const first = await fetchSalesPage(admin, 0, { count: "exact" });
  const all = [...first.page];
  if (first.page.length < PAGE_SIZE) return all;

  let from = PAGE_SIZE;
  const total = Number(first.count);
  if (Number.isFinite(total) && total > PAGE_SIZE) {
    const offsets = [];
    for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) offsets.push(offset);
    for (let index = 0; index < offsets.length; index += PAGE_CONCURRENCY) {
      const batch = offsets.slice(index, index + PAGE_CONCURRENCY);
      const pages = await Promise.all(batch.map((offset) => fetchSalesPage(admin, offset)));
      pages.forEach(({ page }) => all.push(...page));
    }
    if (all.length >= total) return all;
    from = all.length;
  }

  while (true) {
    const { page } = await fetchSalesPage(admin, from);
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return all;
}

async function pageCustomers(admin) {
  const rows = [];
  for (let from = 0; from < 20000; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("customers")
      .select("customer_code,customer_name,customer_name_ar,customer_type,current_salesman_code,previous_salesman_code")
      .order("customer_code", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function loadReceiptRows(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  const dataset = normalizeReceiptDataset(parseJson(data?.setting_value));
  return (dataset.rows || []).map((raw) => buildReceiptRow(raw));
}

async function readLiveOutstanding(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", OUTSTANDING_DATASET_KEY)
    .maybeSingle();
  if (error) throw error;
  const parsed = parseJson(data?.setting_value) || {};
  const fileName = String(parsed.fileName || "").trim();
  return {
    fileName,
    filePath: String(parsed.filePath || "").trim(),
    uploadedAt: String(parsed.uploadedAt || "").trim(),
    fileDate: parseOutstandingReportDate(fileName) || String(parsed.uploadedAt || "").slice(0, 10),
    invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
  };
}

async function listOutstandingStoredFiles(admin) {
  const files = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const { data, error } = await admin.storage.from(UPLOAD_FILES_BUCKET).list("outstanding", {
      limit: pageSize,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw error;
    const batch = Array.isArray(data) ? data : [];
    for (const item of batch) {
      const name = String(item?.name || "").trim();
      if (!name || name.endsWith("/")) continue;
      const size = Number(item?.metadata?.size || item?.size || 0);
      if (size > 0 && size < 50000) continue;
      files.push({
        fileName: name,
        filePath: `outstanding/${name}`,
        uploadedAt: parseStoredOutstandingUploadedAt(name) || String(item?.created_at || ""),
        reportDate: parseOutstandingReportDate(name),
      });
    }
    if (batch.length < pageSize) break;
  }
  return files;
}

async function loadWorkbookInvoices(admin, filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  const file = await downloadStoredUpload(admin, filePath);
  const bytes = Buffer.from(await file.arrayBuffer());
  const parsed = parseOutstandingWorkbookBytes(bytes, filePath);
  const invoices = Array.isArray(parsed.invoices) ? parsed.invoices : [];
  cache.set(filePath, invoices);
  return invoices;
}

export async function loadSkuPaidCleanReport(admin, { asOfDate = "", now = new Date() } = {}) {
  const reportDate = /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate || "").trim())
    ? String(asOfDate).trim()
    : getKsaDateString(now);

  const [salesRows, receiptRows, customers, liveOutstanding, storedFiles] = await Promise.all([
    pageActiveSales(admin),
    loadReceiptRows(admin),
    pageCustomers(admin),
    readLiveOutstanding(admin),
    listOutstandingStoredFiles(admin),
  ]);

  const files = [...storedFiles];
  if (liveOutstanding.fileName || liveOutstanding.filePath) {
    files.push({
      fileName: liveOutstanding.fileName,
      filePath: liveOutstanding.filePath,
      uploadedAt: liveOutstanding.uploadedAt,
      reportDate: liveOutstanding.fileDate,
      live: true,
      invoices: liveOutstanding.invoices,
    });
  }

  const monthDates = [];
  {
    const [yearText, monthText] = reportDate.split("-");
    let year = Number(yearText);
    let month = Number(monthText);
    for (let index = 0; index < 6; index += 1) {
      monthDates.push(index === 0
        ? reportDate
        : new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
      month -= 1;
      if (month === 0) {
        month = 12;
        year -= 1;
      }
    }
  }

  const cache = new Map();
  const outstandingByDate = {};
  for (const asOf of monthDates) {
    const picked = pickOutstandingFileForDate(files, asOf);
    if (!picked) {
      throw new Error(`No outstanding workbook is available for ${asOf}.`);
    }
    let invoices = Array.isArray(picked.invoices) && picked.invoices.length
      ? picked.invoices
      : null;
    if (!invoices) {
      if (!picked.filePath) throw new Error(`Outstanding file path is missing for ${asOf}.`);
      invoices = await loadWorkbookInvoices(admin, picked.filePath, cache);
    }
    outstandingByDate[asOf] = {
      invoices,
      fileDate: picked.reportDate || "",
      fileName: picked.fileName || picked.filePath || "",
    };
  }

  return buildSkuPaidCleanReport({
    asOfDate: reportDate,
    salesRows,
    receiptRows,
    customers,
    outstandingByDate,
  });
}
