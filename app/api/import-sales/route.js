import { NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import { normalizeImportedItemName, parseCodePrefixedItemLabel } from "../../lib/itemName.js";
import { hashOfflineDataContent, publishOfflineDataUpdate } from "../../lib/offlineDataBroadcast.js";
import { resolveDailySupplierOrderEmailSchedule, runDailySupplierOrderEmailCycle } from "../../lib/dailySupplierOrderEmailServer.js";
import { enqueueDeferredTeamEmail } from "../../lib/deferredTeamEmail.js";
import { isWithinTeamEmailWindow } from "../../lib/workdayActivity.js";
import { rebuildSalesBiCube } from "../../lib/salesBiCubeServer.js";
import { rebuildReceivableDaysDataset } from "../../lib/receivableDaysServer.js";
import { runOutstandingReconcileCycle } from "../../lib/outstandingReconcileEmailServer.js";
import { warmPerformanceKpiCachesAfterUpload } from "../../lib/performanceKpisServer.js";
import { scheduleKpiUploadSummaryEmail } from "../../lib/kpiUploadSummaryEmailServer.js";
import { rebuildPreparedManagementReports } from "../../lib/preparedManagementReportsServer.js";
import {
  describePartialDateOverwrites,
  detectPartialDateOverwrites,
  summarizeSalesDays,
} from "../../lib/salesCoverage.js";
import {
  findImportValue,
  findProfitAmount,
  isImportableMappedSalesRow,
  parseImportNumber,
  salesUploadExtraData,
  summarizeProfitImport,
} from "../../lib/salesImportHeaders.js";
import {
  saveSalesUploadFileMeta,
  storeUploadedExcel,
} from "../../lib/uploadFilesStorage.js";
import {
  buildLatestCustomerMapFromRows,
  laterTransactionDate,
  normalizeBookSalesman,
  resolveImportedBookOwner,
} from "../../lib/customerBookOwner.js";
import { clearAllCustomerHistoryCaches } from "../../lib/customerHistoryCache.js";

export const runtime = "nodejs";
// Full-year / multi-month Excel files (10k–20k+ rows) need longer than the
// default 60s: chunked sales_raw inserts + merge_sales_batch_by_dates + customer
// / item upserts. Without this the function is killed mid-request and the Upload
// screen shows "Unable to reach the server" even when the merge already applied.
export const maxDuration = 300;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/* ============================================================
   HELPERS
   ============================================================ */

/**
 * Reads what is already stored for the dates in this file and returns the dates
 * where the merge would leave out salesmen or most of the lines.
 */
async function detectPartialUploadDates(admin, mappedRows) {
  const uploadDates = [
    ...new Set(
      mappedRows
        .map((row) => row.transaction_date)
        .filter(Boolean)
    ),
  ];

  if (!uploadDates.length) return [];

  const { data: activeSetting, error: activeError } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", "active_sales_batch_id")
    .maybeSingle();

  if (activeError) return [];

  const activeBatchId = Number(activeSetting?.setting_value);
  if (!Number.isFinite(activeBatchId) || activeBatchId <= 0) return [];

  const storedRows = [];
  const PAGE = 1000;
  const DATE_CHUNK = 50;

  for (let i = 0; i < uploadDates.length; i += DATE_CHUNK) {
    const dateChunk = uploadDates.slice(i, i + DATE_CHUNK);
    let from = 0;

    while (true) {
      const { data, error } = await admin
        .from("sales_raw")
        .select("transaction_date,voucher_number,salesman_name,salesman_code")
        .eq("import_batch_id", activeBatchId)
        .in("transaction_date", dateChunk)
        .range(from, from + PAGE - 1);

      if (error) return [];

      const rows = data || [];
      storedRows.push(...rows);
      if (rows.length < PAGE) break;
      from += PAGE;
    }
  }

  if (!storedRows.length) return [];

  return detectPartialDateOverwrites({
    incoming: summarizeSalesDays(mappedRows),
    existing: summarizeSalesDays(storedRows),
  });
}

function clean(value) {
  if (value === undefined || value === null) return null;

  const v = String(value).trim();

  return v === "" ? null : v;
}

function number(value) {
  return parseImportNumber(value);
}

function excelDate(value) {
  if (!value) return null;

  if (value instanceof Date && !isNaN(value)) {
    return value.toISOString().slice(0, 10);
  }

  if (typeof value === "number") {
    const d = XLSX.SSF.parse_date_code(value);

    if (!d) return null;

    return `${d.y}-${String(d.m).padStart(
      2,
      "0"
    )}-${String(d.d).padStart(2, "0")}`;
  }

  const text = String(value).trim();

  // DD/MM/YYYY
  const dmy = text.match(
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/
  );

  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(
      2,
      "0"
    )}-${dmy[1].padStart(2, "0")}`;
  }

  // YYYY-MM-DD
  const ymd = text.match(
    /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/
  );

  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(
      2,
      "0"
    )}-${ymd[3].padStart(2, "0")}`;
  }

  const parsed = new Date(text);

  if (!isNaN(parsed)) {
    return parsed.toISOString().slice(0, 10);
  }

  return null;
}

