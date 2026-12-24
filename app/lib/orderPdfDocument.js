import { getRelatedItemCodes, lookupPositiveRate, normalizeItemCode } from "./itemCodeAliases.js";
import { addPdfBuildFooter } from "./buildInfo.js";
import { appendCreditControlRemarkToPdf } from "./creditApproval.js";
import { appendMonthlyPerformanceToPdf } from "./orderPdfMonthlyPerformance.js";
import { appendPaymentSettlementToPdf } from "./orderPdfPaymentSettlement.js";
import {
  buildOutstandingPdfBucketRows,
  resolveMachineOpenOutstandingForDisplay,
  sortBucketLabels,
  syncOutstandingCustomerFromInvoices,
  toNumber as parseOutstandingNumber,
} from "./outstanding.js";
import {
  buildPaymentBehavior,
  buildPaymentSettlementLedger,
  formatAvgDaysDualLine,
} from "./paymentBehavior.js";
import {
  DEFAULT_PAYMENT_TYPE,
  DEFAULT_PRICING_REGION,
  VAT_RATE,
  formatOrderVatLabel,
  formatPdfDiscountDetail,
  formatMoneyAmount,
  getPricedOrderLine,
  lookupDiscountRate,
  lookupValueDiscountSlabs,
  normalizePaymentType,
  normalizePricingRegion,
  normalizePricingType,
  pricingRegionLabel,
  orderPriceMapFor,
  summarizePricedLines,
  vatAmountFromExcl,
  vatRateForProduct,
} from "./regionalPricing.js";
import { evaluateOrderSchemes, lookupSchemeApplication } from "./orderSchemes.js";
import { loadPricePayload } from "./pricePayload.js";
import { buildSettlementCustomerHistoryUrl } from "./customerHistoryApi.js";
import { PRICE_CACHE_KEY } from "./priceApiConfig.js";
import {
  formatOrderPdfOrderNumberLabel,
  formatSalesOrderNumber,
  salesOrderNumberNeedsLiveLookup,
} from "./salesOrderNumber.js";
import { sortSalesOrderItemsByPunchOrder } from "./salesOrderItems.js";
import { formatOrderSalesmanLabel } from "./orderSalesman.js";
import { isQueuedPendingOrderId } from "./queuedSalesOrders.js";
import {
  isPlaceholderProspectName,
  parseOfflineProspectIdFromCustomerCode,
  parseProspectIdFromCustomerCode,
} from "./prospects.js";
import { installArabicPdfText, registerArabicPdfFont } from "./pdfArabicText.js";
import { renderOrderQuotationPdfDocument } from "./orderQuotationPdf.js";
import { formatKsaDateTime, getKsaDateString } from "./workdayActivity.js";

export const ORDER_PDF_OUTSTANDING_API = "/api/outstanding";
export const ORDER_PDF_CUSTOMER_HISTORY_API = "/api/customer-history";
export const ORDER_PDF_SALES_ORDER_API = "/api/sales-orders";
export const ORDER_PDF_PROSPECTS_API = "/api/prospects";
export const ORDER_PDF_PENDING_TALLY_RECEIPTS_API = "/api/customer-pending-tally-receipts";

function formatHistoryMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatQty(value) {
  return Number(value || 0).toLocaleString("en-SA", { maximumFractionDigits: 0 });
}

