import test from "node:test";
import assert from "node:assert/strict";

import {
  INCENTIVE_RATES,
  INCENTIVE_RATES_BEFORE_OTHER_CUTOVER,
  buildCustomerIncentiveRows,
  buildInvoiceCategoryProfiles,
  buildSalesmanIncentiveReport,
  classifyIncentiveCategory,
  collectorIncentiveTier,
  mergeIncentivePeopleOptions,
  collectIncentiveTeamCodes,
  collectionIncentiveTier,
  computeGrowthIncentive,
  filterIncentiveSalesmanOptions,
  incentiveMonthRange,
  isExcludedIncentiveSalesman,
  parseIncentiveMonth,
  resolveIncentiveRates,
  resolveIncentiveViewerScope,
  resolvePeakMonthlySales,
  shiftIncentiveMonth,
} from "../app/lib/salesmanIncentive.js";

function salesLine(overrides = {}) {
  return {
    transaction_date: "2026-03-02",
    voucher_number: "S/1",
    voucher_type: "Sales",
    customer_code: "C001",
    customer_name: "Alpha Trading",
    salesman_code: "S01",
    salesman_name: "Ali",
    item_code: "IT1",
    item_name: "A4 Paper",
    category: "Office Supplies",
    quantity: 1,
    sales_amount: 100,
    ...overrides,
  };
}

const MIXED_INVOICE = [
  salesLine(),
  salesLine({ item_code: "IT2", item_name: "Tissue Roll", category: "Tissue" }),
];

const ELECTRONICS_INVOICE = [
  salesLine({ item_code: "IT3", item_name: "Calculator", category: "Electronics", sales_amount: 100 }),
];

/** RC / DC / JC voucher prefixes mark a cash deal. */
const CASH_INVOICE = [
  salesLine({ voucher_number: "RC/12" }),
  salesLine({ voucher_number: "RC/12", item_code: "IT2", item_name: "Tissue Roll", category: "Tissue" }),
];

test("classifyIncentiveCategory separates office supplies, building material, electronics/local and other", () => {
  assert.equal(classifyIncentiveCategory({ category: "Office Supplies" }), "officeSupplies");
  assert.equal(classifyIncentiveCategory({ category: "Building Material" }), "buildingMaterial");
  assert.equal(classifyIncentiveCategory({ category: "Electronics" }), "electronics");
  assert.equal(classifyIncentiveCategory({ category: "إلكترونيات" }), "electronics");
  assert.equal(classifyIncentiveCategory({ category: "Tissue", local_import: "Local" }), "electronics");
  assert.equal(classifyIncentiveCategory({ category: "Tissue", local_import: "Import" }), "other");
  assert.equal(classifyIncentiveCategory({ category: "Tissue" }), "other");
  assert.equal(classifyIncentiveCategory({}), "other");
});

test("collectionIncentiveTier follows the scheme day buckets", () => {
  assert.deepEqual(
    collectionIncentiveTier(35, { category: "officeSupplies" }),
    { key: "officeSuppliesFast", rate: INCENTIVE_RATES.officeSuppliesFast },
  );
  assert.equal(collectionIncentiveTier(36, { category: "officeSupplies" }).rate, 0);

  assert.equal(collectionIncentiveTier(35, { category: "electronics" }).rate, INCENTIVE_RATES.electronicsFast);
  assert.equal(collectionIncentiveTier(36, { category: "electronics" }).rate, INCENTIVE_RATES.electronicsSlow);
  assert.equal(collectionIncentiveTier(60, { category: "electronics" }).rate, INCENTIVE_RATES.electronicsSlow);
  assert.equal(collectionIncentiveTier(61, { category: "electronics" }).rate, 0);

  assert.equal(collectionIncentiveTier(0, { asOfDate: "2026-12-01" }).rate, INCENTIVE_RATES.otherFast);
  assert.equal(collectionIncentiveTier(35, { asOfDate: "2026-12-01" }).rate, INCENTIVE_RATES.otherFast);
  assert.equal(collectionIncentiveTier(36, { asOfDate: "2026-12-01" }).rate, INCENTIVE_RATES.otherSlow);
  assert.equal(collectionIncentiveTier(60, { asOfDate: "2026-12-01" }).rate, INCENTIVE_RATES.otherSlow);
  assert.equal(collectionIncentiveTier(35, { asOfDate: "2026-11-30" }).rate, INCENTIVE_RATES_BEFORE_OTHER_CUTOVER.otherFast);
  assert.equal(collectionIncentiveTier(50, { asOfDate: "2026-11-30" }).rate, INCENTIVE_RATES_BEFORE_OTHER_CUTOVER.otherSlow);
  assert.equal(collectionIncentiveTier(61).rate, 0);
  assert.equal(collectionIncentiveTier(null).rate, 0);
  assert.equal(resolveIncentiveRates("2026-11-30").otherFast, 0.01);
  assert.equal(resolveIncentiveRates("2026-12-01").otherFast, 0.02);
});