function findValue(row, possibilities) {
  return findImportValue(row, possibilities);
}

async function loadExistingCustomersByCode(admin, customerCodes) {
  const existingByCode = new Map();
  const codes = [...new Set(
    (customerCodes || []).map((code) => String(code || "").trim()).filter(Boolean),
  )];
  const CHUNK = 200;

  for (let index = 0; index < codes.length; index += CHUNK) {
    const chunk = codes.slice(index, index + CHUNK);
    const { data, error } = await admin
      .from("customers")
      .select("customer_code,current_salesman_code,previous_salesman_code,latest_transaction_date")
      .in("customer_code", chunk);

    if (error) throw error;

    (data || []).forEach((row) => {
      const code = String(row.customer_code || "").trim().toUpperCase();
      if (code) existingByCode.set(code, row);
    });
  }

  return existingByCode;
}

async function upsertCustomersFromLatestMap(admin, latestCustomer) {
  const existingByCode = await loadExistingCustomersByCode(admin, [...latestCustomer.keys()]);

  const customerUpserts = [];

  for (
    const [
      customerCode,
      row,
    ] of latestCustomer
  ) {
    const existing = existingByCode.get(String(customerCode || "").trim().toUpperCase());
    const transferred = String(existing?.previous_salesman_code || "").trim();
    const hasOwnerRow = Boolean(row.owner_salesman_code);
    const nextSalesman = resolveImportedBookOwner({
      existingSalesman: existing?.current_salesman_code,
      existingDate: existing?.latest_transaction_date,
      invoiceSalesman: hasOwnerRow ? row.owner_salesman_code : row.salesman_code,
      invoiceDate: hasOwnerRow ? row.owner_transaction_date : row.transaction_date,
      voucherType: hasOwnerRow ? row.owner_voucher_type : row.voucher_type,
      lockedSalesman: transferred ? existing?.current_salesman_code : "",
    });
    const clearTransfer = Boolean(
      transferred
      && nextSalesman
      && nextSalesman !== normalizeBookSalesman(existing?.current_salesman_code),
    );
    customerUpserts.push({
      customer_code:
        existing?.customer_code ||
        customerCode,

      customer_name:
        row.customer_name ||
        customerCode,

      current_salesman_code:
        nextSalesman,

      previous_salesman_code:
        clearTransfer
          ? null
          : (existing?.previous_salesman_code || null),

      latest_transaction_date:
        laterTransactionDate(
          existing?.latest_transaction_date,
          row.transaction_date,
        ),

      is_active: true,
    });
  }

  const CUSTOMER_CHUNK = 500;

  for (
    let i = 0;
    i <
    customerUpserts.length;
    i += CUSTOMER_CHUNK
  ) {
    const chunk =
      customerUpserts.slice(
        i,
        i + CUSTOMER_CHUNK
      );

    const {
      error: customerError,
    } = await admin
      .from("customers")
      .upsert(
        chunk,
        {
          onConflict:
            "customer_code",
        }
      );

    if (customerError) {
      throw new Error(
        `Customer update failed: ${customerError.message}`
      );
    }
  }
}


