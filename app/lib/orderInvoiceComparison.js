import { resolveInvoiceAmountExclVat } from "./invoiceAmountFromPdf.js";
import { compareOrderLinesWithInvoiceText } from "./invoiceOrderCompare.js";
import { extractPdfText } from "./extractPdfText.js";
import { updateMasterUnitsFromInvoicePdf } from "./tallyItemUnits.js";
import { ATTACHMENT_BUCKETS } from "./storage/attachmentKeys.js";
import { readOrderInvoiceFile } from "./storage/attachmentRecords.js";
import { SALES_ORDER_ITEMS_PUNCH_ORDER } from "./salesOrderItems.js";

export const INVOICE_BUCKET = ATTACHMENT_BUCKETS.orderInvoices;

export async function loadOrderLines(admin, orderId) {
  const { data, error } = await admin
    .from("sales_order_items")
    .select("item_code,item_name,quantity,rate")
    .eq("order_id", orderId)
    .order(SALES_ORDER_ITEMS_PUNCH_ORDER);

  if (error) throw error;
  return data || [];
}

export async function compareInvoiceBufferWithOrder(admin, orderId, pdfBuffer) {
  const orderLines = await loadOrderLines(admin, orderId);
  const pdfText = await extractPdfText(pdfBuffer);
  const comparisonDiffs = compareOrderLinesWithInvoiceText(orderLines, pdfText);
  const invoiceAmountExclVat = resolveInvoiceAmountExclVat({
    pdfText,
    orderLines,
    diffs: comparisonDiffs,
  });

  // Best-effort: refresh items_master.tally_unit when the invoice PDF shows a UOM.
  let tallyUnitSync = null;
  try {
    tallyUnitSync = await updateMasterUnitsFromInvoicePdf(admin, { pdfText, orderLines });
  } catch {
    tallyUnitSync = null;
  }

  return {
    comparisonDiffs,
    comparisonCheckedAt: new Date().toISOString(),
    comparisonMatch: comparisonDiffs.length === 0,
    invoiceAmountExclVat,
    tallyUnitSync,
  };
}

// invoiceRef: order invoice meta (preferred, uses invoiceAttachmentId) or a legacy invoiceFilePath.
export async function compareStoredInvoiceWithOrder(admin, orderId, invoiceRef) {
  const buffer = await readOrderInvoiceFile(admin, invoiceRef);
  return compareInvoiceBufferWithOrder(admin, orderId, buffer);
}

export function attachComparisonToMeta(meta, comparison) {
  const invoiceAmountExclVat = Number(comparison?.invoiceAmountExclVat);
  return {
    ...meta,
    comparisonDiffs: comparison.comparisonDiffs,
    comparisonCheckedAt: comparison.comparisonCheckedAt,
    comparisonMatch: comparison.comparisonMatch,
    ...(Number.isFinite(invoiceAmountExclVat) && invoiceAmountExclVat > 0
      ? {
        invoiceAmountExclVat,
        invoiceAmountExtractedAt: comparison.comparisonCheckedAt || new Date().toISOString(),
      }
      : {}),
  };
}
