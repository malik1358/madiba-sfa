import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExpectedCollectionDetailRows,
  buildExpectedCollectionHorizonReport,
  EXPECTED_COLLECTION_LATE_MONTH_KEY,
  groupExpectedCollectionRowsByCustomer,
  groupExpectedCollectionRowsBySalesman,
  resolveCompanyAvgCollectionDays,
  resolveExpectedCollectionMonthEnds,
  splitExpectedCollectionCurrentMonthLates,
} from "../app/lib/expectedCollectionReport.js";
import { buildCustomerCategoryMixFromSalesRows } from "../app/lib/expectedCollectionReportServer.js";
import { isOpenInvoiceExpectedThisMonth } from "../app/lib/kpiUploadSummaryCategories.js";

test("buildExpectedCollectionDetailRows keeps BM+Rest expected invoices and drops legal/electronics-only", () => {
  const avgDaysByCustomer = new Map([
    ["1001", 30],
    ["1002", 40],
    ["1258C", 20],
  ]);
  const customerMix = new Map([
    ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
    ["1002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
    ["1258C", { buildingMaterial: 50, electronics: 0, rest: 50 }],
  ]);
  const excluded = new Set(["1258C", "1258"]);
  const report = buildExpectedCollectionDetailRows([
    {
      customer_code: "1001",
      customer_name: "BM Customer",
      ref_no: "A1",
      invoice_date: "2026-10-15",
      pending_amount: 1000,
    },
    {
      customer_code: "1002",
      customer_name: "Rest Customer",
      ref_no: "B1",
      invoice_date: "2026-10-20",
      pending_amount: 500,
    },
    {
      customer_code: "1258C",
      customer_name: "Legal Customer",
      ref_no: "L1",
      invoice_date: "2026-10-01",
      pending_amount: 9000,
    },
    {
      customer_code: "1001",
      customer_name: "BM Customer",
      ref_no: "LATE",
      invoice_date: "2026-11-20",
      pending_amount: 200,
    },
  ], {
    avgDaysByCustomer,
    customerMix,
    monthEnd: "2026-11-30",
    excludedCustomerCodes: excluded,
  });

  assert.equal(report.invoiceCount, 2);
  assert.equal(report.customerCount, 2);
  assert.equal(report.total, 1500);
  assert.equal(report.bmTotal, 1000);
  assert.equal(report.restTotal, 500);
  assert.equal(report.rows[0].approxPayDate, "2026-11-14");
  assert.equal(report.rows.some((row) => row.refNo === "LATE" || row.customerCode === "1258C"), false);
});

test("buildExpectedCollectionDetailRows drops customers with avg days above 120", () => {
  const report = buildExpectedCollectionDetailRows([
    {
      customer_code: "1601",
      customer_name: "ROWAD AL GHAD SANITARY WARE Co.",
      ref_no: "2498",
      invoice_date: "2026-01-10",
      pending_amount: 21668,
    },
    {
      customer_code: "1001",
      customer_name: "On-time Customer",
      ref_no: "A1",
      invoice_date: "2026-10-15",
      pending_amount: 1000,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["1601", 180],
      ["1001", 30],
    ]),
    enrichedByCode: new Map([
      ["1601", { avg_days_to_pay: 145, last_paid_invoice_days: 180 }],
    ]),
    customerMix: new Map([
      ["1601", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
    ]),
    monthEnd: "2026-11-30",
  });

  assert.equal(report.invoiceCount, 1);
  assert.equal(report.customerCount, 1);
  assert.equal(report.total, 1000);
  assert.equal(report.rows.some((row) => row.customerCode === "1601"), false);
});

test("buildExpectedCollectionDetailRows drops never-paid (null avg) but keeps paid avg 120", () => {
  const report = buildExpectedCollectionDetailRows([
    { customer_code: "1501", customer_name: "Alam", ref_no: "NFD/1106", invoice_date: "2026-07-28", pending_amount: 9251.27 },
    { customer_code: "1493", customer_name: "Wasail", ref_no: "RNFD/082", invoice_date: "2026-07-07", pending_amount: 7473.55 },
  ], {
    avgDaysByCustomer: new Map([["1501", null], ["1493", 120]]),
    customerMix: new Map([
      ["1501", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1493", { buildingMaterial: 0, electronics: 0, rest: 100 }],
    ]),
    monthEnd: "2026-11-30",
  });
  assert.equal(report.invoiceCount, 1);
  assert.equal(report.rows[0].customerCode, "1493");
  assert.equal(report.rows[0].avgDays, 120);
});

test("buildExpectedCollectionDetailRows carries salesman and groupExpectedCollectionRowsBySalesman totals Expected SAR", () => {
  const report = buildExpectedCollectionDetailRows([
    {
      customer_code: "1001",
      customer_name: "BM Customer",
      salesman: "Ahmed",
      ref_no: "A1",
      invoice_date: "2026-10-15",
      pending_amount: 1000,
    },
    {
      customer_code: "1002",
      customer_name: "Rest Customer",
      salesman: "Ahmed",
      ref_no: "B1",
      invoice_date: "2026-10-20",
      pending_amount: 500,
    },
    {
      customer_code: "1003",
      customer_name: "Other Customer",
      salesman: "Belal",
      ref_no: "C1",
      invoice_date: "2026-10-10",
      pending_amount: 200,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["1001", 30],
      ["1002", 40],
      ["1003", 20],
    ]),
    customerMix: new Map([
      ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
      ["1002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1003", { buildingMaterial: 50, electronics: 0, rest: 50 }],
    ]),
    monthEnd: "2026-11-30",
  });

  assert.equal(report.rows[0].salesmanName, "Ahmed");
  const groups = groupExpectedCollectionRowsBySalesman(report.rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].salesmanName, "Ahmed");
  assert.equal(groups[0].amount, 1500);
  assert.equal(groups[0].invoiceCount, 2);
  assert.equal(groups[1].salesmanName, "Belal");
  assert.equal(groups[1].amount, 200);
});