test("cash deals ignore category rates and expire after 3 days", () => {
  assert.deepEqual(
    collectionIncentiveTier(3, { cashDeal: true, category: "other" }),
    { key: "cashFast", rate: INCENTIVE_RATES.cashFast },
  );
  assert.equal(collectionIncentiveTier(0, { cashDeal: true }).rate, INCENTIVE_RATES.cashFast);
  assert.equal(collectionIncentiveTier(4, { cashDeal: true, category: "other" }).rate, 0);
  assert.equal(collectionIncentiveTier(4, { cashDeal: true, category: "electronics" }).rate, 0);
});

test("buildInvoiceCategoryProfiles splits office supplies from other categories", () => {
  const profiles = buildInvoiceCategoryProfiles([...MIXED_INVOICE, ...ELECTRONICS_INVOICE]);
  const profile = profiles.get("2026-03-02::S/1");

  assert.equal(profile.office_excl, 100);
  assert.equal(profile.electronics_excl, 100);
  assert.equal(profile.other_excl, 100);
  assert.equal(profile.total_excl, 300);
  assert.equal(Number(profile.total_incl.toFixed(2)), 345);
  assert.equal(profile.is_cash, false);
  assert.equal(profile.salesman_code, "S01");
});

test("buildInvoiceCategoryProfiles flags RC / DC / JC vouchers as cash deals", () => {
  const profiles = buildInvoiceCategoryProfiles(CASH_INVOICE);
  assert.equal(profiles.get("2026-03-02::RC/12").is_cash, true);
});

test("buildInvoiceCategoryProfiles ignores credit notes", () => {
  const profiles = buildInvoiceCategoryProfiles([
    ...MIXED_INVOICE,
    salesLine({ voucher_number: "CN/7", voucher_type: "Credit Note", sales_amount: 50 }),
  ]);
  assert.equal(profiles.size, 1);
});

test("collection within 35 days pays 0.25% on office supplies and 1% on other categories", () => {
  const [row] = buildCustomerIncentiveRows({
    customerCode: "C001",
    customerName: "Alpha Trading",
    transactions: MIXED_INVOICE,
    receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });

  assert.equal(row.days, 30);
  assert.equal(row.collected_amount, 230);
  assert.equal(row.office_base, 100);
  assert.equal(row.other_base, 100);
  assert.equal(row.office_incentive, 0.25);
  assert.equal(row.other_incentive, 1);
  assert.equal(row.incentive, 1.25);
});

test("collection between 36 and 60 days pays 0.5% on other categories only", () => {
  const [row] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: MIXED_INVOICE,
    receipts: [{ receipt_date: "2026-04-21", amount: 230, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });

  assert.equal(row.days, 50);
  assert.equal(row.office_incentive, 0);
  assert.equal(row.other_incentive, 0.5);
  assert.equal(row.incentive, 0.5);
});

test("collection after 60 days earns nothing but is still reported", () => {
  const [row] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: MIXED_INVOICE,
    receipts: [{ receipt_date: "2026-05-11", amount: 230, vch_no: "R/9" }],
    fromDate: "2026-05-01",
    toDate: "2026-05-31",
  });

  assert.equal(row.days, 70);
  assert.equal(row.incentive, 0);
  assert.equal(row.office_base + row.other_base, 200);
});

test("only receipts inside the report month are counted", () => {
  const rows = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: MIXED_INVOICE,
    receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
    fromDate: "2026-05-01",
    toDate: "2026-05-31",
  });
  assert.equal(rows.length, 0);
});

test("an October collection of a September invoice is credited in October", () => {
  const septemberInvoice = [
    salesLine({ transaction_date: "2026-09-10", voucher_number: "NFD/1", category: "Tissue", sales_amount: 1000 }),
  ];
  const receipts = [{ receipt_date: "2026-10-05", amount: 1150, vch_no: "1935" }];
  const customers = [{ customerCode: "C001", customerName: "Alpha", transactions: septemberInvoice, receipts }];

  const september = buildSalesmanIncentiveReport({ month: "2026-09", customers });
  const october = buildSalesmanIncentiveReport({ month: "2026-10", customers });

  assert.equal(september.rows.length, 0);
  assert.equal(september.totals.collection_incentive, 0);
  assert.equal(october.rows.length, 1);
  assert.equal(october.rows[0].invoice_date, "2026-09-10");
  assert.equal(october.rows[0].receipt_date, "2026-10-05");
  assert.equal(october.rows[0].days, 25);
  assert.equal(october.totals.collected_amount, 1150);
  assert.equal(october.totals.collection_incentive, 10);
});

