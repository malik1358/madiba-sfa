import {
  ANNUAL_REBATE_BUCKETS,
  ANNUAL_REBATE_BUCKET_LABELS,
  ANNUAL_REBATE_SCHEME_2027,
  simulateAnnualRebateScheme,
} from "./annualRebateScheme.js";
import {
  buildOutstandingRow,
  normalizeCode,
  toNumber,
} from "./outstanding.js";

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function accountCodeFromOutstandingRow(row = {}) {
  const code = normalizeCode(row?.customer_code);
  if (code && /\d/.test(code) && !/\s/.test(code)) return code;
  const fromName = String(row?.customer_name || "").trim().match(/^([A-Z0-9]+)\b/i);
  if (fromName?.[1] && /\d/.test(fromName[1])) return normalizeCode(fromName[1]);
  return code;
}

/**
 * Collapse outstanding dataset rows to one balance per account code.
 */
export function aggregateOutstandingBalances(dataset) {
  const byCode = new Map();
  const sourceRows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  sourceRows.forEach((raw) => {
    const row = buildOutstandingRow(raw);
    const code = accountCodeFromOutstandingRow(row);
    if (!code) return;
    const outstanding = toNumber(row.total_outstanding);
    if (outstanding <= 0) return;
    const current = byCode.get(code) || {
      customerCode: code,
      customerName: "",
      outstanding: 0,
      salesman: "",
      openInvoices: 0,
    };
    current.outstanding = roundMoney(current.outstanding + outstanding);
    current.openInvoices += toNumber(row.open_invoices);
    if (!current.customerName && row.customer_name) current.customerName = row.customer_name;
    if (!current.salesman && row.salesman) current.salesman = row.salesman;
    byCode.set(code, current);
  });
  return byCode;
}

/**
 * Group sales lines by normalized customer_code for rebate simulation.
 */
export function groupSalesRowsByCustomer(rows = []) {
  const byCode = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const code = normalizeCode(row?.customer_code);
    if (!code) return;
    const current = byCode.get(code) || {
      customerCode: code,
      customerName: String(row?.customer_name || "").trim(),
      rows: [],
    };
    if (!current.customerName && row?.customer_name) {
      current.customerName = String(row.customer_name).trim();
    }
    current.rows.push(row);
    byCode.set(code, current);
  });
  return byCode;
}

function bucketAmount(simulation, key) {
  const match = (simulation?.buckets || []).find((row) => row.key === key);
  return {
    sales: roundMoney(match?.creditSales),
    rebate: roundMoney(match?.rebate),
    ratePercent: Number(match?.ratePercent) || 0,
    tierTarget: Number(match?.tierTarget) || 0,
  };
}

/**
 * Join outstanding balances with per-customer rebate simulations.
 * Default: only customers with outstanding > 0 (collection offer list).
 */
export function buildOutstandingAnnualRebateRows({
  outstandingByCode,
  salesByCode,
  year = 2026,
  scheme = ANNUAL_REBATE_SCHEME_2027,
  onlyWithOutstanding = true,
  onlyWithRebate = false,
} = {}) {
  const codes = new Set([
    ...[...(outstandingByCode?.keys?.() || [])],
    ...((onlyWithOutstanding ? [] : [...(salesByCode?.keys?.() || [])])),
  ]);

  if (!onlyWithOutstanding) {
    (salesByCode?.keys?.() ? [...salesByCode.keys()] : []).forEach((code) => codes.add(code));
  }

  const rows = [];
  codes.forEach((code) => {
    const outstanding = outstandingByCode?.get?.(code);
    const outstandingAmount = roundMoney(outstanding?.outstanding);
    if (onlyWithOutstanding && outstandingAmount <= 0) return;

    const salesGroup = salesByCode?.get?.(code);
    const simulation = simulateAnnualRebateScheme({
      rows: salesGroup?.rows || [],
      customerCode: code,
      customerName: outstanding?.customerName || salesGroup?.customerName || "",
      year,
      scheme,
    });
    const rebateTotal = roundMoney(simulation.rebateTotal);
    if (onlyWithRebate && rebateTotal <= 0) return;

    const cosmetic = bucketAmount(simulation, "cosmetic");
    const paper = bucketAmount(simulation, "paper");
    const gloves = bucketAmount(simulation, "glovesAndLighter");
    const local = bucketAmount(simulation, "localItems");
    const coveragePct = outstandingAmount > 0
      ? roundMoney((rebateTotal / outstandingAmount) * 100)
      : 0;

    rows.push({
      customerCode: code,
      customerName: simulation.customerName || outstanding?.customerName || salesGroup?.customerName || "",
      salesman: outstanding?.salesman || "",
      outstanding: outstandingAmount,
      openInvoices: Number(outstanding?.openInvoices) || 0,
      creditSalesTotal: roundMoney(simulation.creditSalesTotal),
      cashSalesExcluded: roundMoney(simulation.cashSalesExcluded),
      unmappedCreditSales: roundMoney(simulation.unmappedCreditSales),
      rebateTotal,
      coveragePct,
      afterRebateOutstanding: roundMoney(Math.max(0, outstandingAmount - rebateTotal)),
      cosmeticSales: cosmetic.sales,
      cosmeticRebate: cosmetic.rebate,
      cosmeticRatePercent: cosmetic.ratePercent,
      paperSales: paper.sales,
      paperRebate: paper.rebate,
      paperRatePercent: paper.ratePercent,
      glovesSales: gloves.sales,
      glovesRebate: gloves.rebate,
      glovesRatePercent: gloves.ratePercent,
      localSales: local.sales,
      localRebate: local.rebate,
      localRatePercent: local.ratePercent,
      buckets: simulation.buckets,
    });
  });

  rows.sort((left, right) => (
    right.rebateTotal - left.rebateTotal
    || right.outstanding - left.outstanding
    || left.customerCode.localeCompare(right.customerCode)
  ));

  const totals = rows.reduce((acc, row) => {
    acc.customers += 1;
    acc.outstanding = roundMoney(acc.outstanding + row.outstanding);
    acc.creditSalesTotal = roundMoney(acc.creditSalesTotal + row.creditSalesTotal);
    acc.rebateTotal = roundMoney(acc.rebateTotal + row.rebateTotal);
    acc.customersWithRebate += row.rebateTotal > 0 ? 1 : 0;
    return acc;
  }, {
    customers: 0,
    customersWithRebate: 0,
    outstanding: 0,
    creditSalesTotal: 0,
    rebateTotal: 0,
  });

  return {
    schemeYear: scheme.yearLabel,
    simulationYear: Number(year),
    note: scheme.note,
    bucketLabels: { ...ANNUAL_REBATE_BUCKET_LABELS },
    bucketKeys: [...ANNUAL_REBATE_BUCKETS],
    rows,
    totals,
  };
}
