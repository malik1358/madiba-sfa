import {
  COMPANY_ADDRESS_LINES,
  COMPANY_ADDRESS_LINES_AR,
  COMPANY_NAME,
  COMPANY_NAME_AR,
} from "./companyLetterhead.js";
import { formatOrderSalesmanLabel } from "./orderSalesman.js";
import {
  formatMoneyAmount,
  formatOrderVatLabel,
  formatPdfDiscountDetail,
  normalizePaymentType,
  normalizePricingRegion,
  normalizePricingType,
  pricingRegionLabel,
  summarizePricedLines,
} from "./regionalPricing.js";
import { formatOrderPdfOrderNumberLabel, formatSalesOrderNumberForDisplay } from "./salesOrderNumber.js";
import { formatKsaDateTime } from "./workdayActivity.js";

const COLORS = {
  accent: [15, 76, 92],
  headerText: [255, 255, 255],
  bodyText: [20, 20, 20],
  muted: [74, 100, 107],
  zebra: [242, 248, 249],
  border: [164, 183, 188],
  summaryBg: [232, 241, 243],
};

const COPY = {
  titleEn: "QUOTATION",
  titleAr: "عرض سعر",
  quotationNoEn: "Quotation No.",
  quotationNoAr: "رقم العرض",
  dateEn: "Date",
  dateAr: "التاريخ",
  salesmanEn: "Salesman",
  salesmanAr: "رجل البيع",
  validUntilEn: "Valid until",
  validUntilAr: "صالح حتى",
  workingDaysEn: (days) => `${days} working day${days === 1 ? "" : "s"}`,
  workingDaysAr: (days) => `${days} أيام عمل`,
  paymentEn: "Payment",
  paymentAr: "الدفع",
  regionEn: "City",
  regionAr: "المدينة",
  pricingEn: "Pricing",
  pricingAr: "التسعير",
  statusEn: "Status",
  statusAr: "الحالة",
  customerEn: "Customer",
  customerAr: "العميل",
  itemsEn: "Items",
  itemsAr: "الأصناف",
  totalQtyEn: "Total Qty",
  totalQtyAr: "إجمالي الكمية",
  withoutVatEn: "Without VAT",
  withoutVatAr: "بدون الضريبة",
  afterVatEn: "After VAT",
  afterVatAr: "بعد الضريبة",
  codeEn: "Code",
  codeAr: "الرمز",
  itemEn: "Item",
  itemAr: "الصنف",
  qtyEn: "Qty",
  qtyAr: "الكمية",
  rateEn: "Rate",
  rateAr: "السعر",
  cashDiscEn: "Cash Disc",
  cashDiscAr: "خصم نقدي",
  valueDiscEn: "Value Disc",
  valueDiscAr: "خصم القيمة",
  schemeEn: "Scheme",
  schemeAr: "العرض",
  exclVatEn: "Excl. VAT",
  exclVatAr: "بدون الضريبة",
  inclVatEn: "Incl. VAT",
  inclVatAr: "شامل الضريبة",
  beforeDiscountEn: "Before discount",
  beforeDiscountAr: "قبل الخصم",
  cashDiscountEn: "Cash discount",
  cashDiscountAr: "الخصم النقدي",
  valueDiscountEn: "Value discount",
  valueDiscountAr: "خصم القيمة",
  schemeDiscountEn: "Scheme discount",
  schemeDiscountAr: "خصم العرض",
  amountWithoutVatEn: "Amount without VAT",
  amountWithoutVatAr: "المبلغ بدون ضريبة",
  amountAfterVatEn: "Amount after VAT",
  amountAfterVatAr: "المبلغ بعد الضريبة",
  noteVatEn: "Note: Item rates are exclusive of VAT. VAT is applied at 15% on the amount after discount.",
  noteVatAr: "ملاحظة: أسعار الأصناف غير شاملة ضريبة القيمة المضافة. تُحتسب الضريبة بنسبة 15% على المبلغ بعد الخصم.",
  noteCashEn: "Cash Disc is the cash payment discount on the price list.",
  noteCashAr: "الخصم النقدي هو خصم الدفع نقداً حسب قائمة الأسعار.",
  noteValueEn: "Value Disc applies when the item value exceeds 5,000 SAR.",
  noteValueAr: "خصم القيمة يُطبق عندما تتجاوز قيمة الصنف 5,000 ريال.",
  noteSchemeEn: "Scheme is the mix-carton offer on that line.",
  noteSchemeAr: "العرض هو عرض الكرتون المختلط على ذلك السطر.",
  notePreviousEn: "Bold item rows were supplied to this customer before.",
  notePreviousAr: "الأصناف المكتوبة بخط عريض سبق توريدها لهذا العميل.",
  continuedEn: "Continued",
  continuedAr: "تابع",
};