test("a later invoice cannot pull an earlier collection into that sales month", () => {
  const septemberInvoice = salesLine({
    transaction_date: "2026-09-10",
    voucher_number: "NFD/1",
    category: "Tissue",
    sales_amount: 1000,
  });
  const octoberInvoice = salesLine({
    transaction_date: "2026-10-12",
    voucher_number: "RNFD/560",
    category: "Tissue",
    sales_amount: 1000,
  });
  const receipts = [{ receipt_date: "2026-09-24", amount: 1150, vch_no: "1813" }];

  const beforeLaterSale = buildSalesmanIncentiveReport({
    month: "2026-09",
    customers: [{ customerCode: "C001", transactions: [septemberInvoice], receipts }],
  });
  const afterLaterSale = buildSalesmanIncentiveReport({
    month: "2026-09",
    customers: [{ customerCode: "C001", transactions: [septemberInvoice, octoberInvoice], receipts }],
  });

  assert.equal(beforeLaterSale.rows.length, 1);
  assert.equal(beforeLaterSale.rows[0].voucher_number, "NFD/1");
  assert.equal(beforeLaterSale.rows[0].receipt_date, "2026-09-24");
  assert.equal(afterLaterSale.totals.collection_incentive, beforeLaterSale.totals.collection_incentive);
  assert.equal(afterLaterSale.totals.collected_amount, beforeLaterSale.totals.collected_amount);
  assert.equal(afterLaterSale.rows.some((row) => row.voucher_number === "RNFD/560"), false);

  const octoberOnly = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: [octoberInvoice],
    receipts,
    fromDate: "2026-09-01",
    toDate: "2026-09-30",
  });
  assert.equal(octoberOnly.length, 0);
});

test("electronics pays 0.40% within 35 days and 0.20% within 60 days", () => {
  const [fast] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: ELECTRONICS_INVOICE,
    receipts: [{ receipt_date: "2026-04-01", amount: 115, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.equal(fast.days, 30);
  assert.equal(fast.electronics_base, 100);
  assert.equal(fast.electronics_incentive, 0.4);
  assert.equal(fast.incentive, 0.4);

  const [slow] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: ELECTRONICS_INVOICE,
    receipts: [{ receipt_date: "2026-04-21", amount: 115, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.equal(slow.days, 50);
  assert.equal(slow.incentive, 0.2);

  const [late] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: ELECTRONICS_INVOICE,
    receipts: [{ receipt_date: "2026-05-11", amount: 115, vch_no: "R/9" }],
    fromDate: "2026-05-01",
    toDate: "2026-05-31",
  });
  assert.equal(late.incentive, 0);
  assert.equal(late.electronics_tier, "late");
});

test("building material collections are omitted from incentive rows", () => {
  const invoice = [
    salesLine({
      item_code: "BM1",
      item_name: "Plywood sheet",
      category: "Building Material",
      sales_amount: 1000,
    }),
  ];
  const rows = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: invoice,
    receipts: [{ receipt_date: "2026-04-01", amount: 1150, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.deepEqual(rows, []);
  assert.equal(collectionIncentiveTier(10, { category: "buildingMaterial" }).rate, 0);
});

test("mixed invoice drops only the building material share", () => {
  const invoice = [
    salesLine({ sales_amount: 100 }),
    salesLine({
      item_code: "BM1",
      item_name: "Plywood sheet",
      category: "Building Material",
      sales_amount: 900,
    }),
  ];
  const [row] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: invoice,
    receipts: [{ receipt_date: "2026-04-01", amount: 1150, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.equal(row.office_base, 100);
  assert.equal(row.other_base, 0);
  assert.equal(row.base, 100);
  assert.equal(row.office_incentive, 0.25);
});

test("Local items share the electronics rates", () => {
  const localInvoice = [
    salesLine({
      item_code: "LP1",
      item_name: "Local Tissue",
      category: "Tissue",
      local_import: "Local",
      sales_amount: 100,
    }),
  ];
  const [row] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: localInvoice,
    receipts: [{ receipt_date: "2026-04-01", amount: 115, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.equal(row.electronics_base, 100);
  assert.equal(row.other_base, 0);
  assert.equal(row.electronics_incentive, 0.4);
  assert.equal(row.electronics_tier, "electronicsFast");
});

test("partial payments use the invoice last payment date for days, not each installment", () => {
  const invoice = [
    salesLine({ category: "Tissue", sales_amount: 1000 }),
  ];
  const receipts = [
    { receipt_date: "2026-04-01", amount: 575, vch_no: "R/1" },
    { receipt_date: "2026-04-21", amount: 575, vch_no: "R/2" },
  ];
  const rows = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: invoice,
    receipts,
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].days, 50);
  assert.equal(rows[1].days, 50);
  assert.equal(rows[0].last_payment_date, "2026-04-21");
  assert.equal(rows[1].last_payment_date, "2026-04-21");
  assert.equal(rows[0].other_tier, "otherSlow");
  assert.equal(rows[1].other_tier, "otherSlow");
  assert.equal(rows[0].other_incentive, 2.5);
  assert.equal(rows[1].other_incentive, 2.5);
});

test("Other rates rise to 2% / 1% for receipts on or after 1 Dec 2026", () => {
  const invoice = [
    salesLine({
      transaction_date: "2026-11-01",
      category: "Tissue",
      sales_amount: 1000,
    }),
  ];
  const [decFast] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: invoice,
    receipts: [{ receipt_date: "2026-12-05", amount: 1150, vch_no: "R/12" }],
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
  });
  assert.equal(decFast.days, 34);
  assert.equal(decFast.other_incentive, 20);
  assert.equal(decFast.other_tier, "otherFast");

  const [decSlow] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: invoice,
    receipts: [{ receipt_date: "2026-12-20", amount: 1150, vch_no: "R/20" }],
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
  });
  assert.equal(decSlow.days, 49);
  assert.equal(decSlow.other_incentive, 10);
  assert.equal(decSlow.other_tier, "otherSlow");
});

test("cash deals pay 0.20% on the whole invoice within 3 days and nothing after", () => {
  const [fast] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: CASH_INVOICE,
    receipts: [{ receipt_date: "2026-03-04", amount: 230, vch_no: "R/1" }],
    fromDate: "2026-03-01",
    toDate: "2026-03-31",
  });
  assert.equal(fast.is_cash, true);
  assert.equal(fast.days, 2);
  assert.equal(fast.cash_base, 200);
  assert.equal(fast.office_base, 0);
  assert.equal(fast.other_base, 0);
  assert.equal(fast.incentive, 0.4);
  assert.equal(fast.primary_tier, "cashFast");

  const [late] = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: CASH_INVOICE,
    receipts: [{ receipt_date: "2026-03-07", amount: 230, vch_no: "R/1" }],
    fromDate: "2026-03-01",
    toDate: "2026-03-31",
  });
  assert.equal(late.days, 5);
  assert.equal(late.cash_base, 200);
  assert.equal(late.incentive, 0);
  assert.equal(late.cash_tier, "late");
});

