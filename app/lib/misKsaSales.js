/**
 * KSA sales pack for Management MIS.
 * Period sales, customers, divisions, returns, salesman orders, and open orders.
 * Amounts use the same excl-VAT sales_amount as the rest of MIS, then add VAT
 * with the shared product VAT rate so the pack matches Tally invoice totals.
 * Month-end MIS slides (categories, team sales, cash, inventory) stay separate.
 */

import { isCreditNoteTransaction } from "./paymentBehavior.js";
import { amountInclVatFromExcl, vatRateForProduct } from "./regionalPricing.js";
import { canonicalizeCategoryLabel } from "./categoryIdentity.js";
import {
  ORDER_STATUS_INVOICE_MADE,
  ORDER_STATUS_PENDING_APPROVAL,
  ORDER_STATUS_PENDING_CREDIT,
  ORDER_STATUS_PENDING_INVOICE_CREATION,
  ORDER_STATUS_PENDING_WITH_SALESMAN,
  ORDER_STATUS_QUOTATION_WAITING_PAYMENT,
  ORDER_STATUS_REJECTED,
  ORDER_STATUS_STOCK_UNAVAILABLE,
  ORDER_STATUS_WAITING_CREDIT_APPLICATION,
  ORDER_STATUS_WAITING_OVERDUE_COLLECTION,
  ORDER_STATUS_WAITING_STOCK_TRANSFER,
  hasUploadedInvoice,
} from "./orderApproval.js";

export const KSA_SALES_PERIODS = [
  { key: "last-7", label: { en: "Last 7 days", ar: "آخر 7 أيام" } },
  { key: "last-30", label: { en: "Last 30 days", ar: "آخر 30 يوماً" } },
  { key: "mtd", label: { en: "This month", ar: "هذا الشهر" } },
  { key: "last-month", label: { en: "Last month", ar: "الشهر الماضي" } },
  { key: "custom", label: { en: "Custom dates", ar: "تاريخ مخصص" } },
];

const CLOSED_ORDER_STATUSES = new Set([
  ORDER_STATUS_INVOICE_MADE,
  ORDER_STATUS_REJECTED,
  ORDER_STATUS_STOCK_UNAVAILABLE,
].map((value) => value.toLowerCase()));

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function dayKey(value) {
  const raw = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function addDays(iso, delta) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86400000);
}

function monthStart(ym) {
  return `${ym}-01`;
}

