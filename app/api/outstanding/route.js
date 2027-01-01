import { NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import {
  OUTSTANDING_DATASET_KEY,
  applyTransferredOutstandingSalesmanMap,
  buildOutstandingRow,
  buildOutstandingSummaryCustomer,
  findOutstandingForCustomer,
  findOutstandingHeaderRow,
  hydrateOutstandingInvoices,
  isSameOutstandingCustomer,
  parseOutstandingRows,
  mergeParsedOutstandingSheets,
  prioritizeOutstandingSheets,
  selectPreferredOutstandingParses,
  resolveOutstandingBucketLabels,
  syncOutstandingCustomerFromInvoices,
} from "../../lib/outstanding";
import { customerVisibilityScope, ensureCustomerVisibleToScope } from "../../lib/customerAccess.js";
import { filterOutstandingForSalesScope } from "../../lib/businessDashboardAccess.js";
import { hashOfflineDataContent, publishOfflineDataUpdate } from "../../lib/offlineDataBroadcast.js";
import { storeUploadedExcel } from "../../lib/uploadFilesStorage.js";
import { runOutstandingReconcileCycle } from "../../lib/outstandingReconcileEmailServer.js";
import { rebuildReceivableDaysDataset } from "../../lib/receivableDaysServer.js";
import { scheduleKpiUploadSummaryEmail } from "../../lib/kpiUploadSummaryEmailServer.js";
import { rebuildPreparedManagementReports } from "../../lib/preparedManagementReportsServer.js";
import { shouldRejectOutstandingUpload } from "../../lib/outstandingDatasetGuard.js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";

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
    salesman_code: profile.salesman_code || "",
    salesman_name: profile.salesman_name || "",
  };
}