test("computeGrowthIncentive pays 0.5% of a positive delta only", () => {
  assert.deepEqual(computeGrowthIncentive(1000, 800), {
    currentMonthSales: 1000,
    benchmarkSales: 800,
    salesDelta: 200,
    growthIncentive: 1,
  });
  assert.equal(computeGrowthIncentive(800, 1000).growthIncentive, 0);
});

test("resolvePeakMonthlySales takes the best earlier month, never the current one", () => {
  const byMonth = new Map([
    ["2026-01", 500],
    ["2026-02", 900],
    ["2026-03", 300],
    ["2026-04", 5000],
  ]);
  assert.deepEqual(
    resolvePeakMonthlySales(byMonth, "2026-04"),
    { peakMonth: "2026-02", peakSales: 900, hasHistory: true },
  );
});

test("resolvePeakMonthlySales floors at zero when there is no positive history", () => {
  assert.deepEqual(
    resolvePeakMonthlySales(new Map([["2026-03", -200]]), "2026-04"),
    { peakMonth: "", peakSales: 0, hasHistory: true },
  );
  assert.deepEqual(
    resolvePeakMonthlySales(new Map(), "2026-04"),
    { peakMonth: "", peakSales: 0, hasHistory: false },
  );
});

test("a salesman's first month earns no growth incentive", () => {
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [],
    monthlySalesBySalesman: new Map([["S99", new Map([["2026-04", 400000]])]]),
  });

  const [summary] = report.salesmen;
  assert.equal(summary.salesman_code, "S99");
  assert.equal(summary.has_sales_history, false);
  assert.equal(summary.current_month_sales, 400000);
  assert.equal(summary.peak_month_sales, 0);
  assert.equal(summary.sales_delta, 0);
  assert.equal(summary.growth_incentive, 0);
});

test("the month after the first one is measured against that first month", () => {
  const report = buildSalesmanIncentiveReport({
    month: "2026-05",
    customers: [],
    monthlySalesBySalesman: new Map([
      ["S99", new Map([["2026-04", 400000], ["2026-05", 450000]])],
    ]),
  });

  const [summary] = report.salesmen;
  assert.equal(summary.has_sales_history, true);
  assert.equal(summary.peak_month, "2026-04");
  assert.equal(summary.sales_delta, 50000);
  assert.equal(summary.growth_incentive, 250);
});