const CREDIT_REMARK_AR = {
  "Cash order — credit approval not required.": "طلب نقدي — لا يلزم اعتماد ائتماني.",
  "Credit control: Approval required — outstanding over 60 days.":
    "رقابة الائتمان: يلزم الاعتماد — توجد مستحقات أقدم من 60 يوماً.",
  "Credit control: Approval required — order plus outstanding exceeds 10,000 and credit application is expired.":
    "رقابة الائتمان: يلزم الاعتماد — قيمة الطلب مع المستحقات تتجاوز 10,000 وطلب الائتمان منتهٍ.",
  "Credit control: Approval required — order plus outstanding exceeds 10,000 and credit application is missing.":
    "رقابة الائتمان: يلزم الاعتماد — قيمة الطلب مع المستحقات تتجاوز 10,000 وطلب الائتمان غير موجود.",
  "Credit control: Approval not required.": "رقابة الائتمان: لا يلزم الاعتماد.",
};

function setColor(doc, method, rgb) {
  if (typeof doc?.[method] === "function") doc[method](...rgb);
}

function setText(doc, rgb) {
  if (typeof doc?.setTextColor === "function") doc.setTextColor(...rgb);
}

function formatQty(value) {
  return Number(value || 0).toLocaleString("en-SA", { maximumFractionDigits: 0 });
}

function measureWidth(doc, text) {
  const value = String(text ?? "");
  if (typeof doc.getTextWidth === "function") {
    const width = Number(doc.getTextWidth(value));
    if (Number.isFinite(width) && width > 0) return width;
  }
  const fontSize = typeof doc.getFontSize === "function" ? Number(doc.getFontSize()) : 8;
  return value.length * Math.max(4, fontSize * 0.5);
}

function hardWrapPdfText(doc, text, maxWidth) {
  const remainingLimit = Math.max(8, Number(maxWidth || 0));
  let remaining = String(text ?? "");
  const lines = [];
  while (remaining) {
    if (measureWidth(doc, remaining) <= remainingLimit) {
      lines.push(remaining);
      break;
    }
    let lo = 1;
    let hi = remaining.length;
    let fit = 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (measureWidth(doc, remaining.slice(0, mid)) <= remainingLimit) {
        fit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const slice = remaining.slice(0, fit);
    const breakAt = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("_"), slice.lastIndexOf("-"));
    const take = breakAt >= 8 ? breakAt + 1 : fit;
    lines.push(remaining.slice(0, take).trimEnd());
    remaining = remaining.slice(take).trimStart();
  }
  return lines.length ? lines : [""];
}

function wrapCellLines(doc, text, width) {
  const maxWidth = Math.max(8, Number(width || 0) - 10);
  const lines = [];
  String(text ?? "").split(/\n/).forEach((part) => {
    hardWrapPdfText(doc, part, maxWidth).forEach((line) => lines.push(line));
  });
  return lines.length ? lines : [""];
}

function bilingualPayment(paymentType) {
  const value = normalizePaymentType(paymentType);
  if (value === "cash") return { en: "CASH", ar: "نقدي" };
  return { en: "CREDIT", ar: "آجل" };
}

function bilingualRegion(region) {
  const key = normalizePricingRegion(region);
  const en = pricingRegionLabel(key);
  if (key === "dammam") return { en, ar: "الدمام" };
  if (key === "jeddah") return { en, ar: "جدة" };
  return { en, ar: "الرياض" };
}