async function readDataset(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", OUTSTANDING_DATASET_KEY)
    .maybeSingle();

  if (error) throw error;

  const parsed = parseJson(data?.setting_value);
  if (!parsed || typeof parsed !== "object") {
    return {
      uploadedAt: "",
      fileName: "",
      filePath: "",
      bucketLabels: [],
      rows: [],
      invoices: [],
    };
  }

  const rows = Array.isArray(parsed.rows) ? parsed.rows.map(buildOutstandingRow) : [];
  return {
    uploadedAt: String(parsed.uploadedAt || ""),
    fileName: String(parsed.fileName || ""),
    filePath: String(parsed.filePath || ""),
    bucketLabels: resolveOutstandingBucketLabels(parsed.bucketLabels || [], rows),
    rows,
    invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
  };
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
    const salesScope = await resolveSalesScopeForUserId(admin, profile.id);
    const scope = customerVisibilityScope(salesScope);
    const scopedDataset = scope.hasAllAccess
      ? dataset
      : {
        ...dataset,
        rows: filterOutstandingForSalesScope(dataset, scope, { scoped: true }).rows,
      };

    const url = new URL(request.url);
    const customerCode = String(url.searchParams.get("customerCode") || "").trim();
    const customerName = String(url.searchParams.get("customerName") || "").trim();
    const wantSummary = ["1", "true", "yes"].includes(
      String(url.searchParams.get("summary") || "").trim().toLowerCase(),
    );

    // Keep only fields needed by the queue, including its >60-day total.
    if (wantSummary && !customerCode && !customerName) {
      const customers = (scopedDataset.rows || []).map(buildOutstandingSummaryCustomer);

      return NextResponse.json({
        success: true,
        uploadedAt: dataset.uploadedAt,
        fileName: dataset.fileName,
        canDownload: Boolean(String(dataset.filePath || "").trim()),
        bucketLabels: dataset.bucketLabels,
        customers,
        rowsCount: scopedDataset.rows.length,
      });
    }

    if ((customerCode || customerName) && !scope.hasAllAccess) {
      const matchedForGate = findOutstandingForCustomer(scopedDataset, customerCode, customerName)
        || findOutstandingForCustomer(dataset, customerCode, customerName);
      const gateCode = String(matchedForGate?.customer_code || customerCode || "").trim();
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

    const matchedCustomer = (customerCode || customerName)
      ? findOutstandingForCustomer(scopedDataset, customerCode, customerName)
      : null;
    const hasInvoiceRowsInDataset = Array.isArray(dataset.invoices) && dataset.invoices.length > 0;
    // Hydrate from the uploaded workbook so each invoice keeps its Salesman cell,
    // and blank/placeholder cells backfill from the uploaded customer row — never
    // from customer-master / last sales-invoice assignment.
    const hydratedInvoices = hydrateOutstandingInvoices(dataset);
    const customerInvoices = (customerCode || customerName)
      ? hydratedInvoices
        .filter((row) => isSameOutstandingCustomer(row.customer_code, row.customer_name, customerCode, customerName))
        .sort((a, b) => {
          const aDue = String(a?.due_date || "");
          const bDue = String(b?.due_date || "");
          if (aDue !== bDue) return aDue.localeCompare(bDue);
          return String(a?.ref_no || "").localeCompare(String(b?.ref_no || ""));
        })
      : [];
    const customer = syncOutstandingCustomerFromInvoices(matchedCustomer, customerInvoices);

    return NextResponse.json({
      success: true,
      uploadedAt: dataset.uploadedAt,
      fileName: dataset.fileName,
      canDownload: Boolean(String(dataset.filePath || "").trim()),
      bucketLabels: dataset.bucketLabels,
      customer,
      customerInvoices,
      needsInvoiceRowsReupload: !hasInvoiceRowsInDataset,
      rowsCount: scopedDataset.rows.length,
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to load outstanding data." }, { status: 500 });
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
      return NextResponse.json({ success: false, error: "Only admin/manager/invoice-maker can upload outstanding file." }, { status: 403 });
    }

    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: "Excel file is required." }, { status: 400 });
    }

    const fileName = String(file.name || "").trim();
    if (!/\.(xlsx|xls)$/i.test(fileName)) {
      return NextResponse.json({ success: false, error: "Only .xlsx or .xls files are supported." }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(Buffer.from(arrayBuffer), { type: "buffer" });

    if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
      throw new Error("Excel file does not contain any sheet.");
    }

    const candidateSheetNames = prioritizeOutstandingSheets(workbook.SheetNames);
    const parsedBySheetName = [];
    const sheetPreviews = [];
    let workbookHasRows = false;

    for (const sheetName of candidateSheetNames) {
      const sheetRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "" });
      if (Array.isArray(sheetRows) && sheetRows.length > 0) workbookHasRows = true;
      const previewRows = (sheetRows || [])
        .filter((row) => Array.isArray(row) && row.some((cell) => String(cell || "").trim()))
        .slice(0, 8)
        .map((row) => row.map((cell) => String(cell || "").trim()).filter(Boolean).slice(0, 12).join(" | "));
      sheetPreviews.push(`${sheetName}: ${previewRows.join(" / ")}`);
      const sheetHeaderRowIndex = findOutstandingHeaderRow(sheetRows);
      if (sheetHeaderRowIndex < 0) continue;
      parsedBySheetName.push({
        sheetName,
        parsed: parseOutstandingRows(sheetRows, sheetHeaderRowIndex),
      });
    }

    if (!workbookHasRows) {
      throw new Error("Excel file is empty.");
    }

    const parsedSheets = selectPreferredOutstandingParses(parsedBySheetName);

    if (parsedSheets.length === 0) {
      const preview = sheetPreviews.join("; ").slice(0, 1200);
      throw new Error(`Unable to detect header row. Found: ${preview || "no readable cells"}`);
    }

    const mergedParsed = parsedSheets.length === 1
      ? parsedSheets[0]
      : mergeParsedOutstandingSheets(parsedSheets);
    const parsed = applyTransferredOutstandingSalesmanMap(mergedParsed);

    const previousDataset = await readDataset(admin);
    const rejectReason = shouldRejectOutstandingUpload(previousDataset, parsed);
    if (rejectReason) {
      return NextResponse.json({ success: false, error: rejectReason }, { status: 400 });
    }

    const nowIso = new Date().toISOString();

    let storedFilePath = "";
    try {
      const storedFile = await storeUploadedExcel(admin, {
        kind: "outstanding",
        fileName,
        bytes: Buffer.from(arrayBuffer),
        uploadedAt: nowIso,
      });
      storedFilePath = storedFile.filePath;
    } catch (storeError) {
      console.error("Could not store outstanding upload file for download:", storeError);
    }

    const payload = {
      uploadedAt: nowIso,
      fileName,
      filePath: storedFilePath,
      bucketLabels: parsed.bucketLabels,
      rows: parsed.rows,
      invoices: parsed.invoices,
      rowsCount: parsed.rows.length,
      uploadedBy: profile.id,
    };

    const { error: upsertError } = await admin
      .from("system_settings")
      .upsert({
        setting_key: OUTSTANDING_DATASET_KEY,
        setting_value: JSON.stringify(payload),
      }, { onConflict: "setting_key" });

    if (upsertError) throw upsertError;

    after(async () => {
      try {
        if (!supabaseUrl || !serviceKey) return;
        const rebuildAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await publishOfflineDataUpdate(rebuildAdmin, {
          trigger: "outstanding-upload",
          kinds: ["outstanding"],
          contentHash: hashOfflineDataContent({
            fileName,
            rowsCount: payload.rowsCount,
            bucketLabels: payload.bucketLabels,
            rows: payload.rows,
            invoices: payload.invoices,
          }),
        });
      } catch (rebuildError) {
        console.error("Mobile snapshot rebuild after outstanding upload failed:", rebuildError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        await runOutstandingReconcileCycle(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "outstanding-upload" });
      } catch (reconcileError) {
        console.error("Outstanding reconcile after outstanding upload failed:", reconcileError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const receivableAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await rebuildReceivableDaysDataset(receivableAdmin, { trigger: "outstanding-upload" });
        console.info("Receivable days dataset rebuilt after outstanding upload.");
        try {
          const scheduled = await scheduleKpiUploadSummaryEmail(receivableAdmin, {
            trigger: "outstanding-upload",
          });
          console.info("KPI upload summary email scheduled after outstanding upload:", scheduled);
        } catch (kpiEmailError) {
          console.error("KPI upload summary schedule after outstanding upload failed:", kpiEmailError);
        }
      } catch (receivableError) {
        console.error("Receivable days rebuild after outstanding upload failed:", receivableError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const { rebuildPreparedMisReport } = await import("../../lib/misReportServer.js");
        await rebuildPreparedMisReport(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }));
        console.info("Management MIS prepared after outstanding upload.");
      } catch (misError) {
        console.error("Management MIS prepare after outstanding upload failed:", misError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const prepared = await rebuildPreparedManagementReports(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "outstanding", timeBudgetMs: 90000 });
        console.info("Prepared management reports rebuilt after outstanding upload:", prepared);
      } catch (preparedError) {
        console.error("Prepared management reports after outstanding upload failed:", preparedError);
      }
    });

    return NextResponse.json({
      success: true,
      uploadedAt: payload.uploadedAt,
      fileName: payload.fileName,
      rowsCount: payload.rowsCount,
      bucketLabels: payload.bucketLabels,
      customerPreview: payload.rows.slice(0, 5),
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to upload outstanding file." }, { status: 500 });
  }
}