test("computeGrowthIncentive pays nothing without history", () => {
  assert.deepEqual(computeGrowthIncentive(1000, 0, { hasHistory: false }), {
    currentMonthSales: 1000,
    benchmarkSales: 0,
    salesDelta: 0,
    growthIncentive: 0,
  });
});

test("growth incentive is measured against the all-time best month", () => {
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [],
    monthlySalesBySalesman: new Map([
      ["S01", new Map([["2025-06", 9000], ["2026-03", 1000], ["2026-04", 10000]])],
    ]),
  });

  const [summary] = report.salesmen;
  assert.equal(summary.peak_month, "2025-06");
  assert.equal(summary.peak_month_sales, 9000);
  assert.equal(summary.sales_delta, 1000);
  assert.equal(summary.growth_incentive, 5);
});

test("beating last month but not the record pays no growth incentive", () => {
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [],
    monthlySalesBySalesman: new Map([
      ["S01", new Map([["2025-06", 9000], ["2026-03", 1000], ["2026-04", 2000]])],
    ]),
  });
  assert.equal(report.salesmen[0].growth_incentive, 0);
  assert.equal(report.salesmen[0].sales_delta, -7000);
});

test("TRENDYOL, NOON, Zia, and Asrar are excluded from the incentive report", () => {
  assert.equal(isExcludedIncentiveSalesman({ salesman_code: "TRENDYOL" }), true);
  assert.equal(isExcludedIncentiveSalesman({ salesman_name: "noon" }), true);
  assert.equal(isExcludedIncentiveSalesman({ salesman_code: "ZIA" }), true);
  assert.equal(isExcludedIncentiveSalesman({ salesman_name: "Asrar Ahmed" }), true);
  assert.equal(isExcludedIncentiveSalesman({ salesman_name: "Ashrar" }), true);
  assert.equal(isExcludedIncentiveSalesman({ salesman_code: "S01", salesman_name: "Ali" }), false);
  assert.equal(isExcludedIncentiveSalesman({ salesman_name: "Ahmed Nabil" }), false);
  assert.equal(isExcludedIncentiveSalesman({}), false);

  const trendyol = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [{
      customerCode: "C001",
      transactions: MIXED_INVOICE.map((row) => ({
        ...row,
        salesman_code: "TRENDYOL",
        salesman_name: "TRENDYOL",
      })),
      receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
    }],
  });
  assert.deepEqual(trendyol.salesmen, []);
  assert.deepEqual(trendyol.rows, []);

  const zia = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [{
      customerCode: "C001",
      transactions: MIXED_INVOICE.map((row) => ({
        ...row,
        salesman_code: "ZIA",
        salesman_name: "Zia",
      })),
      receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
    }],
  });
  assert.deepEqual(zia.salesmen, []);
  assert.deepEqual(zia.rows, []);
});

test("a receipt settles an old invoice regardless of how old the bill is", () => {
  const rows = buildCustomerIncentiveRows({
    customerCode: "C001",
    transactions: [salesLine({ transaction_date: "2023-01-10", voucher_number: "S/9" })],
    receipts: [{ receipt_date: "2026-04-15", amount: 115, vch_no: "R/9" }],
    fromDate: "2026-04-01",
    toDate: "2026-04-30",
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoice_date, "2023-01-10");
  assert.equal(rows[0].office_base, 100);
  assert.equal(rows[0].incentive, 0);
  assert.equal(rows[0].primary_tier, "late");
});

test("month helpers resolve the report window", () => {
  assert.equal(parseIncentiveMonth("2026-04-17"), "2026-04");
  assert.equal(parseIncentiveMonth("", "2026-02-09"), "2026-02");
  assert.throws(() => parseIncentiveMonth("nope"), /Invalid month/);
  assert.equal(shiftIncentiveMonth("2026-01", -1), "2025-12");
  assert.deepEqual(incentiveMonthRange("2026-02"), { from: "2026-02-01", to: "2026-02-28" });
});

test("buildSalesmanIncentiveReport combines collection and growth incentive", () => {
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [
      {
        customerCode: "C001",
        customerName: "Alpha Trading",
        transactions: [
          ...MIXED_INVOICE,
          salesLine({ transaction_date: "2026-04-10", voucher_number: "S/2", sales_amount: 1000 }),
        ],
        receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
      },
    ],
  });

  assert.equal(report.month, "2026-04");
  assert.equal(report.monthStart, "2026-04-01");
  assert.equal(report.monthEnd, "2026-04-30");
  assert.equal(report.rows.length, 1);

  const [summary] = report.salesmen;
  assert.equal(summary.salesman_code, "S01");
  assert.equal(summary.collection_incentive, 1.25);
  assert.equal(summary.current_month_sales, 1000);
  assert.equal(summary.peak_month, "2026-03");
  assert.equal(summary.peak_month_sales, 200);
  assert.equal(summary.sales_delta, 800);
  assert.equal(summary.growth_incentive, 4);
  assert.equal(summary.total_incentive, 5.25);
  assert.equal(summary.tier_base.officeSuppliesFast, 100);
  assert.equal(summary.tier_base.otherFast, 100);
  assert.equal(summary.tier_incentive.officeSuppliesFast, 0.25);
  assert.equal(summary.tier_incentive.otherFast, 1);
  assert.equal(summary.tier_incentive.late, 0);
  assert.equal(summary.eligible_base, 200);
  assert.equal(summary.late_base, 0);
  assert.equal(report.totals.total_incentive, 5.25);
  assert.equal(report.totals.tier_incentive.otherFast, 1);
});

