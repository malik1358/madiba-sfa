import { NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import {
  RECEIPT_DATASET_KEY,
  RECEIPT_DATASET_STAMP_KEY,
  buildCustomerLookup,
  emptyReceiptDataset,
  findReceiptHeaderRow,
  findReceiptsForCustomer,
  mergeReceiptDatasets,
  normalizeReceiptDataset,
  parseReceiptRegisterRows,
  prioritizeReceiptSheets,
  removeReceiptRowsFromDataset,
} from "../../lib/receiptRegister.js";
import { customerVisibilityScope, ensureCustomerVisibleToScope } from "../../lib/customerAccess.js";
import { canDeleteReceiptRegisterEntry } from "../../lib/moduleAccess.js";
import { hashOfflineDataContent, publishOfflineDataUpdate } from "../../lib/offlineDataBroadcast.js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";
import {
  SETTLEMENT_DELETION_LOG_KEY,
  appendSettlementDeletionLog,
  buildSettlementDeletionEntry,
} from "../../lib/settlementTransactionDelete.js";
import { storeUploadedExcel } from "../../lib/uploadFilesStorage.js";
import { runOutstandingReconcileCycle } from "../../lib/outstandingReconcileEmailServer.js";
import { runMatchedReceiptEmailCycle } from "../../lib/matchedReceiptEmailServer.js";
import { enqueueDeferredTeamEmail } from "../../lib/deferredTeamEmail.js";
import { isWithinTeamEmailWindow } from "../../lib/workdayActivity.js";
import { warmPerformanceKpiCachesAfterUpload } from "../../lib/performanceKpisServer.js";
import { scheduleKpiUploadSummaryEmail } from "../../lib/kpiUploadSummaryEmailServer.js";
import { rebuildPreparedManagementReports } from "../../lib/preparedManagementReportsServer.js";

export const runtime = "nodejs";
export const maxDuration = 300;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function parseJson(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

function roleCanUpload(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return ["admin", "report-user", "report_user", "manager", "invoice-maker", "invoice_maker"].includes(normalized);
}

async function resolveProfile(admin, token) {
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    throw new Error("Invalid login session");
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    throw new Error("Profile not found.");
  }

  return {
    id: profile.id,
    role: String(profile.role || "").toLowerCase(),
    salesmanCode: String(profile.salesman_code || "").trim(),
    salesmanName: String(profile.salesman_name || "").trim(),
  };
}

function normalizeCustomerCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

async function clearCustomerHistoryCache(admin, customerCode) {
  const code = normalizeCustomerCode(customerCode);
  if (!code) return 0;
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_key")
    .like("setting_key", `customer_history_cache:${code}%`);
  if (error) throw error;
  const keys = (data || []).map((row) => row.setting_key).filter(Boolean);
  if (!keys.length) return 0;
  const { error: deleteError } = await admin
    .from("system_settings")
    .delete()
    .in("setting_key", keys);
  if (deleteError) throw deleteError;
  return keys.length;
}

async function readDataset(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", RECEIPT_DATASET_KEY)
    .maybeSingle();

  if (error) throw error;
  return normalizeReceiptDataset(parseJson(data?.setting_value));
}

async function loadCustomerLookup(admin) {
  const { data, error } = await admin
    .from("customers")
    .select("customer_code,customer_name");

  if (error) throw error;
  return buildCustomerLookup(data || []);
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await resolveProfile(admin, authHeader.replace("Bearer ", ""));
    const dataset = await readDataset(admin);

    const url = new URL(request.url);
    const customerCode = String(url.searchParams.get("customerCode") || "").trim();
    const customerName = String(url.searchParams.get("customerName") || "").trim();

    const receipts = (customerCode || customerName)
      ? findReceiptsForCustomer(dataset, customerCode, customerName)
      : [];

    if ((customerCode || customerName) && receipts.length) {
      const salesScope = await resolveSalesScopeForUserId(admin, profile.id);
      const scope = customerVisibilityScope(salesScope);
      if (!scope.hasAllAccess) {
        const gateCode = String(receipts[0]?.customer_code || customerCode || "").trim();
        if (!gateCode) {
          return NextResponse.json({ success: false, error: "You do not have access to this customer." }, { status: 403 });
        }
        try {
          await ensureCustomerVisibleToScope(admin, gateCode, scope);
        } catch (accessError) {
          const message = String(accessError?.message || "You do not have access to this customer.");
          return NextResponse.json({ success: false, error: message }, { status: 403 });
        }
      }
    }

    return NextResponse.json({
      success: true,
      uploadedAt: dataset.uploadedAt,
      fileName: dataset.fileName,
      canDownload: Boolean(String(dataset.filePath || "").trim()),
      rowsCount: dataset.rowsCount || dataset.rows.length,
      matchedCount: dataset.matchedCount,
      unmatchedCount: dataset.unmatchedCount,
      datesUpdated: dataset.datesUpdated || [],
      receipts,
      receiptTotal: receipts.reduce((total, row) => total + Number(row.amount || 0), 0),
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error.message || "Unable to load receipt data.",
    }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await resolveProfile(admin, authHeader.replace("Bearer ", ""));
    if (!roleCanUpload(profile.role)) {
      return NextResponse.json({
        success: false,
        error: "Only admin/manager/invoice-maker can upload receipt register file.",
      }, { status: 403 });
    }

    const form = await request.formData();
    const file = form.get("file");
    const includePaymentVouchers = ["1", "true", "yes", "on"].includes(
      String(form.get("includePaymentVouchers") || "").trim().toLowerCase(),
    );

    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: "Excel file is required." }, { status: 400 });
    }

    const fileName = String(file.name || "").trim();
    if (!/\.(xlsx|xls)$/i.test(fileName)) {
      return NextResponse.json({ success: false, error: "Only .xlsx or .xls files are supported." }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(Buffer.from(arrayBuffer), { type: "buffer", cellDates: false });

    if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
      throw new Error("Excel file does not contain any sheet.");
    }

    const customerLookup = await loadCustomerLookup(admin);
    const existing = await readDataset(admin).catch(() => emptyReceiptDataset());

    let parsed = null;
    const sheetPreviews = [];
    const parseOptions = { includePaymentVouchers };

    for (const sheetName of prioritizeReceiptSheets(workbook.SheetNames, parseOptions)) {
      const sheetRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
        header: 1,
        defval: "",
        raw: true,
      });
      const previewRows = (sheetRows || [])
        .filter((row) => Array.isArray(row) && row.some((cell) => String(cell || "").trim()))
        .slice(0, 6)
        .map((row) => row.map((cell) => String(cell || "").trim()).filter(Boolean).slice(0, 10).join(" | "));
      sheetPreviews.push(`${sheetName}: ${previewRows.join(" / ")}`);

      const header = findReceiptHeaderRow(sheetRows);
      if (!header) continue;

      parsed = parseReceiptRegisterRows(sheetRows, header, customerLookup, parseOptions);
      if (parsed.rows.length > 0) break;
    }

    if (!parsed || !parsed.rows.length) {
      const preview = sheetPreviews.join("; ").slice(0, 1200);
      throw new Error(`Unable to read receipt register rows. Found: ${preview || "no readable cells"}`);
    }

    if (!parsed.dates.length) {
      throw new Error("No receipt dates found in the uploaded file.");
    }

    const mergeResult = mergeReceiptDatasets(existing.rows, parsed.rows, parsed.dates);
    const mergedRows = mergeResult.rows;
    const liveMatched = mergedRows.filter((row) => row.matched || row.customer_code).length;
    const liveUnmatched = mergedRows.length - liveMatched;
    const nowIso = new Date().toISOString();

    let storedFilePath = "";
    try {
      const storedFile = await storeUploadedExcel(admin, {
        kind: "receipt",
        fileName,
        bytes: Buffer.from(arrayBuffer),
        uploadedAt: nowIso,
      });
      storedFilePath = storedFile.filePath;
    } catch (storeError) {
      console.error("Could not store receipt upload file for download:", storeError);
    }

    const payload = {
      uploadedAt: nowIso,
      fileName,
      filePath: storedFilePath,
      rows: mergedRows,
      datesUpdated: parsed.dates,
      matchedCount: liveMatched,
      unmatchedCount: liveUnmatched,
      rowsCount: mergedRows.length,
      uploadedBy: profile.id,
      lastFileMatchedCount: parsed.matchedCount,
      lastFileUnmatchedCount: parsed.unmatchedCount,
      lastFileRowsCount: parsed.rows.length,
      lastFileAddedCount: mergeResult.added,
      lastFileUpdatedCount: mergeResult.updated,
    };

    const { error: upsertError } = await admin
      .from("system_settings")
      .upsert([
        {
          setting_key: RECEIPT_DATASET_KEY,
          setting_value: JSON.stringify(payload),
        },
        {
          setting_key: RECEIPT_DATASET_STAMP_KEY,
          setting_value: nowIso,
        },
      ], { onConflict: "setting_key" });

    if (upsertError) throw upsertError;

    after(async () => {
      try {
        if (!supabaseUrl || !serviceKey) return;
        await publishOfflineDataUpdate(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), {
          trigger: "receipt-upload",
          kinds: ["outstanding"],
          contentHash: hashOfflineDataContent({
            fileName,
            rowsCount: payload.rowsCount,
            datesUpdated: payload.datesUpdated,
          }),
        });
      } catch (broadcastError) {
        console.error("Offline data broadcast after receipt upload failed:", broadcastError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        await runOutstandingReconcileCycle(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "receipt-upload" });
      } catch (reconcileError) {
        console.error("Outstanding reconcile after receipt upload failed:", reconcileError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const kpiAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await warmPerformanceKpiCachesAfterUpload(kpiAdmin);
        const scheduled = await scheduleKpiUploadSummaryEmail(kpiAdmin, { trigger: "receipt-upload" });
        console.info("KPI upload summary email scheduled after receipt upload:", scheduled);
      } catch (cacheError) {
        console.error("Performance KPI cache rebuild after receipt upload failed:", cacheError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const mailAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        if (!isWithinTeamEmailWindow()) {
          await enqueueDeferredTeamEmail(mailAdmin, {
            kind: "matched_receipt_upload",
            uploadDates: parsed.dates,
          });
        } else {
          await runMatchedReceiptEmailCycle(mailAdmin, {
            uploadDates: parsed.dates,
            env: process.env,
          });
        }
      } catch (matchedReceiptEmailError) {
        console.error("Matched receipt email after receipt upload failed:", matchedReceiptEmailError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const { rebuildPreparedMisReport } = await import("../../lib/misReportServer.js");
        await rebuildPreparedMisReport(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }));
        console.info("Management MIS prepared after receipt upload.");
      } catch (misError) {
        console.error("Management MIS prepare after receipt upload failed:", misError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const prepared = await rebuildPreparedManagementReports(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "receipts", timeBudgetMs: 90000 });
        console.info("Prepared management reports rebuilt after receipt upload:", prepared);
      } catch (preparedError) {
        console.error("Prepared management reports after receipt upload failed:", preparedError);
      }
    });

    const paymentNote = includePaymentVouchers
      ? " Payment vouchers were included for dual customer/supplier parties."
      : "";
    const unchangedCount = Number(mergeResult.unchanged || 0);
    let message;
    if (!existing.rows.length) {
      message = `Receipt register is now live.${paymentNote}`;
    } else if (mergeResult.added === 0 && mergeResult.updated === 0 && unchangedCount > 0) {
      message = `Receipt register checked: all ${unchangedCount} row(s) from the file were already on file (unchanged); existing receipts were kept.${paymentNote}`;
    } else {
      message = `Receipt register upserted ${mergeResult.added} new and ${mergeResult.updated} updated row(s)`
        + (unchangedCount > 0 ? `; ${unchangedCount} already on file` : "")
        + `; existing receipts were kept.${paymentNote}`;
    }

    return NextResponse.json({
      success: true,
      uploadedAt: payload.uploadedAt,
      fileName: payload.fileName,
      rows: parsed.rows.length,
      rowsCount: payload.rowsCount,
      datesUpdated: parsed.dates.length,
      uploadDates: parsed.dates,
      matchedCount: parsed.matchedCount,
      unmatchedCount: parsed.unmatchedCount,
      skippedPaymentCount: parsed.skippedPaymentCount || 0,
      includePaymentVouchers,
      rowsAdded: mergeResult.added,
      rowsUpdated: mergeResult.updated,
      rowsUnchanged: unchangedCount,
      liveRows: payload.rowsCount,
      liveMatched: liveMatched,
      liveUnmatched: liveUnmatched,
      mergedIntoExisting: existing.rows.length > 0,
      message,
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error.message || "Unable to upload receipt register.",
    }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await resolveProfile(admin, authHeader.replace("Bearer ", ""));
    if (!canDeleteReceiptRegisterEntry(profile)) {
      return NextResponse.json({
        success: false,
        error: "Only admin or Chaina can delete a receipt from the register.",
      }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const customerCode = String(body.customerCode || body.customer_code || "").trim();
    const customerName = String(body.customerName || body.customer_name || "").trim();
    const receiptDate = String(body.receiptDate || body.receipt_date || "").slice(0, 10);
    const vchNo = String(body.vchNo || body.vch_no || "").trim();

    if (!customerCode || !/^\d{4}-\d{2}-\d{2}$/.test(receiptDate) || !vchNo) {
      return NextResponse.json({
        success: false,
        error: "customerCode, receiptDate (YYYY-MM-DD), and vchNo are required.",
      }, { status: 400 });
    }

    const existing = await readDataset(admin);
    const removal = removeReceiptRowsFromDataset(existing.rows, {
      customerCode,
      customerName,
      receiptDate,
      vchNo,
    });

    if (!removal.removedCount) {
      return NextResponse.json({
        success: false,
        error: `Receipt ${vchNo} on ${receiptDate} was not found for this customer.`,
      }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    const originalUploadedAt = String(existing.uploadedAt || existing.uploaded_at || "").trim() || null;
    const liveMatched = removal.rows.filter((row) => row.matched || row.customer_code).length;
    const payload = {
      ...existing,
      uploadedAt: nowIso,
      rows: removal.rows,
      rowsCount: removal.rows.length,
      matchedCount: liveMatched,
      unmatchedCount: removal.rows.length - liveMatched,
      lastDeletedAt: nowIso,
      lastDeletedBy: profile.id,
      lastDeletedVoucher: {
        customerCode: normalizeCustomerCode(customerCode),
        receiptDate,
        vchNo,
        removedCount: removal.removedCount,
      },
    };

    const amount = removal.removed.reduce((total, row) => total + Number(row.amount || 0), 0);
    const { data: auditRow } = await admin
      .from("system_settings")
      .select("setting_value")
      .eq("setting_key", SETTLEMENT_DELETION_LOG_KEY)
      .maybeSingle();
    let auditParsed = {};
    try {
      const parsed = JSON.parse(auditRow?.setting_value || "null");
      auditParsed = parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      auditParsed = {};
    }
    const nextDeletionLog = appendSettlementDeletionLog(
      auditParsed,
      buildSettlementDeletionEntry({
        deletedAt: nowIso,
        deletedBy: profile,
        source: "receipt_register",
        kind: removal.removed[0]?.vch_type || "Receipt",
        customerCode,
        customerName,
        voucher: vchNo,
        transactionDate: receiptDate,
        uploadedAt: originalUploadedAt,
        removedCount: removal.removedCount,
        amount,
        summary: `Deleted receipt ${vchNo} on ${receiptDate} (${removal.removedCount} row(s))`,
      }),
    );

    const { error: upsertError } = await admin
      .from("system_settings")
      .upsert([
        {
          setting_key: RECEIPT_DATASET_KEY,
          setting_value: JSON.stringify(payload),
        },
        {
          setting_key: RECEIPT_DATASET_STAMP_KEY,
          setting_value: nowIso,
        },
        {
          setting_key: SETTLEMENT_DELETION_LOG_KEY,
          setting_value: JSON.stringify(nextDeletionLog),
        },
      ], { onConflict: "setting_key" });

    if (upsertError) throw upsertError;

    const clearedCacheKeys = await clearCustomerHistoryCache(admin, customerCode);

    after(async () => {
      try {
        if (!supabaseUrl || !serviceKey) return;
        await publishOfflineDataUpdate(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), {
          trigger: "receipt-delete",
          kinds: ["outstanding"],
          contentHash: hashOfflineDataContent({
            customerCode: normalizeCustomerCode(customerCode),
            receiptDate,
            vchNo,
            removedCount: removal.removedCount,
            uploadedAt: nowIso,
          }),
        });
      } catch (broadcastError) {
        console.error("Offline data broadcast after receipt delete failed:", broadcastError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        await rebuildPreparedManagementReports(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "receipts", timeBudgetMs: 90000 });
      } catch (preparedError) {
        console.error("Prepared management reports after receipt delete failed:", preparedError);
      }
    });

    return NextResponse.json({
      success: true,
      removedCount: removal.removedCount,
      removed: removal.removed.map((row) => ({
        receipt_date: row.receipt_date,
        vch_no: row.vch_no,
        vch_type: row.vch_type,
        amount: row.amount,
        customer_code: row.customer_code,
      })),
      rowsCount: payload.rowsCount,
      uploadedAt: nowIso,
      clearedCacheKeys,
      message: `Deleted receipt ${vchNo} on ${receiptDate} (${removal.removedCount} row(s)).`,
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: error.message || "Unable to delete receipt.",
    }, { status: 500 });
  }
}