function formatReceivableMoney(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function toAmount(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function lineHasCashDiscount(line) {
  return toAmount(line?.cashDiscountAmount) > 0;
}

function lineHasValueDiscount(line) {
  return toAmount(line?.valueDiscountAmount) > 0;
}

function lineHasSchemeDiscount(line) {
  return toAmount(line?.schemeDiscountAmount) > 0;
}

export function resolveOrderPdfDiscountVisibility(lines = [], totals = {}) {
  const rows = Array.isArray(lines) ? lines : [];
  return {
    cash: rows.some(lineHasCashDiscount) || toAmount(totals.cashDiscountTotal) > 0,
    value: rows.some(lineHasValueDiscount) || toAmount(totals.valueDiscountTotal) > 0,
    scheme: rows.some(lineHasSchemeDiscount) || toAmount(totals.schemeDiscountTotal) > 0,
  };
}

export function isPositiveSalesPurchase(row) {
  if (Number(row?.sales_amount || 0) > 0) return true;
  if (Number(row?.line_value || 0) > 0) return true;
  if (Number(row?.amount || 0) > 0) return true;
  const quantity = Number(row?.quantity);
  return Number.isFinite(quantity) && quantity > 0;
}

function orderPdfCutoffDate(value) {
  if (!value) return null;
  const asDate = value instanceof Date ? value : new Date(value);
  if (Number.isFinite(asDate.getTime())) return getKsaDateString(asDate);
  const text = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

export function collectPreviouslySuppliedItemCodes(transactions = [], { beforeDate = null } = {}) {
  const codes = new Set();
  const cutoff = orderPdfCutoffDate(beforeDate);
  (Array.isArray(transactions) ? transactions : []).forEach((row) => {
    if (!isPositiveSalesPurchase(row)) return;
    if (cutoff) {
      const txDate = String(row?.transaction_date || "").slice(0, 10);
      if (txDate && txDate >= cutoff) return;
    }
    const code = normalizeItemCode(row?.item_code);
    if (!code) return;
    getRelatedItemCodes(code).forEach((related) => codes.add(related));
  });
  return codes;
}

export function collectPreviouslySuppliedItemCodesFromAnalytics(analytics) {
  const codes = new Set();
  const items = Array.isArray(analytics?.items) ? analytics.items : [];
  items.forEach((item) => {
    const code = normalizeItemCode(item?.item_code || item?.item_key);
    if (!code) return;
    getRelatedItemCodes(code).forEach((related) => codes.add(related));
  });
  Object.keys(analytics?.itemLookup || {}).forEach((key) => {
    const code = normalizeItemCode(key);
    if (!code) return;
    getRelatedItemCodes(code).forEach((related) => codes.add(related));
  });
  return codes;
}

export function markOrderPdfLinesPreviouslySupplied(lines = [], previouslySuppliedCodes) {
  const codeSet = previouslySuppliedCodes instanceof Set
    ? previouslySuppliedCodes
    : new Set(
      [...(Array.isArray(previouslySuppliedCodes) ? previouslySuppliedCodes : [])]
        .map((code) => normalizeItemCode(code))
        .filter(Boolean)
    );

  return (Array.isArray(lines) ? lines : []).map((line) => {
    const code = normalizeItemCode(line?.item_code);
    const previouslySupplied = Boolean(
      code && getRelatedItemCodes(code).some((related) => codeSet.has(related))
    );
    if (
      line
      && Object.prototype.hasOwnProperty.call(line, "previouslySupplied")
      && Boolean(line.previouslySupplied) === previouslySupplied
    ) {
      return line;
    }
    return { ...line, previouslySupplied };
  });
}

export function applyPreviouslySuppliedMarksToSnapshot(snapshot, {
  transactions = null,
  analytics = null,
  beforeDate = null,
} = {}) {
  if (!snapshot) return snapshot;

  let codes = null;
  if (Array.isArray(transactions) && transactions.length) {
    codes = collectPreviouslySuppliedItemCodes(transactions, {
      beforeDate: beforeDate || snapshot.savedAtIso || null,
    });
  } else if (analytics) {
    codes = collectPreviouslySuppliedItemCodesFromAnalytics(analytics);
  }

  if (!codes) return snapshot;
  return {
    ...snapshot,
    lines: markOrderPdfLinesPreviouslySupplied(snapshot.lines || [], codes),
  };
}

export function formatHistoryChange(change) {
  if (!change) return "";

  const baseLabel = `${change.item_code || "-"} ${change.item_name || ""}`.trim();
  if (change.type === "ADDED") {
    return `${baseLabel}: added ${change.after_quantity || 0} qty at ${formatHistoryMoney(change.after_rate || 0)}`;
  }
  if (change.type === "REMOVED") {
    return `${baseLabel}: removed ${change.before_quantity || 0} qty`;
  }

  const parts = [];
  if (Number(change.before_quantity || 0) !== Number(change.after_quantity || 0)) {
    parts.push(`qty ${change.before_quantity || 0} -> ${change.after_quantity || 0}`);
  }
  if (Number(change.before_rate || 0) !== Number(change.after_rate || 0)) {
    parts.push(`rate ${formatHistoryMoney(change.before_rate || 0)} -> ${formatHistoryMoney(change.after_rate || 0)}`);
  }
  return `${baseLabel}: ${parts.join(", ")}`;
}

export function inferPricingFromHistory(history = []) {
  const entries = Array.isArray(history) ? history : [];
  const pricingType = normalizePricingType([...entries].reverse().find((entry) => entry?.pricingType)?.pricingType);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.paymentType || entry?.pricingRegion || entry?.pricingType) {
      return {
        paymentType: normalizePaymentType(entry.paymentType),
        pricingRegion: normalizePricingRegion(entry.pricingRegion),
        pricingType,
      };
    }
  }

  return {
    paymentType: DEFAULT_PAYMENT_TYPE,
    pricingRegion: DEFAULT_PRICING_REGION,
    pricingType,
  };
}

function fallbackPdfLine(line) {
  const quantity = toAmount(line?.quantity ?? line?.order_quantity);
  const storedRate = toAmount(line?.rate);
  const wholesaleRate = toAmount(line?.wholesaleRate || storedRate);
  const lineValue = toAmount(line?.lineValue ?? line?.line_value ?? line?.lineTotal ?? quantity * storedRate);
  const vatRate = Number.isFinite(Number(line?.vatRate))
    ? Number(line.vatRate)
    : vatRateForProduct(line);
  const vatAmount = toAmount(
    Number.isFinite(Number(line?.vatAmount))
      ? line.vatAmount
      : vatAmountFromExcl(lineValue, vatRate)
  );

  return {
    item_code: line?.item_code || "-",
    item_name: line?.item_name || "-",
    category: line?.category || "",
    quantity,
    wholesaleRate,
    rate: storedRate || wholesaleRate,
    cashDiscount: toAmount(line?.cashDiscount),
    valueDiscount: toAmount(line?.valueDiscount),
    cashApplied: Boolean(line?.cashApplied),
    valueApplied: Boolean(line?.valueApplied),
    cashDiscountAmount: toAmount(line?.cashDiscountAmount),
    valueDiscountAmount: toAmount(line?.valueDiscountAmount),
    schemeDiscountAmount: toAmount(line?.schemeDiscountAmount),
    wholesaleLineValue: toAmount(line?.wholesaleLineValue ?? quantity * wholesaleRate),
    lineValue,
    lineTotal: lineValue,
    vatRate,
    vatAmount,
    lineTotalInclVat: toAmount(line?.lineTotalInclVat ?? lineValue + vatAmount),
  };
}

export function mapSavedOrderLinesToPdfLines(lines = [], {
  paymentType = DEFAULT_PAYMENT_TYPE,
  pricingCatalog = null,
  pricingRegion = DEFAULT_PRICING_REGION,
  pricingType = "wholesale",
} = {}) {
  const region = normalizePricingRegion(pricingRegion);
  const regionPriceMap = pricingCatalog
    ? orderPriceMapFor(pricingCatalog, region, pricingType)
    : {};
  const cashDiscountMap = pricingCatalog?.cashDiscountMap || {};
  const valueDiscountMap = pricingCatalog?.valueDiscountMap || {};
  const resolvedPayment = normalizePaymentType(paymentType);
  // Punch/entry order (identity id), never alphabetical by item name.
  const orderedLines = sortSalesOrderItemsByPunchOrder(lines);
  const schemeApplications = evaluateOrderSchemes(orderedLines, pricingCatalog?.schemes || []);

  return orderedLines.map((line) => {
    const existing = fallbackPdfLine(line);
    const code = String(line?.item_code || "").trim().toUpperCase();
    const catalogWholesale = lookupPositiveRate(regionPriceMap, code, 0);
    if (!(catalogWholesale > 0)) return existing;

    const cashDiscount = lookupDiscountRate(cashDiscountMap, code);
    const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, code);
    const scheme = lookupSchemeApplication(schemeApplications, code);
    const priced = getPricedOrderLine({
      wholesaleRate: catalogWholesale,
      quantity: existing.quantity,
      paymentType: resolvedPayment,
      cashDiscountRate: cashDiscount,
      valueDiscountRate: valueSlabs,
      schemeUnitDiscount: scheme.unitDiscount,
      schemeDiscountedQty: scheme.discountedQty,
      excludeCashDiscount: scheme.excludeCashDiscount === true,
      item_code: code,
      item_name: line?.item_name || existing.item_name,
      category: line?.category || existing.category,
    });

    return {
      ...existing,
      ...priced,
      item_code: line?.item_code || existing.item_code,
      item_name: line?.item_name || existing.item_name,
      category: line?.category || existing.category,
      cashDiscount,
      valueDiscount: priced.valueDiscountRate,
      cashApplied: priced.applied.cash,
      valueApplied: priced.applied.value,
      lineTotal: priced.lineValue,
    };
  });
}