test("buildSalesmanIncentiveReport can be scoped to one salesman", () => {
  const customers = [
    {
      customerCode: "C001",
      transactions: [
        ...MIXED_INVOICE,
        salesLine({
          transaction_date: "2026-04-05",
          voucher_number: "S/3",
          salesman_code: "S02",
          salesman_name: "Omar",
          sales_amount: 500,
        }),
      ],
      receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
    },
  ];

  const all = buildSalesmanIncentiveReport({ month: "2026-04", customers });
  assert.deepEqual(all.salesmen.map((row) => row.salesman_code).sort(), ["S01", "S02"]);

  const scoped = buildSalesmanIncentiveReport({ month: "2026-04", customers, salesmanCodes: ["S02"] });
  assert.deepEqual(scoped.salesmen.map((row) => row.salesman_code), ["S02"]);
  assert.equal(scoped.rows.length, 0);
  // S02 only sells in the report month, so it is a first month and earns no growth.
  assert.equal(scoped.salesmen[0].has_sales_history, false);
  assert.equal(scoped.salesmen[0].growth_incentive, 0);
});

test("incentive report merges Thamer aliases from the cube and invoice rows", () => {
  const invoice = salesLine({
    transaction_date: "2026-03-02",
    salesman_code: "THAMER",
    salesman_name: "THAMER",
  });
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [{
      customerCode: "C001",
      customerName: "Alpha Trading",
      transactions: [invoice],
      receipts: [{ receipt_date: "2026-04-01", amount: 115, vch_no: "R/9" }],
    }],
    monthlySalesBySalesman: new Map([
      ["THAMER", new Map([["2026-03", 100], ["2026-04", 200]])],
      ["THAMER MOHAMMAD AHMED QASEM", new Map([["2026-03", 150], ["2026-04", 300]])],
      ["SM002", new Map([["2026-03", 50], ["2026-04", 100]])],
    ]),
  });

  assert.equal(report.salesmen.length, 1);
  assert.equal(report.salesmen[0].salesman_code, "SM002");
  assert.equal(report.salesmen[0].salesman_name, "Thamer");
  assert.equal(report.salesmen[0].current_month_sales, 600);
  assert.equal(report.salesmen[0].peak_month_sales, 300);
  assert.equal(report.rows[0].salesman_code, "SM002");
});

test("incentive report combines Thamer aliases for sales and collection rows", () => {
  const legacyInvoice = salesLine({ salesman_code: "THAMER", salesman_name: "THAMER" });
  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [{
      customerCode: "C001",
      customerName: "Alpha Trading",
      transactions: [legacyInvoice],
      receipts: [{ receipt_date: "2026-04-01", amount: 115, vch_no: "R/9" }],
    }],
    monthlySalesBySalesman: new Map([
      ["THAMER", new Map([["2026-04", 100]])],
      ["THAMER MOHAMMAD AHMED QASEM", new Map([["2026-04", 200]])],
      ["SM002", new Map([["2026-03", 50]])],
    ]),
  });

  assert.equal(report.salesmen.length, 1);
  assert.equal(report.salesmen[0].salesman_code, "SM002");
  assert.equal(report.salesmen[0].salesman_name, "Thamer");
  assert.equal(report.salesmen[0].current_month_sales, 300);
  assert.equal(report.salesmen[0].peak_month_sales, 50);
  assert.equal(report.salesmen[0].sales_delta, 250);
  assert.equal(report.rows[0].salesman_code, "SM002");
});

