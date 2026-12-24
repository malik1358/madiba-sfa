import { formatAvgDaysToPayWhatsappLines } from "./avgDaysWhatsapp.js";
import {
  COMPANY_ADDRESS_LINES,
  COMPANY_NAME,
  COMPANY_NAME_AR,
  COMPANY_VAT_NUMBER,
} from "./companyLetterhead.js";
import {
  appendWorkingHoursAndDayActivityLines,
  DAY_ACTIVITY_WHATSAPP_LABELS_AR,
  formatDayActivityWhatsappLines,
} from "./dayActivityWhatsapp.js";
import { formatSalesOrderNumberForDisplay } from "./salesOrderNumber.js";
import {
  formatVisitDistanceWhatsappLines,
  formatVisitGpsWhatsappLines,
} from "./visitDistanceWhatsapp.js";
import { formatOrderVatLabel, normalizePricingType, VAT_RATE } from "./regionalPricing.js";
import { formatOrderSalesmanLabel } from "./orderSalesman.js";
import { formatKsaDateTime } from "./workdayActivity.js";
import { formatWorkingHoursWhatsappLines } from "./workingHoursWhatsapp.js";

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function buildOrderWhatsappSummary(snapshot, language = "en", options = {}) {
  const isAr = language === "ar";
  const isQuotation = String(snapshot?.documentKind || "").trim().toLowerCase() === "quotation"
    || Boolean(String(snapshot?.quotationValidUntil || "").trim());
  if (isQuotation && !options.quotationSingleLanguage) {
    return [
      COMPANY_NAME,
      COMPANY_NAME_AR,
      ...COMPANY_ADDRESS_LINES,
      `VAT No. / الرقم الضريبي: ${COMPANY_VAT_NUMBER}`,
      "",
      buildOrderWhatsappSummary(snapshot, "en", { ...options, quotationSingleLanguage: true }),
      "",
      "────────",
      "",
      buildOrderWhatsappSummary(snapshot, "ar", {
        ...options,
        quotationSingleLanguage: true,
        omitFieldExtras: true,
      }),
    ].join("\n");
  }
  const totals = snapshot.totals || {};
  const subtotal = Number(totals.amountExclVat || snapshot.grandTotal || 0);
  const vatAmount = Number.isFinite(Number(totals.vatAmount))
    ? Number(totals.vatAmount)
    : subtotal * VAT_RATE;
  const totalWithVat = Number.isFinite(Number(totals.amountInclVat))
    ? Number(totals.amountInclVat)
    : subtotal + vatAmount;
  const vatLabel = formatOrderVatLabel(
    Number.isFinite(Number(totals.vatAmount)) ? totals : { amountExclVat: subtotal, vatAmount },
    { language }
  );
  const labels = {
    title: isQuotation
      ? (isAr ? "عرض سعر" : "Quotation")
      : (isAr ? "طلب مبيعات" : "Sales order"),
    orderId: isQuotation
      ? (isAr ? "رقم العرض" : "Quotation #")
      : (isAr ? "رقم الطلب" : "Order #"),
    customer: isAr ? "العميل" : "Customer",
    code: isAr ? "الرمز" : "Code",
    salesman: isAr ? "رجل البيع" : "Salesman",
    visitDateTime: isAr ? "تاريخ ووقت الزيارة" : "Visit date/time",
    validUntil: isAr ? "صالح حتى" : "Valid until",
    workingHours: isAr ? "الوقت في الميدان" : "Time on field",
    status: isAr ? "الحالة" : "Status",
    payment: isAr ? "الدفع" : "Payment",
    region: isAr ? "المنطقة" : "Region",
    pricingType: isAr ? "نوع التسعير" : "Pricing type",
    items: isAr ? "عدد الأصناف" : "Items",
    totalQty: isAr ? "إجمالي الكمية" : "Total qty",
    cashDiscount: isAr ? "خصم نقدي" : "Cash discount",
    valueDiscount: isAr ? "خصم القيمة" : "Value discount",
    schemeDiscount: isAr ? "خصم العرض" : "Scheme discount",
    subtotal: isAr ? "المبلغ بدون ضريبة" : "Amount without VAT",
    vat: vatLabel,
    totalInclVat: isAr ? "المبلغ بعد الضريبة" : "Amount after VAT",
    pdfAttached: isAr ? "ملف PDF مرفق." : "PDF attached.",
    avgDaysToPay: isAr ? "متوسط أيام الدفع" : "Avg days to pay",
    avgDaysToPay6mLabel: isAr ? "متوسط 6 أشهر" : "6-month avg",
    ...(isAr ? DAY_ACTIVITY_WHATSAPP_LABELS_AR : {}),
  };

  const cashDiscount = Number(totals.cashDiscountTotal || 0);
  const valueDiscount = Number(totals.valueDiscountTotal || 0);
  const schemeDiscount = Number(totals.schemeDiscountTotal || 0);
  const paymentBehavior = options.analytics?.paymentBehavior
    || snapshot.paymentBehavior
    || null;
  const avgDaysToPay = paymentBehavior
    ? {
      avgDaysToPay: paymentBehavior.avgDaysToPay ?? null,
      avgDaysToPay6m: paymentBehavior.avgDaysToPay6m ?? null,
    }
    : (snapshot.avgDaysToPay ?? null);

  const quotationValidUntil = String(snapshot?.quotationValidUntil || "").trim();
  const quotationWorkingDays = Number(snapshot?.quotationWorkingDays);
  const validityLine = isQuotation && quotationValidUntil
    ? `${labels.validUntil}: ${quotationValidUntil}${
      Number.isFinite(quotationWorkingDays) && quotationWorkingDays > 0
        ? (isAr
          ? ` (${quotationWorkingDays} أيام عمل)`
          : ` (${quotationWorkingDays} working day${quotationWorkingDays === 1 ? "" : "s"})`)
        : ""
    }`
    : "";

  const lines = [
    labels.title,
    `${labels.orderId}: ${formatSalesOrderNumberForDisplay(snapshot) || "—"}`,
    `${labels.customer}: ${snapshot.customerName || snapshot.customerCode || "-"}`,
    `${labels.code}: ${snapshot.customerCode || "-"}`,
    `${labels.salesman}: ${formatOrderSalesmanLabel(snapshot)}`,
    `${labels.visitDateTime}: ${formatKsaDateTime(snapshot.savedAtIso || new Date().toISOString())}`,
    ...(validityLine ? [validityLine] : []),
    `${labels.status}: ${snapshot.statusLabel || "-"}`,
    `${labels.payment}: ${String(snapshot.paymentType || "credit").toUpperCase()}`,
    `${labels.region}: ${snapshot.pricingRegion || "riyadh"}`,
    `${labels.pricingType}: ${normalizePricingType(snapshot.pricingType).toUpperCase()}`,
    `${labels.items}: ${snapshot.itemCount || 0}`,
    `${labels.totalQty}: ${Number(snapshot.totalQuantity || 0)}`,
    `${labels.cashDiscount}: ${formatMoney(cashDiscount)}`,
    `${labels.valueDiscount}: ${formatMoney(valueDiscount)}`,
    `${labels.schemeDiscount}: ${formatMoney(schemeDiscount)}`,
    `${labels.subtotal}: ${formatMoney(subtotal)}`,
    `${labels.vat}: ${formatMoney(vatAmount)}`,
    `${labels.totalInclVat}: ${formatMoney(totalWithVat)}`,
    labels.pdfAttached,
  ];

  if (!options.omitFieldExtras) {
    lines.push(
      ...formatAvgDaysToPayWhatsappLines(avgDaysToPay, labels),
      ...formatVisitDistanceWhatsappLines(snapshot.visitDistance),
    );
    // Time on field sits above the day totals block near the end of the share.
    appendWorkingHoursAndDayActivityLines(
      lines,
      formatWorkingHoursWhatsappLines(
        options.workingHours ?? snapshot.workingHours ?? null,
        { workingHours: labels.workingHours },
      ),
      formatDayActivityWhatsappLines(
        options.dayActivity ?? snapshot.dayActivity ?? null,
        isAr ? DAY_ACTIVITY_WHATSAPP_LABELS_AR : undefined,
      ),
    );
    // GPS Maps URL last so a collapsed Android share cannot swallow later fields.
    lines.push(...formatVisitGpsWhatsappLines(snapshot.visitDistance));
  }

  return lines.join("\n");
}