export function buildOrderPdfSnapshotFromSavedOrder({
  order,
  lines = [],
  history = [],
  outstanding = null,
  pendingTallyReceipts = [],
  creditApprovalRemark = "",
  paymentType,
  pricingRegion,
  pricingType,
  pricingCatalog = null,
} = {}) {
  const inferred = inferPricingFromHistory(history);
  const resolvedPayment = normalizePaymentType(paymentType || inferred.paymentType);
  const resolvedRegion = normalizePricingRegion(pricingRegion || inferred.pricingRegion);
  const resolvedPricingType = normalizePricingType(pricingType || inferred.pricingType);
  const pdfLines = mapSavedOrderLinesToPdfLines(lines, {
    paymentType: resolvedPayment,
    pricingCatalog,
    pricingRegion: resolvedRegion,
    pricingType: resolvedPricingType,
  });
  const totals = summarizePricedLines(pdfLines);
  const orderNumber = formatSalesOrderNumber(order);

  return {
    orderId: order?.id,
    orderNumber,
    statusLabel: order?.status || "-",
    savedAtIso: order?.updated_at || order?.created_at || new Date().toISOString(),
    customerCode: order?.customer_code || "",
    customerName: order?.customer_name || "",
    salesmanCode: order?.salesman_code || "",
    salesmanName: order?.salesman_name || order?.salesman_code || "",
    paymentType: resolvedPayment,
    pricingRegion: resolvedRegion,
    pricingType: resolvedPricingType,
    itemCount: pdfLines.length,
    totalQuantity: pdfLines.reduce((sum, line) => sum + Number(line.quantity || 0), 0),
    grandTotal: totals.amountExclVat,
    totals,
    lines: pdfLines,
    history: Array.isArray(history) ? history : [],
    creditApprovalRemark,
    outstanding: {
      bucketLabels: Array.isArray(outstanding?.bucketLabels) ? outstanding.bucketLabels : [],
      customer: outstanding?.customer || null,
      customerInvoices: Array.isArray(outstanding?.customerInvoices) ? outstanding.customerInvoices : [],
    },
    pendingTallyReceipts: Array.isArray(pendingTallyReceipts) ? pendingTallyReceipts : [],
  };
}