test("team head incentive scope includes subordinates and rejects outsiders", () => {
  const soyeb = { id: "soyeb", role: "salesman", salesman_code: "SOYEB", salesman_name: "Soyeb" };
  const salesScope = {
    visibleMembers: [
      soyeb,
      { id: "nabil", role: "salesman", salesman_code: "NABIL", salesman_name: "Nabil" },
      { id: "belal", role: "salesman", salesman_code: "BELAL", salesman_name: "Belal" },
      { id: "junaid", role: "salesman", salesman_code: "JUNAID", salesman_name: "Junaid" },
      { id: "cl01", role: "collector", salesman_code: "CL01", salesman_name: "Collector" },
      { id: "ecom", role: "salesman", salesman_code: "TRENDYOL", salesman_name: "TRENDYOL" },
    ],
    reportingTeamMembers: [
      soyeb,
      { id: "nabil", role: "salesman", salesman_code: "NABIL", salesman_name: "Nabil" },
      { id: "belal", role: "salesman", salesman_code: "BELAL", salesman_name: "Belal" },
      { id: "cl01", role: "collector", salesman_code: "CL01", salesman_name: "Collector" },
      { id: "ecom", role: "salesman", salesman_code: "TRENDYOL", salesman_name: "TRENDYOL" },
    ],
  };

  assert.deepEqual(collectIncentiveTeamCodes(salesScope, soyeb), ["BELAL", "NABIL", "SOYEB"]);

  const teamView = resolveIncentiveViewerScope({ profile: soyeb, salesScope });
  assert.equal(teamView.hasAllAccess, false);
  assert.equal(teamView.canSelectSalesman, true);
  assert.deepEqual(teamView.salesmanCodes, ["BELAL", "NABIL", "SOYEB"]);

  const oneMember = resolveIncentiveViewerScope({
    profile: soyeb,
    salesScope,
    requestedCode: "nabil",
  });
  assert.deepEqual(oneMember.salesmanCodes, ["NABIL"]);

  const twoMembers = resolveIncentiveViewerScope({
    profile: soyeb,
    salesScope,
    requestedCodes: ["nabil", "BELAL", "NABIL"],
  });
  assert.deepEqual(twoMembers.salesmanCodes, ["NABIL", "BELAL"]);

  assert.throws(
    () => resolveIncentiveViewerScope({ profile: soyeb, salesScope, requestedCode: "ALI" }),
    /outside your team/i,
  );
  assert.throws(
    () => resolveIncentiveViewerScope({ profile: soyeb, salesScope, requestedCode: "JUNAID" }),
    /outside your team/i,
  );
  assert.throws(
    () => resolveIncentiveViewerScope({ profile: soyeb, salesScope, requestedCodes: ["NABIL", "ALI"] }),
    /outside your team/i,
  );

  const filtered = filterIncentiveSalesmanOptions([
    { salesman_code: "SOYEB", salesman_name: "Soyeb" },
    { salesman_code: "ALI", salesman_name: "Ali" },
    { salesman_code: "NABIL", salesman_name: "Nabil" },
  ], teamView.allowedCodes);
  assert.deepEqual(filtered.map((row) => row.salesman_code), ["SOYEB", "NABIL"]);
});

test("salesman incentive scope ignores mutual peers and bosses", () => {
  const nabil = { id: "nabil", role: "salesman", salesman_code: "NABIL", salesman_name: "Nabil" };
  const salesScope = {
    visibleMembers: [
      nabil,
      { id: "soyeb", role: "salesman", salesman_code: "SOYEB", salesman_name: "Soyeb" },
      { id: "junaid", role: "salesman", salesman_code: "JUNAID", salesman_name: "Junaid" },
    ],
    reportingTeamMembers: [nabil],
  };
  const scope = resolveIncentiveViewerScope({ profile: nabil, salesScope });
  assert.equal(scope.canSelectSalesman, false);
  assert.deepEqual(scope.salesmanCodes, ["NABIL"]);
  assert.throws(
    () => resolveIncentiveViewerScope({ profile: nabil, salesScope, requestedCode: "SOYEB" }),
    /outside your team/i,
  );
});

test("solo salesman incentive scope stays on own code only", () => {
  const ali = { id: "ali", role: "salesman", salesman_code: "ALI", salesman_name: "Ali" };
  const salesScope = { visibleMembers: [ali], reportingTeamMembers: [ali] };
  const scope = resolveIncentiveViewerScope({ profile: ali, salesScope });
  assert.equal(scope.canSelectSalesman, false);
  assert.deepEqual(scope.salesmanCodes, ["ALI"]);
});

test("management incentive scope remains company-wide", () => {
  const manager = { id: "m1", role: "manager", salesman_code: "MGR", salesman_name: "Manager" };
  const scope = resolveIncentiveViewerScope({ profile: manager, salesScope: null });
  assert.equal(scope.hasAllAccess, true);
  assert.equal(scope.canSelectSalesman, true);
  assert.deepEqual(scope.salesmanCodes, []);

  const filtered = resolveIncentiveViewerScope({
    profile: manager,
    requestedCode: "SOYEB",
  });
  assert.deepEqual(filtered.salesmanCodes, ["SOYEB"]);

  const several = resolveIncentiveViewerScope({
    profile: manager,
    requestedCodes: ["SOYEB", "ali"],
  });
  assert.deepEqual(several.salesmanCodes, ["SOYEB", "ALI"]);
});