/* ============================================================
   MAIN IMPORT API
   ============================================================ */

export async function POST(request) {
  let batchId = null;

  try {
    /* ========================================================
       1. CHECK SERVER CONFIGURATION
       ======================================================== */

    if (!supabaseUrl || !serviceKey) {
      throw new Error(
        "Server configuration is incomplete."
      );
    }

    const admin = createClient(
      supabaseUrl,
      serviceKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    /* ========================================================
       2. VERIFY LOGGED-IN USER
       ======================================================== */

    const authHeader =
      request.headers.get("authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json(
        {
          success: false,
          error: "Not authenticated",
        },
        {
          status: 401,
        }
      );
    }

    const token = authHeader.replace(
      "Bearer ",
      ""
    );

    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid login session",
        },
        {
          status: 401,
        }
      );
    }

    /* ========================================================
       3. VERIFY MANAGEMENT ACCESS
       ======================================================== */

    const {
      data: profile,
      error: profileError,
    } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (
      profileError ||
      !profile ||
      !["admin", "report-user", "report_user", "manager", "invoice-maker", "invoice_maker"].includes(
        String(profile.role).toLowerCase()
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Only management or invoice-maker can upload sales data.",
        },
        {
          status: 403,
        }
      );
    }

    /* ========================================================
       4. RECEIVE EXCEL FILE
       ======================================================== */

    const formData =
      await request.formData();

    const file = formData.get("file");

    if (!file) {
      return NextResponse.json(
        {
          success: false,
          error: "No Excel file received.",
        },
        {
          status: 400,
        }
      );
    }

    const fileName =
      file.name || "sales-data.xlsx";

    const lowerFileName =
      fileName.toLowerCase();

    if (
      !lowerFileName.endsWith(".xlsx") &&
      !lowerFileName.endsWith(".xls")
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Please upload an Excel file.",
        },
        {
          status: 400,
        }
      );
    }

    /* ========================================================
       5. READ EXCEL
       ======================================================== */

    const bytes =
      await file.arrayBuffer();

    const workbook = XLSX.read(bytes, {
      type: "array",
      cellDates: true,
    });

    if (!workbook.SheetNames.length) {
      throw new Error(
        "Excel workbook contains no sheets."
      );
    }

    const sheetName =
      workbook.SheetNames[0];

    const worksheet =
      workbook.Sheets[sheetName];

    const rows =
      XLSX.utils.sheet_to_json(
        worksheet,
        {
          defval: null,
          raw: true,
        }
      );

    if (!rows.length) {
      throw new Error(
        "Excel sheet contains no data."
      );
    }

    /* ========================================================
       6. MAP KSA SALES DATA

       IMPORTANT SECURITY RULE:
       --------------------------------------------------------
       We store the GP / profit amount (the Excel "Margin" column)
       for Business Intelligence.

       Godown, Other Reference, Output, and Margin % are kept in
       source_data so Sales Raw can show every uploaded column.

       We deliberately DO NOT import:

       - GP %
       - Cost
       - Cost Price
       - Purchase Cost
       - Landed Cost
       - COGS
       - Profit %

       We do not store the rest of the original Excel row.
       ======================================================== */

    const mappedRows = rows
      .map((row, index) => {

        /* ---------------- DATE ---------------- */

        const transactionDate =
          excelDate(
            findValue(row, [
              "Date",
            ])
          );

        /* ---------------- CUSTOMER ----------------

           Example:

           1224 RAWAAT MAZAYA TRADING EST

           becomes:

           customer_code = 1224
           customer_name = RAWAAT MAZAYA TRADING EST
        ------------------------------------------------ */

        const partyRaw = clean(
          findValue(row, [
            "Party Name",
          ])
        );

        let customerCode = null;
        let customerName = partyRaw;

        if (partyRaw) {
          const customerMatch =
            partyRaw.match(
              /^([A-Za-z0-9]+)\s*[_\-\s]+(.*)$/
            );

          if (customerMatch) {
            customerCode =
              customerMatch[1];

            customerName =
              customerMatch[2].trim();
          } else {
            /*
              Fallback so a future ERP record without a
              numeric prefix is not silently discarded.
            */
            customerCode = partyRaw;
          }
        }

        /* ---------------- SALESMAN ---------------- */

        const salesmanName = clean(
          findValue(row, [
            "Sales Person",
          ])
        );

        /*
          The current source Excel does not have a separate
          salesman code.

          For V1 the normalized salesman name is used as
          salesman_code.
        */

        const salesmanCode =
          salesmanName
            ? salesmanName
                .toUpperCase()
                .trim()
            : null;

        /* ---------------- ITEM ----------------

           Example:

           A004037_MADIBA KETTLE 1.7L

           becomes:

           item_code = A004037
           item_name = MADIBA KETTLE 1.7L
        ------------------------------------------------ */

        const itemCombinedRaw = clean(
          findValue(row, [
            "Item Name",
            "Item",
            "Product",
            "Product Name",
            "Item Name/Code",
            "Item Code & Name",
          ])
        );

        const itemCodeRaw = clean(
          findValue(row, [
            "Item Code",
            "Item No",
            "Item Number",
            "SKU",
            "Stock Code",
            "Code",
          ])
        );

        const itemNameRaw = clean(
          findValue(row, [
            "Item Description",
            "Description",
            "Product Description",
            "Item Desc",
            "Item Name",
            "Product Name",
          ])
        );

        let itemCode = null;
        let itemName = normalizeImportedItemName(itemCombinedRaw || itemNameRaw);

        if (itemCombinedRaw) {
          const parsedCombined = parseCodePrefixedItemLabel(itemCombinedRaw);
          if (parsedCombined.split) {
            itemCode = parsedCombined.itemCode;
            itemName = normalizeImportedItemName(parsedCombined.itemName);
          } else {
            itemCode = parsedCombined.itemCode || itemCombinedRaw.replace(/^`/, "").trim();
            itemName = normalizeImportedItemName(itemCombinedRaw) || itemName;
          }
        }

        if (itemCodeRaw) {
          const parsedCode = parseCodePrefixedItemLabel(itemCodeRaw);
          if (parsedCode.split) {
            // Explicit "Item Code" sometimes holds the full Tally CODE_NAME
            // (common for slash SKUs like A005215/1_...). Keep the short code.
            itemCode = parsedCode.itemCode;
            const nameLooksLikeSameLabel = !itemName
              || normalizeImportedItemName(itemName) === normalizeImportedItemName(itemCodeRaw)
              || String(itemName || "").trim().toUpperCase() === parsedCode.itemCode;
            if (nameLooksLikeSameLabel) {
              itemName = normalizeImportedItemName(parsedCode.itemName);
            }
          } else if (parsedCode.itemCode) {
            itemCode = parsedCode.itemCode;
          }
        }

        if (itemNameRaw) {
          const parsedName = parseCodePrefixedItemLabel(itemNameRaw);
          if (parsedName.split) {
            if (!itemCode) itemCode = parsedName.itemCode;
            const explicitName = normalizeImportedItemName(parsedName.itemName);
            if (explicitName) itemName = explicitName;
          } else {
            const explicitName = normalizeImportedItemName(itemNameRaw.trim());
            if (explicitName) {
              itemName = explicitName;
            }
          }
        }

        if (!itemName && itemCode) {
          itemName = itemCode;
        }

        itemName = normalizeImportedItemName(itemName) || itemName;

        /* ---------------- CATEGORY ---------------- */

        const category = clean(
          findValue(row, [
            "Item Category",
            "Category",
            "Product Category",
            "Main Category",
            "Sub Category",
            "Item Group",
            "Product Group",
            "Group",
          ])
        );

        /* ---------------- FINAL DATABASE ROW ---------------- */

        return {
          import_batch_id: null,

          source_row_number:
            index + 2,

          reference: clean(
            findValue(row, [
              "Reference",
            ])
          ),

          voucher_number: clean(
            findValue(row, [
              "Voucher Number",
            ])
          ),

          voucher_type: clean(
            findValue(row, [
              "Voucher Type",
            ])
          ),

          transaction_date:
            transactionDate,

          customer_code:
            customerCode,

          customer_name:
            customerName,

          salesman_code:
            salesmanCode,

          salesman_name:
            salesmanName,

          item_code:
            itemCode,

          item_name:
            itemName,

          category:
            category,

          local_import: clean(
            findValue(row, [
              "Local/Import",
            ])
          ),

          quantity: number(
            findValue(row, [
              "Sales Qty",
            ])
          ),

          /*
            RATE = selling rate.

            We KEEP this because it will later be needed
            for order entry and customer price reference.
          */

          rate: number(
            findValue(row, [
              "Rate",
            ])
          ),

          sales_amount: number(
            findValue(row, [
              "Sales Amount",
            ])
          ),

          profit_amount: number(
            findProfitAmount(row)
          ),

          first_purchase_date:
            excelDate(
              findValue(row, [
                "First Purchase Date(sale)",
                "Customer Item First Purchase Date",
                "First Purchase Date",
              ])
            ),

          abc_class: clean(
            findValue(row, [
              "ABC Category",
            ])
          ),

          /*
            Only the uploaded columns that do not already have
            their own fields. Cost and the other percent columns
            are not copied in.
          */

          source_data: salesUploadExtraData(row),
        };
      })

      /* Drop blank rows, Power BI Total footers, and filter notes. */
      .filter((row) => isImportableMappedSalesRow(row));

    if (!mappedRows.length) {
      throw new Error(
        "No valid sales rows were detected in the Excel file. If this is a Power BI export, remove Total/filter footer rows and include Date, Party Name, and Item Name on every line."
      );
    }

    const profitImport = summarizeProfitImport(rows, mappedRows);
    console.info("Sales import profit column", {
      profitColumn: profitImport.profitColumn,
      profitRows: profitImport.profitRows,
      headers: profitImport.excelHeaders,
    });

    /* ========================================================
       7. DATA QUALITY VALIDATION
       ======================================================== */

    const validTransactionRows =
      mappedRows.filter(
        (row) =>
          row.transaction_date &&
          row.customer_code &&
          row.item_code
      );

    /*
      If more than 20% of the Excel suddenly does not contain
      Date + Customer + Item, assume the ERP export structure
      changed.

      Do NOT activate the dataset.
    */

    if (
      validTransactionRows.length <
      mappedRows.length * 0.8
    ) {
      throw new Error(
        `Import cancelled. Only ${validTransactionRows.length} of ${mappedRows.length} rows contain valid Date, Customer and Item information.`
      );
    }

    /* ========================================================
       7b. PARTIAL-DAY OVERWRITE GUARD

       The merge replaces overlapping vouchers on each date in
       this file and keeps vouchers the file does not re-state.
       Still stop and ask when the file looks incomplete so a
       one-salesman / one-city export is not mistaken for a
       full day.
       ======================================================== */

    const partialWarnings =
      await detectPartialUploadDates(
        admin,
        mappedRows
      );

    const confirmPartial =
      String(
        formData.get(
          "confirmPartialDates"
        ) || ""
      ) === "1";

    if (
      partialWarnings.length &&
      !confirmPartial
    ) {
      return NextResponse.json(
        {
          success: false,
          requiresConfirmation: true,
          reason: "partial_dates",
          error:
            describePartialDateOverwrites(
              partialWarnings
            ),
          partialDates:
            partialWarnings,
        },
        {
          status: 409,
        }
      );
    }

    /* ========================================================
       8. CREATE NEW IMPORT BATCH
       ======================================================== */

    const {
      data: batch,
      error: batchError,
    } = await admin
      .from("import_batches")
      .insert({
        file_name: fileName,
        uploaded_by: user.id,
        status: "PROCESSING",
        total_rows:
          mappedRows.length,
      })
      .select("id")
      .single();

    if (batchError) {
      throw batchError;
    }

    batchId = batch.id;

    for (const row of mappedRows) {
      row.import_batch_id =
        batchId;
    }

    /* ========================================================
       9. INSERT SALES DATA IN CHUNKS
       ======================================================== */

    const CHUNK_SIZE = 500;

    for (
      let i = 0;
      i < mappedRows.length;
      i += CHUNK_SIZE
    ) {
      const chunk =
        mappedRows.slice(
          i,
          i + CHUNK_SIZE
        );

      const {
        error: insertError,
      } = await admin
        .from("sales_raw")
        .insert(chunk);

      if (insertError) {
        throw new Error(
          `Database insert failed around Excel row ${
            i + 2
          }: ${insertError.message}`
        );
      }
    }

    const uploadDates = [
      ...new Set(
        mappedRows
          .map((row) => row.transaction_date)
          .filter(Boolean)
      ),
    ].sort();

    if (!uploadDates.length) {
      throw new Error(
        "No transaction dates were detected in the Excel file."
      );
    }

    /* ========================================================
       10. IMPORT STATISTICS (UPLOAD FILE ONLY)
       ======================================================== */

    const customers =
      new Set();

    const items =
      new Set();

    const salesmen =
      new Set();

    const dates = [];

    for (const row of mappedRows) {
      if (row.customer_code) {
        customers.add(
          row.customer_code
        );
      }

      if (row.item_code) {
        items.add(
          row.item_code
        );
      }

      if (row.salesman_code) {
        salesmen.add(
          row.salesman_code
        );
      }

      if (row.transaction_date) {
        dates.push(
          row.transaction_date
        );
      }
    }

    dates.sort();

    const minDate =
      dates.length
        ? dates[0]
        : null;

    const maxDate =
      dates.length
        ? dates[
            dates.length - 1
          ]
        : null;

    /* ========================================================
       11. MERGE UPLOAD DATES INTO ACTIVE DATASET
       ======================================================== */

    const {
      data: activeBatchId,
      error: mergeError,
    } = await admin.rpc(
      "merge_sales_batch_by_dates",
      {
        p_new_batch_id: batchId,
        p_dates: uploadDates,
      }
    );

    if (mergeError) {
      if (
        String(mergeError.message || "").includes(
          "merge_sales_batch_by_dates"
        )
      ) {
        throw new Error(
          "Incremental sales merge is not enabled in Supabase yet. Run sql/merge_sales_batch_by_dates.sql in SQL Editor."
        );
      }

      throw mergeError;
    }

    const liveBatchId = Number(activeBatchId) || batchId;
    const mergedIntoExisting = liveBatchId !== batchId;

    const {
      error: refreshStatsError,
    } = await admin.rpc(
      "refresh_import_batch_stats",
      {
        p_batch_id: liveBatchId,
      }
    );

    if (refreshStatsError) {
      if (
        String(refreshStatsError.message || "").includes(
          "refresh_import_batch_stats"
        )
      ) {
        throw new Error(
          "Sales stats refresh is not enabled in Supabase yet. Run sql/merge_sales_batch_by_dates.sql in SQL Editor."
        );
      }

      throw refreshStatsError;
    }

    const {
      data: liveBatch,
      error: liveBatchError,
    } = await admin
      .from("import_batches")
      .select(
        "total_rows,customer_count,item_count,salesman_count,min_transaction_date,max_transaction_date"
      )
      .eq("id", liveBatchId)
      .single();

    if (liveBatchError) {
      throw liveBatchError;
    }

    /* ========================================================
       12. UPDATE CUSTOMER MASTER FOR UPLOADED CUSTOMERS
       ======================================================== */

    // Build from the in-memory upload rows. Re-querying sales_raw with a large
    // `.in(customer_code, …)` silently truncates under PostgREST and left new
    // parties (e.g. customer 1704 for Thamer) out of the customer master.
    const latestCustomer = buildLatestCustomerMapFromRows(mappedRows);

    await upsertCustomersFromLatestMap(
      admin,
      latestCustomer
    );

    /* ========================================================
       13. UPSERT ITEM MASTER FROM IMPORTED SALES
       ======================================================== */

    const itemMap = new Map();

    for (const row of mappedRows) {
      const itemCode = clean(row.item_code);
      if (!itemCode) continue;

      const itemName = normalizeImportedItemName(clean(row.item_name)) || itemCode;
      const itemCategory = clean(row.category);

      if (!itemMap.has(itemCode)) {
        itemMap.set(itemCode, {
          item_code: itemCode,
          item_name: itemName,
          category: itemCategory || "Unclassified",
        });
        continue;
      }

      const existing = itemMap.get(itemCode);

      const existingName = String(existing.item_name || "").trim();
      const nextName = String(itemName || "").trim();
      if ((!existingName || existingName === itemCode) && nextName && nextName !== itemCode) {
        existing.item_name = nextName;
      }

      const existingCategory = String(existing.category || "").trim();
      const nextCategory = String(itemCategory || "").trim();
      if ((!existingCategory || existingCategory.toUpperCase() === "UNCLASSIFIED") && nextCategory) {
        existing.category = nextCategory;
      }

      itemMap.set(itemCode, existing);
    }

    const itemUpserts = Array.from(itemMap.values());
    const ITEM_CHUNK = 500;

    for (let i = 0; i < itemUpserts.length; i += ITEM_CHUNK) {
      const chunk = itemUpserts.slice(i, i + ITEM_CHUNK);
      const { error: itemError } = await admin
        .from("items_master")
        .upsert(chunk, { onConflict: "item_code" });

      if (itemError) {
        throw new Error(`Item master update failed: ${itemError.message}`);
      }
    }

    /* ========================================================
       14. UPDATE UPLOAD BATCH METADATA
       ======================================================== */

    const {
      error: uploadBatchError,
    } = await admin
      .from("import_batches")
      .update({
        customer_count:
          customers.size,

        item_count:
          items.size,

        salesman_count:
          salesmen.size,

        min_transaction_date:
          minDate,

        max_transaction_date:
          maxDate,
      })
      .eq(
        "id",
        batchId
      );

    if (uploadBatchError) {
      throw uploadBatchError;
    }

    /* ========================================================
       14b. STORE ORIGINAL EXCEL FOR DOWNLOAD
       ======================================================== */

    try {
      const storedFile = await storeUploadedExcel(admin, {
        kind: "sales",
        fileName,
        bytes: Buffer.from(bytes),
        uploadedAt: new Date().toISOString(),
        batchId: liveBatchId,
      });
      await saveSalesUploadFileMeta(admin, storedFile);
    } catch (storeError) {
      console.error("Could not store sales upload file for download:", storeError);
    }

    /* ========================================================
       15. SUCCESS RESPONSE
       ======================================================== */

    after(async () => {
      try {
        if (!supabaseUrl || !serviceKey) return;
        const historyAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        // Same-day customer_history_cache snapshots otherwise keep serving the
        // pre-upload ledger (new credit notes / invoices look "not fetched").
        const cleared = await clearAllCustomerHistoryCaches(historyAdmin);
        console.info("Customer history caches cleared after sales upload:", { cleared });
      } catch (historyCacheError) {
        console.error("Customer history cache clear after sales upload failed:", historyCacheError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const rebuildAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await publishOfflineDataUpdate(rebuildAdmin, {
          trigger: "sales-upload",
          kinds: ["transactions"],
          contentHash: hashOfflineDataContent({
            fileName,
            rows: mappedRows.length,
            customers: customers.size,
            items: items.size,
            minDate,
            maxDate,
          }),
        });
      } catch (rebuildError) {
        console.error("Mobile snapshot rebuild after sales upload failed:", rebuildError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const kpiAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const cache = await warmPerformanceKpiCachesAfterUpload(kpiAdmin);
        console.info("Performance KPI cache rebuilt after sales upload:", {
          salesmanCount: Object.keys(cache.actualsBySalesman).length,
          reportMonth: cache.reportMonth,
        });
        const scheduled = await scheduleKpiUploadSummaryEmail(kpiAdmin, { trigger: "sales-upload" });
        console.info("KPI upload summary email scheduled after sales upload:", scheduled);
      } catch (kpiError) {
        console.error("Performance KPI cache rebuild after sales upload failed:", kpiError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const cubeAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const cube = await rebuildSalesBiCube(cubeAdmin);
        console.info("Sales BI cube rebuilt after sales upload:", {
          factCount: cube?.factCount || 0,
          sourceRowCount: cube?.sourceRowCount || 0,
        });
      } catch (cubeError) {
        console.error("Sales BI cube rebuild after sales upload failed:", cubeError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const receivableAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        await rebuildReceivableDaysDataset(receivableAdmin, { trigger: "sales-upload" });
        console.info("Receivable days dataset rebuilt after sales upload.");
      } catch (receivableError) {
        console.error("Receivable days rebuild after sales upload failed:", receivableError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const emailAdmin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        if (!isWithinTeamEmailWindow()) {
          const schedule = resolveDailySupplierOrderEmailSchedule("", new Date());
          if (!schedule.skipped && schedule.date) {
            await enqueueDeferredTeamEmail(emailAdmin, { kind: "supplier_order", date: schedule.date });
          }
          console.info("Daily supplier order email held after sales upload until the 8:30 AM–10:00 PM KSA window.");
        } else {
          const emailResult = await runDailySupplierOrderEmailCycle(emailAdmin, {
            trigger: "sales-upload",
            now: new Date(),
            env: process.env,
          });
          if (emailResult?.skipped) {
            console.info("Daily supplier order email skipped after sales upload:", emailResult.reason || "skipped");
          } else {
            console.info("Daily supplier order email sent after sales upload:", {
              date: emailResult?.date,
              sentCount: emailResult?.sentCount,
              orderCount: emailResult?.orderCount,
            });
          }
        }
      } catch (emailError) {
        console.error("Daily supplier order email after sales upload failed:", emailError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        await runOutstandingReconcileCycle(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "sales-upload" });
      } catch (reconcileError) {
        console.error("Outstanding reconcile after sales upload failed:", reconcileError);
      }

      try {
        if (!supabaseUrl || !serviceKey) return;
        const prepared = await rebuildPreparedManagementReports(createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }), { trigger: "sales", timeBudgetMs: 90000 });
        console.info("Prepared management reports rebuilt after sales upload:", prepared);
      } catch (preparedError) {
        console.error("Prepared management reports after sales upload failed:", preparedError);
      }
    });

    return NextResponse.json({
      success: true,

      batchId: liveBatchId,

      uploadBatchId: batchId,

      fileName,

      rows:
        mappedRows.length,

      customers:
        customers.size,

      items:
        items.size,

      salesmen:
        salesmen.size,

      minDate,

      maxDate,

      uploadDates,

      datesUpdated: uploadDates.length,

      mergedIntoExisting,

      liveRows:
        liveBatch?.total_rows || mappedRows.length,

      liveCustomers:
        liveBatch?.customer_count || customers.size,

      liveItems:
        liveBatch?.item_count || items.size,

      liveSalesmen:
        liveBatch?.salesman_count || salesmen.size,

      liveMinDate:
        liveBatch?.min_transaction_date || minDate,

      liveMaxDate:
        liveBatch?.max_transaction_date || maxDate,

      profitColumn: profitImport.profitColumn,
      profitRows: profitImport.profitRows,
      profitSum: profitImport.profitSum,
      excelHeaders: profitImport.excelHeaders,

      message: mergedIntoExisting
        ? `Sales data updated for ${uploadDates.length} date(s). Other dates were kept unchanged.`
        : "Sales data loaded successfully.",
    });

  } catch (error) {
    /* ========================================================
       MARK FAILED IMPORT
       ======================================================== */

    if (
      batchId &&
      supabaseUrl &&
      serviceKey
    ) {
      try {
        const admin =
          createClient(
            supabaseUrl,
            serviceKey,
            {
              auth: {
                persistSession:
                  false,

                autoRefreshToken:
                  false,
              },
            }
          );

        await admin
          .from(
            "import_batches"
          )
          .update({
            status: "FAILED",

            error_message:
              error?.message ||
              "Unknown import error",

            completed_at:
              new Date().toISOString(),
          })
          .eq(
            "id",
            batchId
          );

      } catch {
        // Ignore cleanup failures during import error handling.
      }
    }

    return NextResponse.json(
      {
        success: false,

        error:
          error?.message ||
          "Unknown import error",
      },
      {
        status: 500,
      }
    );
  }
}