function shiftMonth(ym, delta) {
  const [year, month] = String(ym || "").split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

function lastDayOfMonth(ym) {
  const next = shiftMonth(ym, 1);
  return addDays(monthStart(next), -1);
}

export function pctChange(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (!prev) return cur ? 100 : 0;
  return Math.round(((cur / prev) - 1) * 1000) / 10;
}

export function lineAmountInclVat(row = {}) {
  const raw = toNumber(row.sales_amount);
  const credit = isCreditNoteTransaction(row);
  const excl = credit ? -Math.abs(raw) : raw;
  const incl = amountInclVatFromExcl(Math.abs(excl), vatRateForProduct(row));
  return roundMoney(excl < 0 ? -incl : incl);
}

export function divisionForSalesLine(row = {}) {
  const party = `${row.customer_name || ""} ${row.customer_code || ""} ${row.voucher_type || ""}`.toUpperCase();
  if (
    /CASH VAN|CASH SALES|WALLET|NOON|AMAZON|TRENDYOL|ONLINE STORE/.test(party)
    || /\b(STORE|ECOM|E-COM)\b/.test(party)
  ) {
    return "Cash, online and store";
  }
  const category = canonicalizeCategoryLabel(row.category);
  const key = category.toLowerCase();
  if (!key || key === "unclassified") return "No division set";
  if (key.includes("building")) return "Building Material";
  if (key.includes("stationery") || key.includes("stationary") || key.includes("office")) return "Stationery";
  if (
    key.includes("cosmetic")
    || key.includes("personal care")
    || key.includes("body care")
    || key.includes("fragrance")
    || key.includes("baby")
  ) {
    return "Cosmetics";
  }
  if (key.includes("electronic")) return "Electronics";
  if (key.includes("formal")) return "Formal";
  if (key === "food" || key.startsWith("food")) return "Food";
  if (key.includes("sundry") || key.includes("pos")) return "FMCG";
  if (String(row.voucher_type || "").toUpperCase().includes("SUPPLIER")) return "Supplier ledgers";
  return category;
}

export function resolveKsaSalesPeriod({
  period = "last-7",
  today,
  from = "",
  to = "",
} = {}) {
  const endToday = dayKey(today);
  if (!endToday) throw new Error("today must be YYYY-MM-DD");
  const key = KSA_SALES_PERIODS.some((item) => item.key === period) ? period : "last-7";
  let dateFrom = endToday;
  let dateTo = endToday;
  if (key === "last-7") {
    dateFrom = addDays(endToday, -6);
  } else if (key === "last-30") {
    dateFrom = addDays(endToday, -29);
  } else if (key === "mtd") {
    dateFrom = `${endToday.slice(0, 7)}-01`;
  } else if (key === "last-month") {
    const prev = shiftMonth(endToday.slice(0, 7), -1);
    dateFrom = monthStart(prev);
    dateTo = lastDayOfMonth(prev);
  } else {
    dateFrom = dayKey(from) || addDays(endToday, -6);
    dateTo = dayKey(to) || endToday;
    if (dateFrom > dateTo) {
      const swap = dateFrom;
      dateFrom = dateTo;
      dateTo = swap;
    }
  }
  const span = Math.max(1, daysBetween(dateFrom, dateTo) + 1);
  const priorTo = addDays(dateFrom, -1);
  const priorFrom = addDays(priorTo, -(span - 1));
  const historyFrom = monthStart(shiftMonth(dateTo.slice(0, 7), -11));
  return {
    key,
    dateFrom,
    dateTo,
    priorFrom,
    priorTo,
    historyFrom: historyFrom < priorFrom ? historyFrom : priorFrom,
    spanDays: span,
  };
}

function inRange(day, from, to) {
  return Boolean(day && day >= from && day <= to);
}

function customerKey(row) {
  return String(row?.customer_code || "").trim().toUpperCase();
}

function voucherKey(row) {
  return String(row?.voucher_number || row?.reference || "").trim().toUpperCase();
}

function emptyBucket() {
  return { sales: 0, returns: 0, net: 0, invoices: new Set(), lastInvoice: "" };
}

function addLine(bucket, row, amount) {
  if (amount >= 0 && !isCreditNoteTransaction(row)) {
    bucket.sales += amount;
    const voucher = voucherKey(row);
    if (voucher) bucket.invoices.add(voucher);
    const day = dayKey(row.transaction_date);
    if (day && day > bucket.lastInvoice) bucket.lastInvoice = day;
  } else {
    bucket.returns += Math.abs(amount);
  }
  bucket.net = bucket.sales - bucket.returns;
}

function shareOf(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function dominantDivision(weights) {
  let best = "No division set";
  let bestValue = -1;
  Object.entries(weights || {}).forEach(([division, value]) => {
    if (value > bestValue) {
      best = division;
      bestValue = value;
    }
  });
  return best;
}

function receiptCustomerCode(row) {
  return String(row?.customer_code || "").trim().toUpperCase();
}

function isCollectionReceipt(row) {
  const vch = String(row?.vch_type || "").toLowerCase();
  return vch.includes("receipt") && Boolean(receiptCustomerCode(row));
}

function orderDay(order) {
  const stamp = order?.submitted_at || order?.created_at || "";
  if (!stamp) return "";
  const parsed = new Date(stamp);
  if (Number.isNaN(parsed.getTime())) return dayKey(stamp);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

function invoiceDay(meta) {
  const stamp = meta?.invoiceUploadedAt || "";
  if (!stamp) return "";
  const parsed = new Date(stamp);
  if (Number.isNaN(parsed.getTime())) return dayKey(stamp);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

export function pendingOrderBucket(status) {
  const value = String(status || "").trim().toLowerCase();
  if (
    value === ORDER_STATUS_PENDING_APPROVAL.toLowerCase()
    || value === ORDER_STATUS_PENDING_CREDIT.toLowerCase()
    || value === ORDER_STATUS_WAITING_CREDIT_APPLICATION.toLowerCase()
    || value === ORDER_STATUS_WAITING_OVERDUE_COLLECTION.toLowerCase()
  ) {
    return "Credit approval";
  }
  if (
    value === ORDER_STATUS_PENDING_WITH_SALESMAN.toLowerCase()
    || value === ORDER_STATUS_QUOTATION_WAITING_PAYMENT.toLowerCase()
  ) {
    return "Query open";
  }
  return "Waiting for invoice";
}

function isOpenSubmittedOrder(order, meta) {
  if (String(order?.status || "").trim().toUpperCase() !== "SUBMITTED") return false;
  if (hasUploadedInvoice(meta)) return false;
  const status = String(meta?.status || "").trim().toLowerCase();
  if (status && CLOSED_ORDER_STATUSES.has(status)) return false;
  if (status === ORDER_STATUS_WAITING_STOCK_TRANSFER.toLowerCase()) return true;
  return true;
}

function lastWord(meta) {
  const history = Array.isArray(meta?.statusHistory) ? meta.statusHistory : [];
  const last = history.length ? history[history.length - 1] : null;
  const status = String(meta?.status || "").trim() || "Invoice not uploaded";
  if (!last) return status;
  const when = dayKey(last.at) || "";
  const to = String(last.to || status).trim();
  return when ? `${to} (${when})` : to;
}

function salesmanLabel(order) {
  return String(order?.salesman_name || order?.salesman_code || "Not stated").trim() || "Not stated";
}

/**
 * @param {object} input
 * @param {Array<object>} input.salesRows
 * @param {Array<object>} input.receiptRows
 * @param {Array<object>} input.orders submitted sales_orders
 * @param {Map<string, object>|Record<string, object>} input.invoiceMetaByOrderId
 * @param {string} input.today YYYY-MM-DD KSA
 * @param {string} [input.period]
 * @param {string} [input.from]
 * @param {string} [input.to]
 * @param {string} [input.division] empty or All divisions
 */
export function buildMisKsaSalesReport({
  salesRows = [],
  receiptRows = [],
  orders = [],
  invoiceMetaByOrderId = {},
  today,
  period = "last-7",
  from = "",
  to = "",
  division = "",
} = {}) {
  const window = resolveKsaSalesPeriod({ period, today, from, to });
  const divisionFilter = String(division || "").trim();
  const filterOn = Boolean(divisionFilter) && divisionFilter.toLowerCase() !== "all divisions";

  const customerDivisionWeights = new Map();
  const periodCustomers = new Map();
  const priorCustomers = new Map();
  const daily = new Map();
  const divisionSales = new Map();
  const branch = new Map();
  const returnsByCustomer = new Map();
  const monthDivision = new Map();
  const months = [];
  for (let cursor = window.historyFrom.slice(0, 7); cursor <= window.dateTo.slice(0, 7); cursor = shiftMonth(cursor, 1)) {
    months.push(cursor);
  }

  let lastSalesDate = "";
  for (const row of salesRows) {
    const day = dayKey(row.transaction_date);
    if (!day) continue;
    if (day > lastSalesDate) lastSalesDate = day;
    const amount = lineAmountInclVat(row);
    const lineDivision = divisionForSalesLine(row);
    const code = customerKey(row);
    if (code) {
      const weights = customerDivisionWeights.get(code) || {};
      weights[lineDivision] = (weights[lineDivision] || 0) + Math.abs(amount);
      customerDivisionWeights.set(code, weights);
    }
    const ym = day.slice(0, 7);
    if (months.includes(ym)) {
      const key = `${ym}||${lineDivision}`;
      monthDivision.set(key, roundMoney((monthDivision.get(key) || 0) + amount));
    }
  }

  const customerDivision = new Map();
  customerDivisionWeights.forEach((weights, code) => {
    customerDivision.set(code, dominantDivision(weights));
  });

  function customerMatches(code) {
    if (!filterOn) return true;
    return (customerDivision.get(code) || "No division set") === divisionFilter;
  }

  for (const row of salesRows) {
    const day = dayKey(row.transaction_date);
    const code = customerKey(row);
    if (!day || !customerMatches(code)) continue;
    const amount = lineAmountInclVat(row);
    const lineDivision = divisionForSalesLine(row);
    if (inRange(day, window.dateFrom, window.dateTo)) {
      daily.set(day, roundMoney((daily.get(day) || 0) + amount));
      const div = divisionSales.get(lineDivision) || emptyBucket();
      addLine(div, row, amount);
      divisionSales.set(lineDivision, div);
      if (!isCreditNoteTransaction(row) && amount > 0) {
        const branchName = String(row.voucher_type || "").trim() || "No voucher type";
        const branchRow = branch.get(branchName) || { invoices: new Set(), sales: 0 };
        branchRow.sales += amount;
        const voucher = voucherKey(row);
        if (voucher) branchRow.invoices.add(voucher);
        branch.set(branchName, branchRow);
      }
      if (code) {
        const current = periodCustomers.get(code) || {
          customerCode: String(row.customer_code || "").trim(),
          customerName: String(row.customer_name || "").trim(),
          ...emptyBucket(),
        };
        if (!current.customerName && row.customer_name) current.customerName = String(row.customer_name).trim();
        addLine(current, row, amount);
        periodCustomers.set(code, current);
      }
      if (isCreditNoteTransaction(row) || amount < 0) {
        const ret = returnsByCustomer.get(code || voucherKey(row)) || {
          customerCode: String(row.customer_code || "").trim(),
          customerName: String(row.customer_name || "").trim(),
          division: customerDivision.get(code) || lineDivision,
          creditNotes: new Set(),
          returned: 0,
        };
        ret.returned += Math.abs(amount);
        const voucher = voucherKey(row);
        if (voucher) ret.creditNotes.add(voucher);
        returnsByCustomer.set(code || voucherKey(row), ret);
      }
    } else if (inRange(day, window.priorFrom, window.priorTo) && code && !isCreditNoteTransaction(row) && amount > 0) {
      const prior = priorCustomers.get(code) || {
        customerCode: String(row.customer_code || "").trim(),
        customerName: String(row.customer_name || "").trim(),
        lastInvoice: "",
        sales: 0,
      };
      prior.sales += amount;
      if (day > prior.lastInvoice) prior.lastInvoice = day;
      if (!prior.customerName && row.customer_name) prior.customerName = String(row.customer_name).trim();
      priorCustomers.set(code, prior);
    }
  }

  const collectedByCustomer = new Map();
  let collected = 0;
  let priorCollected = 0;
  for (const row of receiptRows) {
    if (!isCollectionReceipt(row)) continue;
    const day = dayKey(row.receipt_date);
    const code = receiptCustomerCode(row);
    if (!customerMatches(code)) continue;
    const amount = toNumber(row.amount);
    if (inRange(day, window.dateFrom, window.dateTo)) {
      collected += amount;
      collectedByCustomer.set(code, (collectedByCustomer.get(code) || 0) + amount);
    } else if (inRange(day, window.priorFrom, window.priorTo)) {
      priorCollected += amount;
    }
  }

  let priorSales = 0;
  let priorReturns = 0;
  let priorInvoices = new Set();
  let priorBuyers = new Set();
  for (const row of salesRows) {
    const day = dayKey(row.transaction_date);
    const code = customerKey(row);
    if (!inRange(day, window.priorFrom, window.priorTo) || !customerMatches(code)) continue;
    const amount = lineAmountInclVat(row);
    if (isCreditNoteTransaction(row) || amount < 0) priorReturns += Math.abs(amount);
    else if (amount > 0) {
      priorSales += amount;
      const voucher = voucherKey(row);
      if (voucher) priorInvoices.add(voucher);
      if (code) priorBuyers.add(code);
    }
  }

  const customers = [...periodCustomers.values()]
    .map((row) => {
      const code = String(row.customerCode || "").trim().toUpperCase();
      return {
        customerCode: row.customerCode,
        customerName: row.customerName,
        division: customerDivision.get(code) || "No division set",
        invoices: row.invoices.size,
        lastInvoice: row.lastInvoice,
        sales: roundMoney(row.sales),
        returns: roundMoney(row.returns),
        net: roundMoney(row.net),
      };
    })
    .sort((a, b) => b.net - a.net || a.customerName.localeCompare(b.customerName));

  const netSales = roundMoney(customers.reduce((sum, row) => sum + row.net, 0));
  const grossSales = roundMoney(customers.reduce((sum, row) => sum + row.sales, 0));
  const returnsTotal = roundMoney(customers.reduce((sum, row) => sum + row.returns, 0));
  const invoiceCount = customers.reduce((sum, row) => sum + row.invoices, 0);
  const buyers = customers.filter((row) => row.sales > 0).length;
  const priorNet = roundMoney(priorSales - priorReturns);

  customers.forEach((row) => {
    row.share = shareOf(row.net, netSales);
  });

  const lapsedAll = [...priorCustomers.entries()]
    .filter(([code]) => !periodCustomers.get(code)?.sales)
    .map(([code, row]) => ({
      customerCode: row.customerCode,
      customerName: row.customerName,
      division: customerDivision.get(code) || "No division set",
      lastInvoice: row.lastInvoice,
      salesThen: roundMoney(row.sales),
    }))
    .sort((a, b) => b.salesThen - a.salesThen);

  const divisions = [...divisionSales.entries()]
    .map(([name, row]) => ({
      division: name,
      invoices: row.invoices.size,
      sales: roundMoney(row.sales),
      returns: roundMoney(row.returns),
      returnedPct: row.sales ? Math.round((row.returns / row.sales) * 1000) / 10 : null,
      net: roundMoney(row.net),
      share: shareOf(row.net, netSales),
      collected: 0,
    }))
    .sort((a, b) => b.net - a.net);

  const divisionCollected = new Map();
  collectedByCustomer.forEach((amount, code) => {
    const name = customerDivision.get(code) || "No division set";
    divisionCollected.set(name, (divisionCollected.get(name) || 0) + amount);
  });
  divisions.forEach((row) => {
    row.collected = roundMoney(divisionCollected.get(row.division) || 0);
    divisionCollected.delete(row.division);
  });
  divisionCollected.forEach((amount, name) => {
    if (filterOn && name !== divisionFilter) return;
    divisions.push({
      division: name,
      invoices: 0,
      sales: 0,
      returns: 0,
      returnedPct: null,
      net: 0,
      share: 0,
      collected: roundMoney(amount),
    });
  });

  const divisionNames = [...new Set([
    ...divisions.map((row) => row.division),
    ...months.flatMap((ym) => [...monthDivision.keys()]
      .filter((key) => key.startsWith(`${ym}||`))
      .map((key) => key.split("||")[1])),
  ])].sort();

  const monthRows = divisionNames
    .filter((name) => !filterOn || name === divisionFilter)
    .map((name) => {
      const values = {};
      let total = 0;
      months.forEach((ym) => {
        const value = roundMoney(monthDivision.get(`${ym}||${name}`) || 0);
        values[ym] = value;
        total += value;
      });
      return { division: name, values, total: roundMoney(total) };
    })
    .filter((row) => row.total !== 0 || divisions.some((item) => item.division === row.division));

  const returns = [...returnsByCustomer.values()]
    .map((row) => {
      const code = String(row.customerCode || "").trim().toUpperCase();
      const sales = periodCustomers.get(code)?.sales || 0;
      return {
        customerCode: row.customerCode,
        customerName: row.customerName,
        division: row.division,
        creditNotes: row.creditNotes.size,
        returned: roundMoney(row.returned),
        sales: roundMoney(sales),
        returnedPct: sales ? Math.round((row.returned / sales) * 1000) / 10 : null,
        soldEarlier: !(sales > 0),
      };
    })
    .sort((a, b) => b.returned - a.returned);

  const metaOf = (order) => {
    const id = String(order?.id || "");
    if (invoiceMetaByOrderId instanceof Map) return invoiceMetaByOrderId.get(id) || null;
    return invoiceMetaByOrderId?.[id] || null;
  };

  const salesmanMap = new Map();
  function salesmanRow(name) {
    const key = name.toLowerCase();
    if (!salesmanMap.has(key)) {
      salesmanMap.set(key, {
        salesman: name,
        ordersPlaced: 0,
        invoiced: 0,
        invoicedAmount: 0,
        creditNotes: 0,
        pendingNow: 0,
        pendingAmount: 0,
      });
    }
    return salesmanMap.get(key);
  }

  const pendingOrders = [];
  for (const order of orders) {
    const meta = metaOf(order);
    const name = salesmanLabel(order);
    const row = salesmanRow(name);
    const placed = orderDay(order);
    if (inRange(placed, window.dateFrom, window.dateTo)) row.ordersPlaced += 1;
    const invoicedOn = invoiceDay(meta);
    if (hasUploadedInvoice(meta) && inRange(invoicedOn, window.dateFrom, window.dateTo)) {
      row.invoiced += 1;
      row.invoicedAmount += toNumber(order.total_value);
    }
    if (isOpenSubmittedOrder(order, meta)) {
      const amount = toNumber(order.total_value);
      row.pendingNow += 1;
      row.pendingAmount += amount;
      const status = String(meta?.status || "").trim() || "Invoice not uploaded";
      pendingOrders.push({
        orderId: order.id,
        orderNumber: String(order.order_number || "").trim(),
        customerCode: String(order.customer_code || "").trim(),
        customerName: String(order.customer_name || "").trim(),
        salesman: name,
        placed,
        waitingDays: placed ? Math.max(0, daysBetween(placed, today)) : 0,
        amount: roundMoney(amount),
        status,
        bucket: pendingOrderBucket(status),
        lastWord: lastWord(meta),
      });
    }
  }

  for (const row of salesRows) {
    const day = dayKey(row.transaction_date);
    if (!inRange(day, window.dateFrom, window.dateTo)) continue;
    if (!isCreditNoteTransaction(row) && lineAmountInclVat(row) >= 0) continue;
    const name = String(row.salesman_name || row.salesman_code || "Not stated").trim() || "Not stated";
    salesmanRow(name).creditNotes += Math.abs(lineAmountInclVat(row));
  }

  const salesmen = [...salesmanMap.values()]
    .map((row) => ({
      ...row,
      invoicedAmount: roundMoney(row.invoicedAmount),
      average: row.invoiced ? roundMoney(row.invoicedAmount / row.invoiced) : null,
      creditNotes: roundMoney(row.creditNotes),
      pendingAmount: roundMoney(row.pendingAmount),
    }))
    .filter((row) => row.ordersPlaced || row.invoiced || row.pendingNow || row.creditNotes)
    .sort((a, b) => b.invoicedAmount - a.invoicedAmount || b.pendingAmount - a.pendingAmount);

  pendingOrders.sort((a, b) => b.amount - a.amount || b.waitingDays - a.waitingDays);

  const days = [];
  for (let day = window.dateFrom; day <= window.dateTo; day = addDays(day, 1)) {
    days.push({ date: day, net: roundMoney(daily.get(day) || 0) });
  }

  const branchRows = [...branch.entries()]
    .map(([name, row]) => ({
      branch: name,
      invoices: row.invoices.size,
      sales: roundMoney(row.sales),
    }))
    .sort((a, b) => b.sales - a.sales);

  const divisionOptions = [...new Set([
    ...[...customerDivision.values()],
    ...divisions.map((row) => row.division),
  ])].filter(Boolean).sort();

  return {
    period: window,
    division: filterOn ? divisionFilter : "",
    divisionOptions,
    lastSalesDate,
    amountsIncludeVat: true,
    headline: {
      netSales,
      netSalesChangePct: pctChange(netSales, priorNet),
      invoices: invoiceCount,
      invoicesChangePct: pctChange(invoiceCount, priorInvoices.size),
      averageInvoice: invoiceCount ? roundMoney(grossSales / invoiceCount) : 0,
      averageInvoiceChangePct: pctChange(
        invoiceCount ? grossSales / invoiceCount : 0,
        priorInvoices.size ? priorSales / priorInvoices.size : 0,
      ),
      customersWhoBought: buyers,
      customersChangePct: pctChange(buyers, priorBuyers.size),
      returnedPct: grossSales ? Math.round((returnsTotal / grossSales) * 1000) / 10 : 0,
      returnsTotal,
      priorReturnedPct: priorSales ? Math.round((priorReturns / priorSales) * 1000) / 10 : 0,
      collected: roundMoney(collected),
      collectedChangePct: pctChange(collected, priorCollected),
      grossSales,
      priorNet,
    },
    days,
    divisionShare: divisions
      .filter((row) => row.sales > 0)
      .map((row) => ({ division: row.division, sales: row.sales, share: shareOf(row.sales, grossSales) })),
    branches: branchRows,
    customers,
    topCustomerShare: shareOf(
      customers.slice(0, 12).reduce((sum, row) => sum + Math.max(0, row.net), 0),
      netSales,
    ),
    lapsedCount: lapsedAll.length,
    lapsed: lapsedAll.slice(0, 25),
    divisions,
    months,
    monthRows,
    returns,
    creditNoteCount: returns.reduce((sum, row) => sum + row.creditNotes, 0),
    salesmen,
    pendingOrders,
    pendingAmount: roundMoney(pendingOrders.reduce((sum, row) => sum + row.amount, 0)),
  };
}