test("collector incentive uses age slabs and leaves the salesman credit in place", () => {
  assert.equal(collectorIncentiveTier(60).rate, 0);
  assert.equal(collectorIncentiveTier(61).key, "days61to90");
  assert.equal(collectorIncentiveTier(90).rate, 0.005);
  assert.equal(collectorIncentiveTier(91).rate, 0.003);
  assert.equal(collectorIncentiveTier(120).rate, 0.003);
  assert.equal(collectorIncentiveTier(121).rate, 0.0015);
  const customers = [{
    customerCode: "C001",
    customerName: "Alpha Trading",
    transactions: [
      ...MIXED_INVOICE,
      salesLine({ transaction_date: "2026-04-10", voucher_number: "S/2", sales_amount: 1000 }),
    ],
    receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/9" }],
  }];
  const collectors = [{ id: "user-1", salesman_code: "SM001", salesman_name: "Ahmed Hadia" }];
  const collectorVisits = [{
    id: "visit-1",
    customer_code: "C001",
    amount_received: 230,
    visit_date: "2026-04-01",
    visit_outcome: "FUNDS_RECEIVED",
    created_by: "user-1",
  }];

  const report = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers,
    collectors,
    collectorVisits,
  });

  assert.equal(report.salesmen[0].salesman_code, "S01");
  assert.equal(report.salesmen[0].collection_incentive, 1.25);
  assert.equal(report.salesmen[0].growth_incentive > 0, true);
  assert.equal(report.collectors.length, 1);
  assert.equal(report.collectors[0].salesman_code, "SM001");
  assert.equal(report.collectors[0].salesman_name, "Ahmed Hadia");
  assert.equal(report.collectors[0].collection_incentive, 0);
  assert.equal(report.collectors[0].growth_incentive, 0);
  assert.equal(report.collectors[0].total_incentive, 0);
  assert.equal(report.collectors[0].tier_base.within60, 200);
  assert.equal(report.collectorRows[0].collector_tier, "within60");
  assert.equal(report.collectorRows[0].invoice_salesman_code, "S01");
  assert.equal(report.totals.collection_incentive, 1.25);
  assert.equal(report.collectorTotals.collection_incentive, 0);

  const collectorOnly = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers,
    salesmanCodes: ["SM001"],
    collectors,
    collectorVisits,
    includeZeroCollectors: true,
  });
  assert.equal(collectorOnly.salesmen.length, 0);
  assert.equal(collectorOnly.collectors[0].salesman_code, "SM001");
  assert.equal(collectorOnly.collectors[0].collection_incentive, 0);

  const aged = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers: [{
      customerCode: "C090",
      customerName: "Aged Trading",
      transactions: MIXED_INVOICE.map((row) => ({
        ...row,
        transaction_date: "2026-01-15",
        customer_code: "C090",
      })),
      receipts: [{ receipt_date: "2026-04-01", amount: 230, vch_no: "R/90" }],
    }],
    collectors,
    collectorVisits: [{
      id: "visit-90",
      customer_code: "C090",
      amount_received: 230,
      visit_date: "2026-04-01",
      visit_outcome: "FUNDS_RECEIVED",
      created_by: "user-1",
    }],
  });
  assert.equal(aged.collectorRows[0].days, 76);
  assert.equal(aged.collectorRows[0].collector_tier, "days61to90");
  assert.equal(aged.collectors[0].tier_base.days61to90, 200);
  assert.equal(aged.collectors[0].tier_incentive.days61to90, 1);
  assert.equal(aged.collectors[0].total_incentive, 1);
  assert.equal(aged.salesmen[0].collection_incentive, 0);

  const salesmanOnly = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers,
    salesmanCodes: ["S01"],
    collectors,
    collectorVisits,
  });
  assert.equal(salesmanOnly.salesmen.length, 1);
  assert.deepEqual(salesmanOnly.collectors, []);

  const unmatched = buildSalesmanIncentiveReport({
    month: "2026-04",
    customers,
    collectors,
    collectorVisits: [{ ...collectorVisits[0], id: "visit-2", amount_received: 10 }],
    includeZeroCollectors: true,
    salesmanCodes: ["SM001"],
  });
  assert.equal(unmatched.collectors[0].collection_incentive, 0);
  assert.equal(unmatched.collectorRows.length, 0);

  const options = mergeIncentivePeopleOptions(
    [{ salesman_code: "S01", salesman_name: "Ali" }],
    collectors,
  );
  assert.equal(options.find((row) => row.salesman_code === "SM001").kind, "collector");
  assert.equal(options.find((row) => row.salesman_code === "S01").kind, "salesman");
});