test("groupExpectedCollectionRowsByCustomer merges same customer invoices with Expected SAR total", () => {
  const report = buildExpectedCollectionDetailRows([
    {
      customer_code: "2001",
      customer_name: "Larsen & Toubro Saudi Arabia LLC",
      salesman: "Ahmed",
      ref_no: "L1",
      invoice_date: "2026-10-10",
      pending_amount: 1000,
    },
    {
      customer_code: "2001",
      customer_name: "Larsen & Toubro Saudi Arabia LLC",
      salesman: "Ahmed",
      ref_no: "L2",
      invoice_date: "2026-10-20",
      pending_amount: 500,
    },
    {
      customer_code: "2002",
      customer_name: "QTC Joint Venture",
      salesman: "Ahmed",
      ref_no: "Q1",
      invoice_date: "2026-10-15",
      pending_amount: 300,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["2001", 40],
      ["2002", 30],
    ]),
    customerMix: new Map([
      ["2001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
      ["2002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
    ]),
    monthEnd: "2026-11-30",
  });

  const customers = groupExpectedCollectionRowsByCustomer(report.rows);
  assert.equal(customers.length, 2);
  assert.equal(customers[0].customerCode, "2001");
  assert.equal(customers[0].invoiceCount, 2);
  assert.equal(customers[0].amount, 1500);
  assert.equal(customers[0].rows.length, 2);
  assert.equal(customers[1].customerCode, "2002");
  assert.equal(customers[1].invoiceCount, 1);
  assert.equal(customers[1].amount, 300);
});

test("resolveExpectedCollectionMonthEnds returns current plus next two month-ends", () => {
  const months = resolveExpectedCollectionMonthEnds("2026-11-30");
  assert.equal(months.length, 3);
  assert.deepEqual(months.map((row) => row.monthKey), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(months.map((row) => row.monthEnd), ["2026-11-30", "2026-12-31", "2027-01-31"]);
  assert.equal(months[0].afterMonthEnd, "");
  assert.equal(months[1].afterMonthEnd, "2026-11-30");
  assert.equal(months[2].afterMonthEnd, "2026-12-31");
});

test("isOpenInvoiceExpectedThisMonth supports exclusive afterMonthEnd window", () => {
  assert.equal(isOpenInvoiceExpectedThisMonth({
    invoiceDate: "2026-10-15",
    avgDays: 30,
    monthEnd: "2026-11-30",
  }), true);
  assert.equal(isOpenInvoiceExpectedThisMonth({
    invoiceDate: "2026-10-15",
    avgDays: 30,
    monthEnd: "2026-12-31",
    afterMonthEnd: "2026-11-30",
  }), false);
  assert.equal(isOpenInvoiceExpectedThisMonth({
    invoiceDate: "2026-11-20",
    avgDays: 30,
    monthEnd: "2026-12-31",
    afterMonthEnd: "2026-11-30",
  }), true);
});

test("buildExpectedCollectionHorizonReport splits current and next two months", () => {
  const report = buildExpectedCollectionHorizonReport([
    {
      customer_code: "1001",
      customer_name: "Current Month",
      salesman: "Ahmed",
      ref_no: "NOW",
      invoice_date: "2026-10-15",
      pending_amount: 1000,
    },
    {
      customer_code: "1002",
      customer_name: "Next Month",
      salesman: "Ahmed",
      ref_no: "DEC",
      invoice_date: "2026-11-20",
      pending_amount: 400,
    },
    {
      customer_code: "1003",
      customer_name: "Month After",
      salesman: "Belal",
      ref_no: "JAN",
      invoice_date: "2026-12-15",
      pending_amount: 250,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["1001", 30],
      ["1002", 30],
      ["1003", 30],
    ]),
    customerMix: new Map([
      ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
      ["1002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1003", { buildingMaterial: 50, electronics: 0, rest: 50 }],
    ]),
    monthEnd: "2026-11-30",
    asOf: "2026-11-30",
  });

  // Approx pay 2026-11-14 is before asOf → Late row above Current.
  assert.equal(report.months.length, 4);
  assert.equal(report.total, 1000);
  assert.equal(report.invoiceCount, 1);
  assert.equal(report.months[0].monthKey, EXPECTED_COLLECTION_LATE_MONTH_KEY);
  assert.equal(report.months[0].isLate, true);
  assert.equal(report.months[0].total, 1000);
  assert.equal(report.months[0].cumulativeTotal, 1000);
  assert.equal(report.months[1].isCurrent, true);
  assert.equal(report.months[1].total, 0);
  assert.equal(report.months[1].strictTotal, 1000);
  assert.equal(report.months[2].total, 400);
  assert.equal(report.months[2].rows[0].refNo, "DEC");
  assert.equal(report.months[2].cumulativeTotal, 1400);
  assert.equal(report.months[3].total, 250);
  assert.equal(report.months[3].cumulativeTotal, 1650);
  assert.equal(report.months[3].cumulativeInvoiceCount, 3);
  assert.equal(report.months[3].cumulativeCustomerCount, 3);
  assert.equal(report.reconciliation.totalPending, 1650);
  assert.equal(report.reconciliation.expectedInMonths, 1650);
  assert.equal(report.reconciliation.nearTermTotal, 1650);
  assert.equal(report.reconciliation.laterTotal, 0);
  assert.equal(report.reconciliation.excludedTotal, 0);
  assert.equal(report.reconciliation.accountedTotal, 1650);
});

test("splitExpectedCollectionCurrentMonthLates deducts overdue before as-of", () => {
  const split = splitExpectedCollectionCurrentMonthLates([
    { refNo: "LATE", approxPayDate: "2026-11-20", amount: 500, customerCode: "1" },
    { refNo: "DUE", approxPayDate: "2026-12-15", amount: 300, customerCode: "2" },
    { refNo: "TODAY", approxPayDate: "2026-12-02", amount: 100, customerCode: "3" },
  ], {
    asOf: "2026-12-02",
    currentMonthKey: "2026-12",
    currentMonthEnd: "2026-12-31",
  });
  assert.deepEqual(split.lateRows.map((row) => row.refNo), ["LATE"]);
  assert.deepEqual(split.currentRows.map((row) => row.refNo).sort(), ["DUE", "TODAY"]);
  assert.equal(split.priorMonthEnd, "2026-11-30");
});

test("buildExpectedCollectionHorizonReport keeps due-this-month on Current and overdue on Late", () => {
  const report = buildExpectedCollectionHorizonReport([
    {
      customer_code: "1001",
      customer_name: "Already late",
      salesman: "Ahmed",
      ref_no: "LATE1",
      invoice_date: "2026-09-20",
      pending_amount: 800,
    },
    {
      customer_code: "1002",
      customer_name: "Due later in Dec",
      salesman: "Ahmed",
      ref_no: "DUE1",
      invoice_date: "2026-10-20",
      pending_amount: 500,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["1001", 60],
      ["1002", 60],
    ]),
    customerMix: new Map([
      ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
      ["1002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
    ]),
    monthEnd: "2026-12-31",
    asOf: "2026-12-02",
  });

  // 1001: 2026-09-20 + 60 = 2026-11-19 → Late
  // 1002: 2026-10-20 + 60 = 2026-12-19 → Current
  const late = report.months.find((month) => month.isLate);
  const current = report.months.find((month) => month.isCurrent);
  assert.ok(late);
  assert.ok(current);
  assert.equal(late.total, 800);
  assert.equal(late.rows[0].refNo, "LATE1");
  assert.equal(current.total, 500);
  assert.equal(current.rows[0].refNo, "DUE1");
  assert.equal(report.total, 1300);
  assert.equal(current.strictTotal, 1300);
  assert.equal(report.months[0].monthKey, EXPECTED_COLLECTION_LATE_MONTH_KEY);
});

test("resolveCompanyAvgCollectionDays means eligible customer avgs", () => {
  assert.equal(resolveCompanyAvgCollectionDays(new Map([
    ["1001", 30],
    ["1002", 90],
    ["1003", 180],
    ["1004", null],
  ])), 60);
  assert.equal(resolveCompanyAvgCollectionDays(new Map(), { fallbackDays: 77 }), 77);
});

test("resolveCompanyAvgCollectionDays with customerMix uses Rest-dominant only", () => {
  const avgDays = new Map([
    ["BM1", 40],
    ["EL1", 50],
    ["REST1", 70],
    ["REST2", 90],
    ["MIX_BM", 30],
  ]);
  const customerMix = new Map([
    ["BM1", { buildingMaterial: 100, electronics: 0, rest: 0 }],
    ["EL1", { buildingMaterial: 0, electronics: 100, rest: 0 }],
    ["REST1", { buildingMaterial: 10, electronics: 0, rest: 90 }],
    ["REST2", { buildingMaterial: 0, electronics: 20, rest: 80 }],
    ["MIX_BM", { buildingMaterial: 80, electronics: 0, rest: 20 }],
  ]);
  // Rest-dominant only: (70 + 90) / 2 = 80
  assert.equal(resolveCompanyAvgCollectionDays(avgDays, { customerMix }), 80);
  assert.equal(resolveCompanyAvgCollectionDays(avgDays, {
    customerMix: new Map([
      ["BM1", { buildingMaterial: 100, electronics: 0, rest: 0 }],
    ]),
    fallbackDays: 66,
  }), 66);
});

test("buildExpectedCollectionHorizonReport keeps current month strict and forwards company-avg proxies", () => {
  const report = buildExpectedCollectionHorizonReport([
    {
      customer_code: "1001",
      customer_name: "Near",
      ref_no: "N1",
      invoice_date: "2026-10-15",
      pending_amount: 1000,
    },
    {
      customer_code: "1002",
      customer_name: "Later Apr",
      ref_no: "L1",
      invoice_date: "2026-12-20",
      pending_amount: 800,
    },
    {
      customer_code: "1003",
      customer_name: "Electronics mix",
      ref_no: "E1",
      invoice_date: "2026-10-01",
      pending_amount: 1000,
    },
    {
      customer_code: "1004",
      customer_name: "Never paid",
      ref_no: "NP1",
      invoice_date: "2026-10-01",
      pending_amount: 500,
    },
    {
      customer_code: "1005",
      customer_name: "Slow payer",
      ref_no: "S1",
      invoice_date: "2026-10-01",
      pending_amount: 700,
    },
    {
      customer_code: "1258C",
      customer_name: "Legal",
      ref_no: "LEG1",
      invoice_date: "2026-07-01",
      pending_amount: 300,
    },
  ], {
    avgDaysByCustomer: new Map([
      ["1001", 30],
      ["1002", 120],
      ["1003", 40],
      ["1005", 180],
    ]),
    customerMix: new Map([
      ["1001", { buildingMaterial: 100, electronics: 0, rest: 0 }],
      ["1002", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1003", { buildingMaterial: 40, electronics: 60, rest: 0 }],
      ["1004", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1005", { buildingMaterial: 0, electronics: 0, rest: 100 }],
      ["1258C", { buildingMaterial: 0, electronics: 0, rest: 100 }],
    ]),
    monthEnd: "2026-11-30",
    asOf: "2026-11-20",
    excludedCustomerCodes: new Set(["1258C", "1258"]),
    companyAvgDays: 60,
  });

  assert.equal(report.companyAvgDays, 60);
  // Strict current = Late + Current remaining: 1000 (N1) + 400 (E1 BM) = 1400
  // N1 approx 2026-11-14 and E1 BM approx 2026-11-10 are both before asOf 11-20 → Late
  const late = report.months.find((month) => month.isLate);
  const current = report.months.find((month) => month.isCurrent);
  assert.ok(late);
  assert.ok(current);
  assert.equal(late.total, 1400);
  assert.equal(current.total, 0);
  assert.equal(current.strictTotal, 1400);
  assert.equal(report.total, 1400);
  // Proxies + electronics are forwarded out of November (asOf 11-20 + 60 → Jan 19)
  assert.equal(report.reconciliation.proxyPlaced.neverPaid.pendingAmount, 500);
  assert.equal(report.reconciliation.proxyPlaced.avgOver120.pendingAmount, 700);
  assert.equal(late.rows.some((row) => row.refNo === "NP1"), false);
  assert.equal(late.rows.some((row) => row.placementReason === "electronics"), false);
  assert.equal(current.rows.some((row) => row.refNo === "NP1"), false);
  assert.equal(current.rows.some((row) => row.placementReason === "electronics"), false);
  const january = report.months.find((month) => month.monthKey === "2027-01");
  assert.ok(january);
  assert.equal(january.total, 1800); // 500 + 700 + 600 electronics
  const april = report.months.find((month) => month.monthKey === "2027-04");
  assert.ok(april);
  assert.equal(april.total, 800);
  assert.equal(report.reconciliation.excluded.legal.pendingAmount, 300);
  assert.equal(report.reconciliation.totalPending, 4300);
  assert.equal(report.reconciliation.accountedTotal, 4300);
});

test("buildCustomerCategoryMixFromSalesRows classifies BM and Rest without the BI cube", () => {
  const salesByCustomer = new Map([
    ["1001", [
      {
        customer_code: "1001",
        transaction_date: "2026-10-01",
        category: "Building Material",
        item_name: "MDF",
        sales_amount: 80,
      },
      {
        customer_code: "1001",
        transaction_date: "2026-10-02",
        category: "Stationery",
        item_name: "Pen",
        sales_amount: 20,
      },
    ]],
  ]);
  const mix = buildCustomerCategoryMixFromSalesRows(salesByCustomer);
  assert.equal(mix.get("1001").buildingMaterial, 80);
  assert.equal(mix.get("1001").rest, 20);
  assert.equal(mix.get("1001").electronics, 0);
  assert.equal(mix.get("1001").nonBuilding, 20);
});