function bilingualPricing(pricingType) {
  const value = normalizePricingType(pricingType);
  if (value === "retail") return { en: "RETAIL", ar: "تجزئة" };
  return { en: "WHOLESALE", ar: "جملة" };
}

function bilingualStatus(statusLabel) {
  const en = String(statusLabel || "SUBMITTED").trim() || "SUBMITTED";
  const key = en.toLowerCase();
  if (key === "submitted") return { en, ar: "مقدم" };
  if (key === "draft") return { en, ar: "مسودة" };
  if (key.includes("quotation")) return { en, ar: "عرض سعر" };
  return { en, ar: en };
}

function creditRemarkArabic(remark) {
  const text = String(remark || "").trim();
  if (!text) return "";
  return CREDIT_REMARK_AR[text] || "رقابة الائتمان";
}

function drawAligned(doc, text, x, y, align = "left") {
  const opts = align === "left" ? undefined : { align };
  doc.text(String(text ?? ""), x, y, opts);
}

export function renderOrderQuotationPdfDocument(doc, snapshot, {
  orderLines = [],
  pdfTotals = null,
  subtotal = 0,
  vatAmount = 0,
  totalWithVat = 0,
  vatLabel = "VAT 15%",
  discountVisibility = { cash: false, value: false, scheme: false },
  hasPreviouslySuppliedLines = false,
} = {}) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const marginTop = 28;
  const contentWidth = pageWidth - marginX * 2;
  const leftX = marginX + 12;
  const rightX = marginX + contentWidth - 12;
  const bottomMargin = 36;
  const totals = pdfTotals || summarizePricedLines(orderLines);
  const vatLabelAr = formatOrderVatLabel(totals, { language: "ar" });
  const orderNumber = formatSalesOrderNumberForDisplay(snapshot) || "";
  const quotationNumberLabel = formatOrderPdfOrderNumberLabel({
    ...snapshot,
    documentKind: "quotation",
  });
  const payment = bilingualPayment(snapshot?.paymentType);
  const region = bilingualRegion(snapshot?.pricingRegion);
  const pricing = bilingualPricing(snapshot?.pricingType);
  const status = bilingualStatus(snapshot?.statusLabel);
  const quotationValidUntil = String(snapshot?.quotationValidUntil || "").trim();
  const quotationWorkingDays = Number(snapshot?.quotationWorkingDays);
  const validityEn = quotationValidUntil
    ? `${COPY.validUntilEn} ${quotationValidUntil}${
      Number.isFinite(quotationWorkingDays) && quotationWorkingDays > 0
        ? ` (${COPY.workingDaysEn(quotationWorkingDays)})`
        : ""
    }`
    : "";
  const validityAr = quotationValidUntil
    ? `${COPY.validUntilAr} ${quotationValidUntil}${
      Number.isFinite(quotationWorkingDays) && quotationWorkingDays > 0
        ? ` (${COPY.workingDaysAr(quotationWorkingDays)})`
        : ""
    }`
    : "";

  const columns = [
    { key: "item_code", labelEn: COPY.codeEn, labelAr: COPY.codeAr, width: 50, align: "left" },
    { key: "item_name", labelEn: COPY.itemEn, labelAr: COPY.itemAr, width: 0, align: "left" },
    { key: "quantity", labelEn: COPY.qtyEn, labelAr: COPY.qtyAr, width: 34, align: "right" },
    { key: "rate", labelEn: COPY.rateEn, labelAr: COPY.rateAr, width: 48, align: "right" },
    ...(discountVisibility.cash ? [{ key: "cashDiscount", labelEn: COPY.cashDiscEn, labelAr: COPY.cashDiscAr, width: 52, align: "right" }] : []),
    ...(discountVisibility.value ? [{ key: "valueDiscount", labelEn: COPY.valueDiscEn, labelAr: COPY.valueDiscAr, width: 52, align: "right" }] : []),
    ...(discountVisibility.scheme ? [{ key: "schemeDiscount", labelEn: COPY.schemeEn, labelAr: COPY.schemeAr, width: 46, align: "right" }] : []),
    { key: "exclVat", labelEn: COPY.exclVatEn, labelAr: COPY.exclVatAr, width: 58, align: "right" },
    { key: "vat", labelEn: vatLabel, labelAr: vatLabelAr, width: 50, align: "right" },
    { key: "inclVat", labelEn: COPY.inclVatEn, labelAr: COPY.inclVatAr, width: 58, align: "right" },
  ];
  const reservedWidth = columns.reduce((sum, column) => sum + (column.key === "item_name" ? 0 : column.width), 0);
  const itemColumn = columns.find((column) => column.key === "item_name");
  itemColumn.width = Math.max(70, contentWidth - reservedWidth);

  function drawCellText(text, x, y, width, align = "left") {
    const value = String(text ?? "");
    const maxWidth = Math.max(8, Number(width || 0) - 10);
    if (align === "right") {
      doc.text(value, x + width - 5, y, { align: "right", maxWidth });
      return;
    }
    doc.text(value, x + 5, y, { maxWidth });
  }

  function drawContinuationHeader() {
    setColor(doc, "setDrawColor", COLORS.accent);
    doc.setLineWidth(1);
    doc.roundedRect(marginX, marginTop, contentWidth, 36, 4, 4);
    doc.setFont(undefined, "bold");
    doc.setFontSize(10);
    setText(doc, COLORS.accent);
    drawAligned(doc, COMPANY_NAME, leftX, marginTop + 15);
    drawAligned(doc, COMPANY_NAME_AR, rightX, marginTop + 15, "right");
    doc.setFont(undefined, "normal");
    doc.setFontSize(8);
    setText(doc, COLORS.bodyText);
    drawAligned(doc, `${COPY.titleEn}  ${quotationNumberLabel}  ·  ${COPY.continuedEn}`, leftX, marginTop + 28);
    drawAligned(doc, `${COPY.titleAr}  ${COPY.quotationNoAr} ${orderNumber}  ·  ${COPY.continuedAr}`, rightX, marginTop + 28, "right");
    return marginTop + 46;
  }

  function drawTableHeader(startY) {
    let colX = marginX;
    setColor(doc, "setFillColor", COLORS.accent);
    setColor(doc, "setDrawColor", COLORS.accent);
    doc.rect(marginX, startY, contentWidth, 30, "F");
    doc.setFont(undefined, "bold");
    doc.setFontSize(7);
    setText(doc, COLORS.headerText);
    columns.forEach((column) => {
      doc.rect(colX, startY, column.width, 30);
      drawCellText(column.labelEn, colX, startY + 12, column.width, column.align);
      drawCellText(column.labelAr, colX, startY + 23, column.width, column.align);
      colX += column.width;
    });
    doc.setFont(undefined, "normal");
    setText(doc, COLORS.bodyText);
    setColor(doc, "setDrawColor", COLORS.border);
    return startY + 30;
  }

  let y = marginTop;
  setColor(doc, "setDrawColor", COLORS.accent);
  doc.setLineWidth(1.2);

  doc.setFont(undefined, "bold");
  doc.setFontSize(13);
  setText(doc, COLORS.accent);
  drawAligned(doc, COMPANY_NAME, leftX, y + 16);
  drawAligned(doc, COMPANY_NAME_AR, rightX, y + 16, "right");

  doc.setFont(undefined, "normal");
  doc.setFontSize(8);
  setText(doc, COLORS.bodyText);
  COMPANY_ADDRESS_LINES.forEach((line, index) => {
    drawAligned(doc, line, leftX, y + 30 + index * 10);
  });
  COMPANY_ADDRESS_LINES_AR.forEach((line, index) => {
    drawAligned(doc, line, rightX, y + 30 + index * 10, "right");
  });

  const letterheadBottom = y + 30 + COMPANY_ADDRESS_LINES.length * 10 + 6;
  if (typeof doc.line === "function") {
    doc.line(marginX + 12, letterheadBottom, marginX + contentWidth - 12, letterheadBottom);
  }

  doc.setFont(undefined, "bold");
  doc.setFontSize(14);
  setText(doc, COLORS.accent);
  drawAligned(doc, COPY.titleEn, leftX, letterheadBottom + 18);
  drawAligned(doc, COPY.titleAr, rightX, letterheadBottom + 18, "right");

  doc.setFontSize(11);
  setText(doc, COLORS.bodyText);
  drawAligned(doc, quotationNumberLabel, leftX, letterheadBottom + 34);
  drawAligned(doc, `${COPY.quotationNoAr} ${orderNumber}`, rightX, letterheadBottom + 34, "right");

  doc.setFont(undefined, "normal");
  doc.setFontSize(8);
  const metaRows = [
    [`${COPY.dateEn}: ${formatKsaDateTime(snapshot?.savedAtIso)}`, `${COPY.dateAr}: ${formatKsaDateTime(snapshot?.savedAtIso)}`],
    [`${COPY.salesmanEn}: ${formatOrderSalesmanLabel(snapshot)}`, `${COPY.salesmanAr}: ${formatOrderSalesmanLabel(snapshot)}`],
    ...(validityEn ? [[validityEn, validityAr]] : []),
    [`${COPY.paymentEn}: ${payment.en}`, `${COPY.paymentAr}: ${payment.ar}`],
    [`${COPY.regionEn}: ${region.en}`, `${COPY.regionAr}: ${region.ar}`],
    [`${COPY.pricingEn}: ${pricing.en}`, `${COPY.pricingAr}: ${pricing.ar}`],
    [`${COPY.statusEn}: ${status.en}`, `${COPY.statusAr}: ${status.ar}`],
  ];
  metaRows.forEach((row, index) => {
    const rowY = letterheadBottom + 50 + index * 11;
    if (index === 2 && validityEn) {
      doc.setFont(undefined, "bold");
    } else {
      doc.setFont(undefined, "normal");
    }
    drawAligned(doc, row[0], leftX, rowY);
    drawAligned(doc, row[1], rightX, rowY, "right");
  });
  doc.setFont(undefined, "normal");

  const headerBoxHeight = letterheadBottom + 50 + metaRows.length * 11 + 8 - marginTop;
  doc.roundedRect(marginX, marginTop, contentWidth, headerBoxHeight, 5, 5);

  y = marginTop + headerBoxHeight + 10;
  doc.roundedRect(marginX, y, contentWidth, 42, 4, 4);
  doc.setFont(undefined, "bold");
  doc.setFontSize(9);
  setText(doc, COLORS.accent);
  drawAligned(doc, COPY.customerEn, leftX, y + 14);
  drawAligned(doc, COPY.customerAr, rightX, y + 14, "right");
  doc.setFont(undefined, "normal");
  setText(doc, COLORS.bodyText);
  const customerCode = String(snapshot?.customerCode || "").trim();
  const customerName = String(snapshot?.customerName || "").trim();
  const customerText = customerName ? `${customerCode} - ${customerName}` : customerCode;
  const customerLines = typeof doc.splitTextToSize === "function"
    ? doc.splitTextToSize(customerText, contentWidth - 24)
    : [customerText];
  const customerLine1 = Array.isArray(customerLines) ? customerLines[0] : customerText;
  const customerLine2 = Array.isArray(customerLines) && customerLines.length > 1 ? customerLines[1] : "";
  drawAligned(doc, customerLine1, leftX, y + 28);
  if (customerLine2) drawAligned(doc, customerLine2, leftX, y + 38);

  y += 52;
  const summaryCols = [
    { en: COPY.itemsEn, ar: COPY.itemsAr, value: String(snapshot?.itemCount ?? orderLines.length) },
    { en: COPY.totalQtyEn, ar: COPY.totalQtyAr, value: formatQty(snapshot?.totalQuantity) },
    { en: COPY.withoutVatEn, ar: COPY.withoutVatAr, value: formatMoneyAmount(subtotal) },
    { en: vatLabel, ar: vatLabelAr, value: formatMoneyAmount(vatAmount) },
    { en: COPY.afterVatEn, ar: COPY.afterVatAr, value: formatMoneyAmount(totalWithVat) },
  ];
  const summaryColWidth = contentWidth / summaryCols.length;
  setColor(doc, "setFillColor", COLORS.summaryBg);
  if (typeof doc.roundedRect === "function") {
    doc.roundedRect(marginX, y, contentWidth, 44, 4, 4, "FD");
  }
  summaryCols.forEach((col, index) => {
    const colX = marginX + index * summaryColWidth;
    doc.setFont(undefined, "bold");
    doc.setFontSize(8);
    setText(doc, COLORS.accent);
    drawAligned(doc, col.en, colX + 8, y + 13);
    drawAligned(doc, col.ar, colX + 8, y + 24);
    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    setText(doc, COLORS.bodyText);
    drawAligned(doc, col.value, colX + 8, y + 37);
  });

  y = drawTableHeader(y + 54);
  doc.setFontSize(8);

  orderLines.forEach((line, rowIndex) => {
    const previouslySupplied = Boolean(line?.previouslySupplied);
    const rowValues = {
      item_code: String(line.item_code || "-"),
      item_name: String(line.item_name || "-"),
      quantity: String(line.quantity),
      rate: formatMoneyAmount(line.wholesaleRate || line.rate),
      cashDiscount: formatPdfDiscountDetail(line.cashDiscount, line.cashApplied, line.cashDiscountAmount),
      valueDiscount: formatPdfDiscountDetail(line.valueDiscount, line.valueApplied, line.valueDiscountAmount),
      schemeDiscount: Number(line.schemeDiscountAmount || 0) > 0
        ? formatMoneyAmount(line.schemeDiscountAmount)
        : "—",
      exclVat: formatMoneyAmount(line.lineValue || line.lineTotal),
      vat: formatMoneyAmount(line.vatAmount),
      inclVat: formatMoneyAmount(line.lineTotalInclVat),
    };

    const wrappedByKey = {};
    let maxLines = 1;
    columns.forEach((column) => {
      const wrapped = wrapCellLines(doc, rowValues[column.key], column.width);
      wrappedByKey[column.key] = wrapped;
      maxLines = Math.max(maxLines, wrapped.length);
    });
    const rowHeight = Math.max(22, maxLines * 10 + 8);

    if (y + rowHeight > pageHeight - bottomMargin) {
      doc.addPage();
      y = drawTableHeader(drawContinuationHeader());
      doc.setFontSize(8);
    }

    if (rowIndex % 2 === 1) {
      setColor(doc, "setFillColor", COLORS.zebra);
      doc.rect(marginX, y, contentWidth, rowHeight, "F");
    }
    doc.setFont(undefined, previouslySupplied ? "bold" : "normal");
    setColor(doc, "setDrawColor", COLORS.border);
    let colX = marginX;
    columns.forEach((column) => {
      doc.rect(colX, y, column.width, rowHeight);
      wrappedByKey[column.key].forEach((cellLine, index) => {
        drawCellText(cellLine, colX, y + 13 + index * 10, column.width, column.align);
      });
      colX += column.width;
    });
    doc.setFont(undefined, "normal");
    y += rowHeight;
  });

  const hasAnyDiscount = discountVisibility.cash || discountVisibility.value || discountVisibility.scheme;
  const summaryRows = [
    ...(hasAnyDiscount ? [[COPY.beforeDiscountEn, COPY.beforeDiscountAr, formatMoneyAmount(totals.wholesaleTotal)]] : []),
    ...(discountVisibility.cash ? [[COPY.cashDiscountEn, COPY.cashDiscountAr, formatMoneyAmount(totals.cashDiscountTotal)]] : []),
    ...(discountVisibility.value ? [[COPY.valueDiscountEn, COPY.valueDiscountAr, formatMoneyAmount(totals.valueDiscountTotal)]] : []),
    ...(discountVisibility.scheme ? [[COPY.schemeDiscountEn, COPY.schemeDiscountAr, formatMoneyAmount(totals.schemeDiscountTotal)]] : []),
    [COPY.amountWithoutVatEn, COPY.amountWithoutVatAr, formatMoneyAmount(subtotal)],
    [vatLabel, vatLabelAr, formatMoneyAmount(vatAmount)],
  ];
  const summaryBoxWidth = 292;
  const summaryRowStride = 22;
  const summaryBoxHeight = 20 + summaryRows.length * summaryRowStride + 40;
  const summaryX = pageWidth - marginX - summaryBoxWidth;

  function ensureSpace(requiredHeight) {
    if (y + requiredHeight > pageHeight - bottomMargin) {
      doc.addPage();
      y = drawContinuationHeader();
    }
  }

  y += 14;
  ensureSpace(summaryBoxHeight + 8);
  setColor(doc, "setDrawColor", COLORS.accent);
  setColor(doc, "setFillColor", COLORS.summaryBg);
  doc.roundedRect(summaryX, y, summaryBoxWidth, summaryBoxHeight, 4, 4, "FD");
  doc.setFont(undefined, "normal");
  doc.setFontSize(8);
  setText(doc, COLORS.bodyText);
  summaryRows.forEach((row, index) => {
    const rowY = y + 16 + index * summaryRowStride;
    drawAligned(doc, row[0], summaryX + 10, rowY);
    drawAligned(doc, row[2], summaryX + summaryBoxWidth - 10, rowY, "right");
    doc.setFontSize(7);
    setText(doc, COLORS.muted);
    drawAligned(doc, row[1], summaryX + 10, rowY + 10);
    doc.setFontSize(8);
    setText(doc, COLORS.bodyText);
  });
  doc.setFont(undefined, "bold");
  doc.setFontSize(10);
  setText(doc, COLORS.accent);
  const totalY = y + 18 + summaryRows.length * summaryRowStride + 8;
  drawAligned(doc, COPY.amountAfterVatEn, summaryX + 10, totalY);
  drawAligned(doc, formatMoneyAmount(totalWithVat), summaryX + summaryBoxWidth - 10, totalY, "right");
  doc.setFont(undefined, "normal");
  doc.setFontSize(8);
  setText(doc, COLORS.muted);
  drawAligned(doc, COPY.amountAfterVatAr, summaryX + 10, totalY + 12);
  setText(doc, COLORS.bodyText);

  y += summaryBoxHeight + 16;

  const creditRemark = String(snapshot?.creditApprovalRemark || "").trim();
  if (creditRemark) {
    const creditAr = creditRemarkArabic(creditRemark);
    ensureSpace(28);
    doc.setFont(undefined, "bold");
    doc.setFontSize(9);
    drawAligned(doc, creditRemark, marginX, y);
    y += 12;
    doc.setFont(undefined, "normal");
    drawAligned(doc, creditAr, rightX, y, "right");
    y += 16;
  }

  const notes = [
    [COPY.noteVatEn, COPY.noteVatAr],
    ...(hasPreviouslySuppliedLines ? [[COPY.notePreviousEn, COPY.notePreviousAr]] : []),
    ...(discountVisibility.cash ? [[COPY.noteCashEn, COPY.noteCashAr]] : []),
    ...(discountVisibility.value ? [[COPY.noteValueEn, COPY.noteValueAr]] : []),
    ...(discountVisibility.scheme ? [[COPY.noteSchemeEn, COPY.noteSchemeAr]] : []),
  ];
  notes.forEach((note) => {
    const enLines = typeof doc.splitTextToSize === "function"
      ? doc.splitTextToSize(note[0], contentWidth)
      : [note[0]];
    const arLines = typeof doc.splitTextToSize === "function"
      ? doc.splitTextToSize(note[1], contentWidth)
      : [note[1]];
    const blockHeight = (enLines.length + arLines.length) * 10 + 6;
    ensureSpace(blockHeight);
    doc.setFont(undefined, "normal");
    doc.setFontSize(8);
    setText(doc, COLORS.muted);
    enLines.forEach((line) => {
      drawAligned(doc, line, marginX, y);
      y += 10;
    });
    arLines.forEach((line) => {
      drawAligned(doc, line, rightX, y, "right");
      y += 10;
    });
    y += 4;
  });

  return doc;
}