export async function enrichOrderPdfLiveData(snapshot, {
  accessToken = "",
  outstandingApi = ORDER_PDF_OUTSTANDING_API,
  customerHistoryApi = ORDER_PDF_CUSTOMER_HISTORY_API,
  salesOrderApi = ORDER_PDF_SALES_ORDER_API,
  prospectsApi = ORDER_PDF_PROSPECTS_API,
  pendingTallyReceiptsApi = ORDER_PDF_PENDING_TALLY_RECEIPTS_API,
  analyticsFallback = null,
  skipOutstanding = false,
  skipHistory = false,
  skipPricing = false,
  skipPendingTallyReceipts = false,
} = {}) {
  const next = {
    ...snapshot,
    orderNumber: formatSalesOrderNumber(snapshot),
    outstanding: {
      bucketLabels: Array.isArray(snapshot?.outstanding?.bucketLabels) ? snapshot.outstanding.bucketLabels : [],
      customer: snapshot?.outstanding?.customer || null,
      customerInvoices: Array.isArray(snapshot?.outstanding?.customerInvoices) ? snapshot.outstanding.customerInvoices : [],
    },
    pendingTallyReceipts: Array.isArray(snapshot?.pendingTallyReceipts) ? snapshot.pendingTallyReceipts : [],
  };

  let analytics = analyticsFallback;
  let paymentHistory = {
    transactions: [],
    receipts: [],
  };
  const authHeaders = accessToken ? { Authorization: `Bearer ${accessToken}` } : null;

  if (authHeaders) {
    try {
      const params = new URLSearchParams();
      if (snapshot?.orderId && !isQueuedPendingOrderId(snapshot.orderId) && !Number.isNaN(Number(snapshot.orderId))) {
        params.set("orderId", String(snapshot.orderId));
      } else if (salesOrderNumberNeedsLiveLookup(snapshot) && snapshot?.customerCode) {
        params.set("customerCode", snapshot.customerCode);
        params.set("latest", "1");
      }

      if ([...params.keys()].length > 0) {
        const orderResponse = await fetch(`${salesOrderApi}?${params.toString()}`, {
          headers: authHeaders,
          cache: "no-store",
        });
        const orderPayload = await orderResponse.json().catch(() => ({}));
        if (orderResponse.ok && orderPayload.success && orderPayload.found !== false && orderPayload.orderId) {
          next.orderId = orderPayload.orderId;
          next.orderNumber = formatSalesOrderNumber({
            id: orderPayload.orderId,
            order_number: orderPayload.orderNumber,
          });
          if (orderPayload.customerCode) next.customerCode = orderPayload.customerCode;
          if (orderPayload.customerName) next.customerName = orderPayload.customerName;
        }
      }
    } catch {
      // Keep the local snapshot if the live order number cannot be fetched.
    }

    try {
      const customerCode = next.customerCode || snapshot?.customerCode;
      const offlineId = parseOfflineProspectIdFromCustomerCode(customerCode);
      const prospectId = parseProspectIdFromCustomerCode(customerCode);
      const prospectQuery = offlineId
        ? `offlineId=${encodeURIComponent(offlineId)}`
        : (prospectId ? `id=${encodeURIComponent(String(prospectId))}` : "");

      if (prospectQuery) {
        const prospectResponse = await fetch(`${prospectsApi}?${prospectQuery}`, {
          headers: authHeaders,
          cache: "no-store",
        });
        const prospectPayload = await prospectResponse.json().catch(() => ({}));
        if (prospectResponse.ok && prospectPayload.success && prospectPayload.found !== false) {
          if (prospectPayload.customerCode) next.customerCode = prospectPayload.customerCode;
          if (
            prospectPayload.customerName
            && isPlaceholderProspectName(next.customerName, next.customerCode || customerCode)
          ) {
            next.customerName = prospectPayload.customerName;
          }
        }
      }
    } catch {
      // Keep the saved customer code if the live prospect cannot be fetched.
    }
  }

  const liveCustomerCode = next.customerCode || snapshot?.customerCode;
  const liveCustomerName = next.customerName || snapshot?.customerName;
  const dataLookups = [];

  if (authHeaders && liveCustomerCode && !skipOutstanding) {
    dataLookups.push((async () => {
      try {
        const outstandingResponse = await fetch(
          `${outstandingApi}?customerCode=${encodeURIComponent(liveCustomerCode || "")}&customerName=${encodeURIComponent(liveCustomerName || "")}`,
          { headers: authHeaders, cache: "no-store" }
        );
        const outstandingPayload = await outstandingResponse.json().catch(() => ({}));
        if (outstandingResponse.ok && outstandingPayload.success) {
          next.outstanding.customer = outstandingPayload.customer || next.outstanding.customer;
          next.outstanding.bucketLabels = sortBucketLabels(outstandingPayload.bucketLabels || next.outstanding.bucketLabels);
          next.outstanding.customerInvoices = Array.isArray(outstandingPayload.customerInvoices)
            ? outstandingPayload.customerInvoices
            : next.outstanding.customerInvoices;
        }
      } catch {
        // Keep generating the order PDF even if outstanding cannot be refreshed.
      }
    })());
  }

  if (authHeaders && liveCustomerCode && !skipPendingTallyReceipts) {
    dataLookups.push((async () => {
      try {
        const pendingResponse = await fetch(
          `${pendingTallyReceiptsApi}?customerCode=${encodeURIComponent(liveCustomerCode || "")}&customerName=${encodeURIComponent(liveCustomerName || "")}`,
          { headers: authHeaders, cache: "no-store" }
        );
        const pendingPayload = await pendingResponse.json().catch(() => ({}));
        if (pendingResponse.ok && pendingPayload.success) {
          next.pendingTallyReceipts = Array.isArray(pendingPayload.pendingTallyReceipts)
            ? pendingPayload.pendingTallyReceipts
            : [];
        }
      } catch {
        // Keep generating the order PDF even if pending Tally receipts cannot be refreshed.
      }
    })());
  }

  if (authHeaders && liveCustomerCode && !skipHistory) {
    dataLookups.push((async () => {
      try {
        // Avg days / FIFO settlement need day-1 sales history. The default
        // customer-history window is only ~6 months and skews avg days badly
        // when all receipts are applied against a truncated invoice set.
        const historyResponse = await fetch(
          buildSettlementCustomerHistoryUrl(
            customerHistoryApi,
            liveCustomerCode,
            liveCustomerName || "",
          ),
          { headers: authHeaders }
        );
        const historyPayload = await historyResponse.json().catch(() => ({}));
        if (historyResponse.ok && historyPayload.success) {
          const { buildAnalytics } = await import("../management/customer-audit/lib/analytics.js");
          const { attachMonthlyReceipts } = await import("./receiptRegister.js");
          const receipts = Array.isArray(historyPayload.receipts) ? historyPayload.receipts : [];
          const transactions = Array.isArray(historyPayload.transactions) ? historyPayload.transactions : [];
          paymentHistory = { transactions, receipts };
          if (!analytics?.monthlySummary?.length) {
            analytics = buildAnalytics(transactions, {
              receipts,
              outstandingCustomer: next.outstanding?.customer,
              outstandingInvoices: next.outstanding?.customerInvoices,
            });
          } else {
            analytics = attachMonthlyReceipts(analytics, receipts);
          }
        }
      } catch {
        analytics = analyticsFallback;
      }
    })());
  }

  if (!skipPricing) {
    dataLookups.push((async () => {
      try {
        const pricingCatalog = await loadPricePayload("/api/pricing/cache", PRICE_CACHE_KEY);
        const repriced = mapSavedOrderLinesToPdfLines(next.lines || snapshot.lines || [], {
          paymentType: next.paymentType || snapshot.paymentType,
          pricingCatalog,
          pricingRegion: next.pricingRegion || snapshot.pricingRegion,
          pricingType: next.pricingType || snapshot.pricingType,
        });
        const totals = summarizePricedLines(repriced);
        next.lines = repriced;
        next.totals = totals;
        next.grandTotal = totals.amountExclVat;
      } catch {
        // Keep the saved snapshot if the live price catalog cannot be loaded.
      }
    })());
  }

  await Promise.all(dataLookups);

  next.outstanding.customer = syncOutstandingCustomerFromInvoices(
    next.outstanding.customer,
    next.outstanding.customerInvoices,
  );

  const hasLiveSettlementHistory = paymentHistory.transactions.length > 0
    || paymentHistory.receipts.length > 0;

  if (analytics && hasLiveSettlementHistory) {
    try {
      const paymentSettlement = buildPaymentSettlementLedger({
        transactions: paymentHistory.transactions,
        receipts: paymentHistory.receipts,
        outstandingCustomer: next.outstanding.customer,
        outstandingInvoices: next.outstanding.customerInvoices,
      });
      // Age Order PDF Outstanding Details from Machine Open (same as Balance
      // Confirmation), not the Tally Bills Receivable upload which can allocate
      // the same total across different invoices.
      const machineOpenOutstanding = resolveMachineOpenOutstandingForDisplay({
        outstanding: next.outstanding,
        paymentSettlement,
      });
      next.outstanding = {
        bucketLabels: machineOpenOutstanding.bucketLabels,
        customer: machineOpenOutstanding.customer,
        customerInvoices: machineOpenOutstanding.customerInvoices,
      };
      analytics = {
        ...analytics,
        paymentBehavior: buildPaymentBehavior({
          transactions: paymentHistory.transactions,
          receipts: paymentHistory.receipts,
          outstandingCustomer: next.outstanding.customer,
          outstandingInvoices: next.outstanding.customerInvoices,
        }),
        paymentSettlement,
      };
    } catch {
      // Keep analytics without refreshed payment behavior.
    }
  } else if (analytics?.paymentSettlement) {
    // Fast PDF path skipped history refresh — still prefer Machine Open from
    // the already-loaded settlement analytics over the Tally upload.
    const machineOpenOutstanding = resolveMachineOpenOutstandingForDisplay({
      outstanding: next.outstanding,
      paymentSettlement: analytics.paymentSettlement,
    });
    next.outstanding = {
      bucketLabels: machineOpenOutstanding.bucketLabels,
      customer: machineOpenOutstanding.customer,
      customerInvoices: machineOpenOutstanding.customerInvoices,
    };
  }

  Object.assign(next, applyPreviouslySuppliedMarksToSnapshot(next, {
    transactions: paymentHistory.transactions,
    analytics,
    beforeDate: next.savedAtIso || snapshot?.savedAtIso || null,
  }));

  return { snapshot: next, analytics };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function resolveLiveOrderPdfSnapshot(snapshot, options = {}, {
  processQueue,
  attempts = 8,
  delayMs = 400,
} = {}) {
  let current = snapshot;
  let analytics = options.analyticsFallback || null;
  const canLookup = Boolean(options.accessToken);

  for (let attempt = 0; attempt < (canLookup ? attempts : 1); attempt += 1) {
    if (typeof processQueue === "function" && salesOrderNumberNeedsLiveLookup(current)) {
      await processQueue().catch(() => undefined);
    }

    const identityOnly = attempt > 0;
    const enriched = await enrichOrderPdfLiveData(current, {
      ...options,
      analyticsFallback: analytics,
      skipOutstanding: identityOnly || options.skipOutstanding,
      skipHistory: identityOnly || options.skipHistory,
      skipPricing: identityOnly || options.skipPricing,
      skipPendingTallyReceipts: identityOnly || options.skipPendingTallyReceipts,
    });
    current = enriched.snapshot;
    analytics = enriched.analytics;
    if (!salesOrderNumberNeedsLiveLookup(current)) {
      return { snapshot: current, analytics };
    }
    if (attempt < attempts - 1) await wait(delayMs);
  }

  return { snapshot: current, analytics };
}

function measurePdfTextWidth(doc, text) {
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
    if (measurePdfTextWidth(doc, remaining) <= remainingLimit) {
      lines.push(remaining);
      break;
    }
    let lo = 1;
    let hi = remaining.length;
    let fit = 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (measurePdfTextWidth(doc, remaining.slice(0, mid)) <= remainingLimit) {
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

export function renderOrderPdfDocument(doc, snapshot, { analytics = null } = {}) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const marginTop = 38;
  const contentWidth = pageWidth - marginX * 2;
  const tableStartX = marginX;
  const hasExplicitPreviouslySuppliedMarks = (snapshot?.lines || []).some(
    (line) => line && Object.prototype.hasOwnProperty.call(line, "previouslySupplied")
  );
  const markedSnapshot = hasExplicitPreviouslySuppliedMarks
    ? snapshot
    : applyPreviouslySuppliedMarksToSnapshot(snapshot, { analytics });
  const orderLines = Array.isArray(markedSnapshot?.lines) ? markedSnapshot.lines : [];
  const pdfTotals = markedSnapshot.totals || summarizePricedLines(orderLines);
  const subtotal = Number(pdfTotals.amountExclVat || markedSnapshot.grandTotal || 0);
  const vatAmount = Number.isFinite(Number(pdfTotals.vatAmount))
    ? Number(pdfTotals.vatAmount)
    : subtotal * VAT_RATE;
  const totalWithVat = Number.isFinite(Number(pdfTotals.amountInclVat))
    ? Number(pdfTotals.amountInclVat)
    : subtotal + vatAmount;
  const vatLabel = formatOrderVatLabel(pdfTotals);
  const hasPreviouslySuppliedLines = orderLines.some((line) => line?.previouslySupplied);

  const discountVisibility = resolveOrderPdfDiscountVisibility(orderLines, pdfTotals);
  const isQuotationDocument = String(markedSnapshot?.documentKind || "").trim().toLowerCase() === "quotation"
    || Boolean(String(markedSnapshot?.quotationValidUntil || "").trim());
  if (isQuotationDocument) {
    return renderOrderQuotationPdfDocument(doc, markedSnapshot, {
      orderLines,
      pdfTotals,
      subtotal,
      vatAmount,
      totalWithVat,
      vatLabel,
      discountVisibility,
      hasPreviouslySuppliedLines,
    });
  }
  const columns = [
    { key: "item_code", label: "Code", width: 48, align: "left" },
    { key: "item_name", label: "Item", width: 0, align: "left" },
    { key: "quantity", label: "Qty", width: 28, align: "right" },
    { key: "rate", label: "Rate", width: 46, align: "right" },
    ...(discountVisibility.cash ? [{ key: "cashDiscount", label: "Cash Disc", width: 52, align: "right" }] : []),
    ...(discountVisibility.value ? [{ key: "valueDiscount", label: "Value Disc", width: 52, align: "right" }] : []),
    ...(discountVisibility.scheme ? [{ key: "schemeDiscount", label: "Scheme", width: 44, align: "right" }] : []),
    { key: "exclVat", label: "Excl. VAT", width: 54, align: "right" },
    { key: "vat", label: vatLabel, width: 48, align: "right" },
    { key: "inclVat", label: "Incl. VAT", width: 54, align: "right" },
  ];
  const reservedWidth = columns.reduce((sum, column) => sum + (column.key === "item_name" ? 0 : column.width), 0);
  const itemColumn = columns.find((column) => column.key === "item_name");
  itemColumn.width = Math.max(8, contentWidth - reservedWidth);

  const orderSummaryColumns = [
    { label: "Items", value: String(markedSnapshot.itemCount ?? orderLines.length), align: "left" },
    { label: "Total Qty", value: formatQty(markedSnapshot.totalQuantity), align: "left" },
    { label: "Without VAT", value: formatMoneyAmount(subtotal), align: "left" },
    { label: vatLabel, value: formatMoneyAmount(vatAmount), align: "left" },
    { label: "After VAT", value: formatMoneyAmount(totalWithVat), align: "left" },
  ];

  function wrapCellLines(text, width) {
    const maxWidth = Math.max(8, Number(width || 0) - 10);
    const lines = [];
    String(text ?? "").split(/\n/).forEach((part) => {
      hardWrapPdfText(doc, part, maxWidth).forEach((line) => lines.push(line));
    });
    return lines.length ? lines : [""];
  }

  function drawCellText(text, x, y, width, align = "left") {
    const value = String(text ?? "");
    const maxWidth = Math.max(8, Number(width || 0) - 10);
    if (align === "right") {
      doc.text(value, x + width - 5, y, { align: "right", maxWidth });
      return;
    }
    doc.text(value, x + 5, y, { maxWidth });
  }

  function drawTableHeader(startY) {
    let colX = tableStartX;
    doc.setFillColor(239, 244, 245);
    doc.rect(tableStartX, startY, contentWidth, 24, "F");
    doc.setFont(undefined, "bold");
    doc.setFontSize(8);

    columns.forEach((column) => {
      doc.rect(colX, startY, column.width, 24);
      drawCellText(column.label, colX, startY + 15, column.width, column.align);
      colX += column.width;
    });

    doc.setFont(undefined, "normal");
    return startY + 24;
  }

  const isQuotation = String(markedSnapshot?.documentKind || "").trim().toLowerCase() === "quotation"
    || Boolean(String(markedSnapshot?.quotationValidUntil || "").trim());
  const orderNumberLabel = formatOrderPdfOrderNumberLabel({
    ...markedSnapshot,
    documentKind: isQuotation ? "quotation" : markedSnapshot?.documentKind,
  });
  const documentTitle = isQuotation ? "QUOTATION" : "SALES ORDER";
  const quotationValidUntil = String(markedSnapshot?.quotationValidUntil || "").trim();
  const quotationWorkingDays = Number(markedSnapshot?.quotationWorkingDays);
  const quotationValidityLabel = quotationValidUntil
    ? `Valid until ${quotationValidUntil}${
      Number.isFinite(quotationWorkingDays) && quotationWorkingDays > 0
        ? ` (${quotationWorkingDays} working day${quotationWorkingDays === 1 ? "" : "s"})`
        : ""
    }`
    : "";

  doc.setDrawColor(72, 110, 120);
  doc.setLineWidth(1);
  doc.roundedRect(marginX, marginTop, contentWidth, 108, 6, 6);

  doc.setFontSize(18);
  doc.setFont(undefined, "bold");
  doc.text("MADIBA SFA", marginX + 12, marginTop + 24);
  doc.setFontSize(12);
  doc.text(documentTitle, marginX + 12, marginTop + 44);

  doc.setFontSize(16);
  doc.text(orderNumberLabel, marginX + 12, marginTop + 70);

  doc.setFont(undefined, "normal");
  doc.setFontSize(10);
  doc.text(
    `Status: ${markedSnapshot.statusLabel} | ${String(markedSnapshot.paymentType || "credit").toUpperCase()} | ${pricingRegionLabel(markedSnapshot.pricingRegion)} | ${normalizePricingType(markedSnapshot.pricingType).toUpperCase()}`,
    marginX + 12,
    marginTop + 90
  );

  const rightColX = marginX + contentWidth - 210;
  doc.text(`Date: ${formatKsaDateTime(markedSnapshot.savedAtIso)}`, rightColX, marginTop + 24);
  doc.text(`Salesman: ${formatOrderSalesmanLabel(markedSnapshot)}`, rightColX, marginTop + 40);
  if (quotationValidityLabel) {
    doc.setFont(undefined, "bold");
    doc.text(quotationValidityLabel, rightColX, marginTop + 56);
    doc.setFont(undefined, "normal");
  }

  doc.setLineWidth(0.8);
  doc.roundedRect(marginX, marginTop + 120, contentWidth, 56, 5, 5);
  doc.setFont(undefined, "bold");
  doc.text("Customer", marginX + 12, marginTop + 140);
  doc.setFont(undefined, "normal");
  const customerCode = String(markedSnapshot.customerCode || "").trim();
  const customerName = String(markedSnapshot.customerName || "").trim();
  const customerText = customerName ? `${customerCode} - ${customerName}` : customerCode;
  const customerLines = doc.splitTextToSize(customerText, contentWidth - 24);
  const customerLine1 = Array.isArray(customerLines) ? customerLines[0] : customerText;
  const customerLine2 = Array.isArray(customerLines) && customerLines.length > 1 ? customerLines[1] : "";
  doc.text(customerLine1, marginX + 12, marginTop + 156);
  if (customerLine2) {
    doc.text(customerLine2, marginX + 12, marginTop + 168);
  }

  const orderSummaryY = marginTop + 188;
  const orderSummaryHeight = 40;
  const orderSummaryColWidth = contentWidth / orderSummaryColumns.length;
  doc.roundedRect(marginX, orderSummaryY, contentWidth, orderSummaryHeight, 5, 5);
  doc.setFont(undefined, "bold");
  orderSummaryColumns.forEach((col, index) => {
    const colX = marginX + index * orderSummaryColWidth;
    doc.text(col.label, colX + 8, orderSummaryY + 16);
  });
  doc.setFont(undefined, "normal");
  orderSummaryColumns.forEach((col, index) => {
    const colX = marginX + index * orderSummaryColWidth;
    doc.text(col.value, colX + 8, orderSummaryY + 32);
  });

  let y = drawTableHeader(marginTop + 242);
  doc.setFontSize(8);

  orderLines.forEach((line) => {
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
      const wrapped = wrapCellLines(rowValues[column.key], column.width);
      wrappedByKey[column.key] = wrapped;
      maxLines = Math.max(maxLines, wrapped.length);
    });
    const rowHeight = Math.max(24, maxLines * 10 + 8);

    if (y + rowHeight > pageHeight - 110) {
      doc.addPage();
      y = drawTableHeader(marginTop);
      doc.setFontSize(8);
    }

    doc.setFont(undefined, previouslySupplied ? "bold" : "normal");
    let colX = tableStartX;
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

  const summaryBoxWidth = 260;
  const summaryX = pageWidth - marginX - summaryBoxWidth;
  const bottomMargin = 52;
  let cursorY = y + 16;

  function ensureSpace(requiredHeight) {
    if (cursorY + requiredHeight > pageHeight - bottomMargin) {
      doc.addPage();
      cursorY = marginTop;
    }
  }

  const machineOpenOutstanding = resolveMachineOpenOutstandingForDisplay({
    outstanding: markedSnapshot.outstanding,
    paymentSettlement: analytics?.paymentSettlement || null,
  });
  const outstandingCustomer = machineOpenOutstanding.customer || null;
  const outstandingBuckets = Array.isArray(machineOpenOutstanding.bucketLabels)
    ? machineOpenOutstanding.bucketLabels
    : [];
  const outstandingInvoices = Array.isArray(machineOpenOutstanding.customerInvoices)
    ? machineOpenOutstanding.customerInvoices
    : [];
  let paymentBehavior = analytics?.paymentBehavior || null;
  if (
    machineOpenOutstanding.source === "machine_open"
    && paymentBehavior
    && outstandingCustomer
  ) {
    // Keep Payment Behavior "Unpaid bills" aligned with Machine Open buckets.
    paymentBehavior = {
      ...paymentBehavior,
      outstandingTotal: parseOutstandingNumber(outstandingCustomer.total_outstanding),
      outstandingOpenInvoices: parseOutstandingNumber(outstandingCustomer.open_invoices),
      outstandingOldestDays: outstandingInvoices.reduce(
        (oldest, invoice) => Math.max(oldest, parseOutstandingNumber(invoice?.invoice_day)),
        0,
      ),
      outstandingOverdueCount: outstandingInvoices.filter(
        (invoice) => parseOutstandingNumber(invoice?.overdue_days) > 0,
      ).length,
    };
  }
  const paymentBehaviorLines = [];
  const avgDaysLine = formatAvgDaysDualLine(paymentBehavior);
  if (avgDaysLine) {
    paymentBehaviorLines.push(avgDaysLine);
    if (Number(paymentBehavior.openAmountInAvg || 0) > 0.009) {
      paymentBehaviorLines[0] += " (paid avg + open older than that avg)";
    } else if (paymentBehavior.avgDaysToPay != null) {
      paymentBehaviorLines[0] += " from receipts";
    }
    if (
      paymentBehavior.medianDaysToPay != null
      && paymentBehavior.medianDaysToPay !== paymentBehavior.avgDaysToPay
    ) {
      paymentBehaviorLines[0] += ` (median ${paymentBehavior.medianDaysToPay})`;
    }
    if (
      paymentBehavior.avgDaysPaidOnly != null
      && Number(paymentBehavior.openAmountInAvg || 0) > 0.009
      && paymentBehavior.avgDaysPaidOnly !== paymentBehavior.avgDaysToPay
    ) {
      paymentBehaviorLines[0] += ` · paid-only ${paymentBehavior.avgDaysPaidOnly}`;
    }
  }
  if (Number(paymentBehavior?.outstandingTotal || 0) > 0) {
    paymentBehaviorLines.push(
      `Unpaid bills: ${formatReceivableMoney(paymentBehavior.outstandingTotal)}`
      + (paymentBehavior.outstandingOpenInvoices ? ` · ${paymentBehavior.outstandingOpenInvoices} open` : "")
      + (paymentBehavior.outstandingOldestDays ? ` · oldest unpaid ${paymentBehavior.outstandingOldestDays}d` : "")
      + (paymentBehavior.outstandingOverdueCount ? ` · ${paymentBehavior.outstandingOverdueCount} overdue` : ""),
    );
  } else if (Number(paymentBehavior?.unpaidFromSalesAmount || 0) > 0) {
    paymentBehaviorLines.push(
      `Open sales not covered by receipts: ${formatReceivableMoney(paymentBehavior.unpaidFromSalesAmount)}`
      + (paymentBehavior.oldestUnpaidFromSalesDays ? ` · oldest ${paymentBehavior.oldestUnpaidFromSalesDays}d` : ""),
    );
  }
  const paymentBehaviorHeight = paymentBehaviorLines.length
    ? 14 + paymentBehaviorLines.length * 12 + 8
    : 0;

  function formatOutstandingValue(value, digits = 0, withCurrency = true) {
    const number = parseOutstandingNumber(value);
    if (withCurrency) return formatReceivableMoney(number);
    return number.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  const bucketRows = isQuotation
    ? []
    : buildOutstandingPdfBucketRows(outstandingCustomer, outstandingBuckets).map((row) => ({
      label: row.label,
      value: formatOutstandingValue(row.amount, 0, row.kind !== "count"),
    }));
  const outstandingBlockHeight = bucketRows.length > 0
    ? 14 + 10 + bucketRows.length * 18
    : 0;
  const hasOutstandingBuckets = !isQuotation && bucketRows.length > 0;
  const pendingTallyReceipts = Array.isArray(markedSnapshot.pendingTallyReceipts)
    ? markedSnapshot.pendingTallyReceipts.slice(0, 8)
    : [];
  const pendingTallyBlockHeight = pendingTallyReceipts.length > 0
    ? 12 + 14 + 10 + pendingTallyReceipts.length * 16 + 4
    : 0;
  const hasPendingTallyReceipts = pendingTallyReceipts.length > 0;
  const hasAnyDiscount = discountVisibility.cash || discountVisibility.value || discountVisibility.scheme;
  const summaryRows = [
    ...(hasAnyDiscount ? [["Before discount", formatMoneyAmount(pdfTotals.wholesaleTotal)]] : []),
    ...(discountVisibility.cash ? [["Cash discount", formatMoneyAmount(pdfTotals.cashDiscountTotal)]] : []),
    ...(discountVisibility.value ? [["Value discount", formatMoneyAmount(pdfTotals.valueDiscountTotal)]] : []),
    ...(discountVisibility.scheme ? [["Scheme discount", formatMoneyAmount(pdfTotals.schemeDiscountTotal)]] : []),
    ["Amount without VAT", formatMoneyAmount(subtotal)],
    [vatLabel, formatMoneyAmount(vatAmount)],
  ];
  const summaryBoxHeight = 16 + summaryRows.length * 16 + 28;
  const leftStackHeight = paymentBehaviorHeight
    + outstandingBlockHeight
    + pendingTallyBlockHeight
    + ((hasOutstandingBuckets || hasPendingTallyReceipts) ? 12 : 0);
  const combinedSectionHeight = Math.max(leftStackHeight, summaryBoxHeight);

  ensureSpace(combinedSectionHeight + 16);
  const sectionY = cursorY;
  let summaryY = sectionY;
  let blockY = sectionY;

  if (paymentBehaviorLines.length) {
    doc.setFont(undefined, "bold");
    doc.text("Payment Behavior", marginX, blockY);
    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    paymentBehaviorLines.forEach((line, index) => {
      doc.text(line, marginX, blockY + 14 + index * 12);
    });
    doc.setFontSize(10);
    blockY += paymentBehaviorHeight;
    cursorY = blockY;
    summaryY = blockY;
  }

  if (hasOutstandingBuckets) {
    doc.setFont(undefined, "bold");
    doc.text("Outstanding Details", marginX, blockY);
    doc.setFont(undefined, "normal");

    let bucketY = blockY + 14;
    const labelW = 220;
    const valueW = 120;

    bucketRows.forEach((row, index) => {
      const rowH = 18;
      doc.rect(marginX, bucketY, labelW, rowH);
      doc.rect(marginX + labelW, bucketY, valueW, rowH);
      doc.text(row.label, marginX + 6, bucketY + 12);
      if (index === bucketRows.length - 1) {
        doc.setFont(undefined, "bold");
      }
      doc.text(row.value, marginX + labelW + valueW - 6, bucketY + 12, { align: "right" });
      if (index === bucketRows.length - 1) {
        doc.setFont(undefined, "normal");
      }
      bucketY += rowH;
    });

    cursorY = bucketY;
    summaryY = bucketY + 12;
    blockY = bucketY + 12;
  }

  if (hasPendingTallyReceipts) {
    doc.setFont(undefined, "bold");
    doc.setFontSize(10);
    doc.text("Receipts not yet in Tally", marginX, blockY);
    doc.setFont(undefined, "normal");
    doc.setFontSize(8);
    doc.text("(last 2 working days)", marginX + 148, blockY);
    doc.setFontSize(9);

    let pendingY = blockY + 14;
    const dateW = 72;
    const modeW = 90;
    const amountW = 90;

    pendingTallyReceipts.forEach((row) => {
      const rowH = 16;
      const dateLabel = String(row.visitDate || row.visit_date || "-");
      const modeLabel = String(row.receiptMode || row.receipt_mode || "-");
      const amountLabel = formatOutstandingValue(
        row.amountReceived ?? row.amount_received,
        0,
        true,
      );
      doc.rect(marginX, pendingY, dateW, rowH);
      doc.rect(marginX + dateW, pendingY, modeW, rowH);
      doc.rect(marginX + dateW + modeW, pendingY, amountW, rowH);
      doc.text(dateLabel, marginX + 4, pendingY + 11);
      doc.text(modeLabel, marginX + dateW + 4, pendingY + 11);
      doc.text(amountLabel, marginX + dateW + modeW + amountW - 4, pendingY + 11, { align: "right" });
      pendingY += rowH;
    });

    cursorY = pendingY;
    if (!hasOutstandingBuckets) summaryY = pendingY + 12;
    blockY = pendingY + 4;
  }

  doc.roundedRect(summaryX, summaryY, summaryBoxWidth, summaryBoxHeight, 4, 4);
  doc.setFont(undefined, "normal");
  doc.setFontSize(9);
  summaryRows.forEach((row, index) => {
    doc.text(row[0], summaryX + 10, summaryY + 16 + index * 16);
    doc.text(row[1], summaryX + summaryBoxWidth - 10, summaryY + 16 + index * 16, { align: "right" });
  });
  doc.setFont(undefined, "bold");
  doc.setFontSize(11);
  const totalY = summaryY + 16 + summaryRows.length * 16 + 6;
  doc.text("Amount after VAT", summaryX + 10, totalY);
  doc.text(formatMoneyAmount(totalWithVat), summaryX + summaryBoxWidth - 10, totalY, { align: "right" });
  doc.setFont(undefined, "normal");
  doc.setFontSize(10);

  cursorY = Math.max(cursorY, summaryY + summaryBoxHeight) + 24;

  if (!isQuotation && outstandingCustomer && outstandingInvoices.length > 0) {
    ensureSpace(30);
    doc.setFont(undefined, "bold");
    doc.text("Outstanding Invoice Rows", marginX, cursorY);
    doc.setFont(undefined, "normal");

    const invoiceCols = [
      { label: "Date", width: 72 },
      { label: "Ref. No.", width: 90 },
      { label: "Pending Amount", width: 92 },
      { label: "Due Date", width: 72 },
      { label: "Overdue Days", width: 62 },
      { label: "Invoice Day", width: 62 },
      { label: "Salesman", width: 65 },
    ];
    const rowH = 18;
    let rowY = cursorY + 8;

    function drawInvoiceHeader(atY) {
      let colX = marginX;
      doc.setFont(undefined, "bold");
      doc.setFontSize(9);
      invoiceCols.forEach((col) => {
        doc.rect(colX, atY, col.width, rowH);
        doc.text(col.label, colX + 4, atY + 12);
        colX += col.width;
      });
      doc.setFont(undefined, "normal");
      return atY + rowH;
    }

    rowY = drawInvoiceHeader(rowY);

    outstandingInvoices.slice(0, 12).forEach((invoice) => {
      if (rowY > pageHeight - bottomMargin) {
        doc.addPage();
        rowY = drawInvoiceHeader(marginTop);
      }

      const values = [
        String(invoice?.invoice_date || "-"),
        String(invoice?.ref_no || "-"),
        formatOutstandingValue(invoice?.pending_amount ?? invoice?.amount, 0, false),
        String(invoice?.due_date || "-"),
        formatOutstandingValue(invoice?.overdue_days, 0, false),
        formatOutstandingValue(invoice?.invoice_day, 0, false),
        String(invoice?.salesman || "-"),
      ];

      let valueX = marginX;
      values.forEach((value, idx) => {
        const width = invoiceCols[idx].width;
        doc.rect(valueX, rowY, width, rowH);
        const rightAligned = idx === 2 || idx === 4 || idx === 5;
        if (rightAligned) doc.text(String(value), valueX + width - 4, rowY + 12, { align: "right" });
        else doc.text(String(value), valueX + 4, rowY + 12);
        valueX += width;
      });

      rowY += rowH;
    });

    doc.setFontSize(10);
    cursorY = rowY + 16;
  }

  if (!isQuotation && Array.isArray(markedSnapshot.history) && markedSnapshot.history.length > 0) {
    ensureSpace(24);
    doc.setFont(undefined, "bold");
    doc.text("Change History", marginX, cursorY);
    cursorY += 18;
    doc.setFont(undefined, "normal");

    markedSnapshot.history.slice(-6).forEach((entry) => {
      const when = entry.changedAt || entry.savedAt || entry.saved_at || entry.timestamp || "";
      const label = `${when ? formatKsaDateTime(when) : "-"} • ${entry.action || "UPDATED"}`;
      const lines = [label, ...(Array.isArray(entry.changes) ? entry.changes.map(formatHistoryChange) : [])].filter(Boolean);
      const entryHeight = lines.reduce((sum, line) => {
        const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2 - 16);
        return sum + Math.max(12, wrapped.length * 10);
      }, 4);

      ensureSpace(entryHeight);
      lines.forEach((line) => {
        const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2 - 16);
        wrapped.forEach((part, index) => {
          doc.text(part, marginX + 8, cursorY + index * 10);
        });
        cursorY += Math.max(12, wrapped.length * 10);
      });
      cursorY += 4;
    });
  }

  cursorY = appendCreditControlRemarkToPdf(doc, {
    remark: markedSnapshot.creditApprovalRemark,
    x: marginX,
    y: () => cursorY,
    maxWidth: contentWidth,
    ensureSpace,
  });

  cursorY = appendMonthlyPerformanceToPdf(doc, {
    analytics,
    x: marginX,
    y: () => cursorY,
    maxWidth: contentWidth,
    ensureSpace,
  });

  cursorY = appendPaymentSettlementToPdf(doc, {
    ledger: analytics?.paymentSettlement || null,
    analytics,
    x: marginX,
    y: () => cursorY,
    maxWidth: contentWidth,
    ensureSpace,
  });

  doc.setFontSize(9);
  const footerNotes = [
    "Note: Item rates are exclusive of VAT. VAT is applied at 15% on subtotal.",
    hasPreviouslySuppliedLines ? "Bold item rows were supplied to this customer before." : "",
    ...(hasAnyDiscount
      ? [[
        discountVisibility.cash ? "Cash Disc is the sheet cash scheme." : "",
        discountVisibility.value ? "Value Disc applies when the SKU value exceeds 5,000 ﷼." : "",
        discountVisibility.scheme ? "Scheme is the mix carton offer on that line." : "",
      ].filter(Boolean).join(" ")]
      : []),
  ].filter(Boolean);
  ensureSpace(12 + Math.max(0, footerNotes.length - 1) * 12);
  footerNotes.forEach((note, index) => {
    doc.text(note, marginX, pageHeight - 24 - ((footerNotes.length - 1 - index) * 12));
  });
  addPdfBuildFooter(doc);
  return doc;
}

export async function createOrderPdfDocument(snapshot, options = {}) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const { ARABIC_FONT_BASE64 } = await import("./pdfArabicFontData.js");
  registerArabicPdfFont(doc, ARABIC_FONT_BASE64);
  installArabicPdfText(doc);
  renderOrderPdfDocument(doc, snapshot, options);
  return doc;
}

export function preloadOrderPdfLibrary() {
  return import("jspdf");
}
