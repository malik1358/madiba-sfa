import { isCashSalesVoucher, isCashSalesVoucherType } from "./paymentBehavior.js";
import { getKsaDateString } from "./workdayActivity.js";

/** Cash customers are asked to pay within this many days. */
export const CASH_PAY_AGREED_DAYS = 3;

/** A cash receipt later than this many days after the cash invoice blocks the next cash order. */
export const CASH_RECEIPT_LATE_DAYS = 5;

const SETTLEMENT_DUST = 0.009;

function dateOnly(value) {
  const raw = String(value || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function dayGap(laterIso, earlierIso) {
  const later = dateOnly(laterIso);
  const earlier = dateOnly(earlierIso);
  if (!later || !earlier) return null;
  const laterMs = Date.parse(`${later}T00:00:00Z`);
  const earlierMs = Date.parse(`${earlier}T00:00:00Z`);
  if (!Number.isFinite(laterMs) || !Number.isFinite(earlierMs)) return null;
  return Math.round((laterMs - earlierMs) / 86400000);
}

function toAmount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isCashSettlementInvoice(invoice = {}) {
  if (invoice?.is_cash === true) return true;
  if (isCashSalesVoucherType(invoice?.voucher_type)) return true;
  return isCashSalesVoucher(invoice?.voucher_number);
}

function isIgnoredSettlementInvoice(invoice = {}) {
  if (invoice?.tally_only) return true;
  const source = String(invoice?.open_source || "").trim();
  if (source === "outstanding" || source === "outstanding_reversed") return true;
  const status = String(invoice?.status || "").trim().toLowerCase();
  return status === "reversed" || status === "tally";
}

function lastCashReceiptDate(invoice = {}) {
  let last = "";
  for (const row of Array.isArray(invoice?.settlements) ? invoice.settlements : []) {
    if (row?.is_payment) continue;
    if (!(toAmount(row?.amount) > SETTLEMENT_DUST)) continue;
    const receiptDate = dateOnly(row?.receipt_date);
    if (receiptDate && receiptDate > last) last = receiptDate;
  }
  return last;
}

function invoiceStillOpen(invoice = {}) {
  if (toAmount(invoice?.remaining) > SETTLEMENT_DUST) return true;
  const status = String(invoice?.status || "").trim().toLowerCase();
  return status === "open" || status === "partial";
}

function compareCashInvoicesNewestFirst(left, right) {
  const leftDate = dateOnly(left?.invoice_date);
  const rightDate = dateOnly(right?.invoice_date);
  if (leftDate !== rightDate) return rightDate.localeCompare(leftDate);
  return String(right?.voucher_number || "").localeCompare(String(left?.voucher_number || ""));
}

/**
 * Look at the latest cash invoice whose payment result is already known.
 * A later cash invoice paid within five days clears an older late payment.
 * An unpaid cash invoice older than five days is treated the same as a late receipt.
 */
export function evaluateLateCashOrderBlock({
  invoices = [],
  todayKsa = getKsaDateString(),
} = {}) {
  const today = dateOnly(todayKsa) || getKsaDateString();
  const cashInvoices = (Array.isArray(invoices) ? invoices : [])
    .filter((invoice) => !isIgnoredSettlementInvoice(invoice) && isCashSettlementInvoice(invoice))
    .sort(compareCashInvoicesNewestFirst);

  for (const invoice of cashInvoices) {
    const invoiceDate = dateOnly(invoice?.invoice_date);
    const voucherNumber = String(invoice?.voucher_number || "").trim();
    const receiptDate = lastCashReceiptDate(invoice);
    if (receiptDate) {
      const days = dayGap(receiptDate, invoiceDate);
      if (days != null && days > CASH_RECEIPT_LATE_DAYS) {
        return {
          blocked: true,
          reason: "late_receipt",
          voucherNumber,
          invoiceDate,
          receiptDate,
          days,
          agreedDays: CASH_PAY_AGREED_DAYS,
          lateAfterDays: CASH_RECEIPT_LATE_DAYS,
        };
      }
      return {
        blocked: false,
        reason: "paid_on_time",
        voucherNumber,
        invoiceDate,
        receiptDate,
        days,
        agreedDays: CASH_PAY_AGREED_DAYS,
        lateAfterDays: CASH_RECEIPT_LATE_DAYS,
      };
    }

    if (!invoiceStillOpen(invoice)) continue;

    const ageDays = dayGap(today, invoiceDate);
    if (ageDays != null && ageDays > CASH_RECEIPT_LATE_DAYS) {
      return {
        blocked: true,
        reason: "unpaid",
        voucherNumber,
        invoiceDate,
        receiptDate: "",
        days: ageDays,
        agreedDays: CASH_PAY_AGREED_DAYS,
        lateAfterDays: CASH_RECEIPT_LATE_DAYS,
      };
    }
  }

  return {
    blocked: false,
    reason: cashInvoices.length ? "no_late_cash" : "no_cash_invoice",
    voucherNumber: "",
    invoiceDate: "",
    receiptDate: "",
    days: null,
    agreedDays: CASH_PAY_AGREED_DAYS,
    lateAfterDays: CASH_RECEIPT_LATE_DAYS,
  };
}

export function isCashOrderBlockedByLatePayment(lateCashStatus, paymentType = "credit") {
  if (!lateCashStatus?.blocked) return false;
  return String(paymentType || "").trim().toLowerCase() === "cash";
}

export function canSaveLateCashQuotation({ lateCashStatus = null, paymentType = "credit" } = {}) {
  return isCashOrderBlockedByLatePayment(lateCashStatus, paymentType);
}

export function lateCashOrderBlockMessage(lateCashStatus = null, language = "en") {
  if (!lateCashStatus?.blocked) return "";
  const voucher = String(lateCashStatus.voucherNumber || "").trim() || "—";
  const invoiceDate = String(lateCashStatus.invoiceDate || "").trim() || "—";
  const days = Number(lateCashStatus.days);
  const dayLabel = Number.isFinite(days) ? String(days) : "—";
  const arabic = language === "ar";

  if (lateCashStatus.reason === "unpaid") {
    return arabic
      ? `هذا العميل لا يدفع النقد خلال ثلاثة أيام كما تم الاتفاق. فاتورة النقد ${voucher} بتاريخ ${invoiceDate} ما زالت غير مدفوعة بعد ${dayLabel} يوماً. في المرة السابقة سلّمنا البضاعة وتأخر الدفع أكثر من خمسة أيام. لا تعمل طلب نقد. الأفضل عمل عرض سعر نقدي، وأخذ النقد مقدماً، ثم الطلب من المكتب عمل الفاتورة للتسليم.`
      : `This customer is not paying cash within three days as agreed. Cash invoice ${voucher} dated ${invoiceDate} is still unpaid after ${dayLabel} days. Last time we delivered and the cash was delayed more than five days. Do not make a cash order. Make a cash quotation, take the cash first, then ask the back office to make the invoice for delivery.`;
  }

  const receiptDate = String(lateCashStatus.receiptDate || "").trim() || "—";
  return arabic
    ? `هذا العميل لا يدفع النقد خلال ثلاثة أيام كما تم الاتفاق. فاتورة النقد ${voucher} بتاريخ ${invoiceDate} تم استلام النقد لها في ${receiptDate} بعد ${dayLabel} يوماً. في المرة السابقة سلّمنا البضاعة وتأخر الدفع أكثر من خمسة أيام. لا تعمل طلب نقد. الأفضل عمل عرض سعر نقدي، وأخذ النقد مقدماً، ثم الطلب من المكتب عمل الفاتورة للتسليم.`
    : `This customer is not paying cash within three days as agreed. Cash invoice ${voucher} dated ${invoiceDate} was paid on ${receiptDate}, ${dayLabel} days later. Last time we delivered and the cash was delayed more than five days. Do not make a cash order. Make a cash quotation, take the cash first, then ask the back office to make the invoice for delivery.`;
}

export function lateCashQuotationHint(language = "en") {
  return language === "ar"
    ? "احفظ كعرض سعر نقدي، وخذ النقد أولاً، ثم اطلب من المكتب عمل الفاتورة للتسليم. لن يتم إنشاء طلب."
    : "Save as a cash quotation, take the cash first, then ask the back office to make the invoice for delivery. This will not create an order.";
}

export function lateCashHistoryPendingMessage(language = "en") {
  return language === "ar"
    ? "انتظر تحميل سجل دفع العميل قبل طلب النقد."
    : "Wait for the customer payment history before a cash order.";
}
