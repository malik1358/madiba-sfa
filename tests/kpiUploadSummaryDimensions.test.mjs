import test from "node:test";
import assert from "node:assert/strict";
import { buildActiveCustomersReport } from "../app/lib/activeCustomers.js";
import { buildReceivableDaysReport } from "../app/lib/receivableDays.js";
import {
  buildKpiUploadSummaryEmail,
  buildKpiUploadSummaryTable,
  isKpiUploadSummaryModuleParentRow,
} from "../app/lib/kpiUploadSummaryEmail.js";
import {
  allocateReceiptsToBranchBuckets,
  buildCustomerBranchMixFromFacts,
  buildKpiUploadSummaryBranchBreakdown,
  buildKpiUploadSummarySalesmanBreakdown,
  kpiUploadSummaryBranchKey,
  scaleBranchBuckets,
} from "../app/lib/kpiUploadSummaryDimensions.js";
import { buildKpiUploadSummaryExcludedCustomerSet } from "../app/lib/kpiUploadSummaryCategories.js";

test("branch key uses voucher city, then voucher-number prefix, reference, and godown", () => {
  assert.equal(kpiUploadSummaryBranchKey("RIYADH W/S CREDIT"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("DAMMAM W/S CREDIT"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("JEDDAH W/S CREDIT"), "jeddah");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "JNFD/022"), "jeddah");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "JNFR/001"), "jeddah");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "DNFD/10"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "DNFR/001"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "RNFD/774"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "RNFR/003"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("SALES-NON FOOD DIVISION", "NFD/2306"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("Sales", "2214"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "884", "JNFD/022"), "jeddah");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "884", "DNFD/10"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "884", "NFD2258"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "872", "RNFR/003"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "608", "RNFD-524"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "842", "54,55"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "824", "ABA122", "RIYADH W/H 2"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "968", "Cash Sales", "RIYADH W/H 1"), "riyadh");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "618", "NED/1893", "DAMMAM W/H 1"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "999", "", "DAMMAM W/H 1"), "dammam");
  assert.equal(kpiUploadSummaryBranchKey("CREDIT NOTE", "824", "ABA122"), "other");
  assert.equal(kpiUploadSummaryBranchKey("SALES", "ABA122"), "other");
});

test("branch buckets scale to the parent total and keep city shares", () => {
  const scaled = scaleBranchBuckets(
    { riyadh: 100, dammam: 50, jeddah: 50, other: 0 },
    400,
  );
  assert.equal(scaled.riyadh + scaled.dammam + scaled.jeddah + scaled.other, 400);
  assert.equal(scaled.riyadh, 200);
  assert.equal(scaled.dammam, 100);
  assert.equal(scaled.jeddah, 100);
});

test("receipts follow the customer's sales city, and unallocated receipts sit in Other", () => {
  const mix = buildCustomerBranchMixFromFacts([
    { month: "2026-11", customer_code: "1001", salesman_code: "AHMED", voucher_type: "RIYADH W/S CREDIT", sales_amount: 80 },
    { month: "2026-11", customer_code: "1001", salesman_code: "AHMED", voucher_type: "DAMMAM W/S CREDIT", sales_amount: 20 },
  ]);
  const buckets = allocateReceiptsToBranchBuckets([
    { customer_code: "1001", amount: 100 },
    { customer_code: "9999", amount: 40 },
  ], mix);
  assert.equal(buckets.riyadh, 80);
  assert.equal(buckets.dammam, 20);
  assert.equal(buckets.other, 40);
});

test("branch breakdown uses active-sales voucher prefixes and expected collection drops electronics", () => {
  const breakdown = buildKpiUploadSummaryBranchBreakdown({
    facts: [
      {
        month: "2026-11",
        salesman_code: "AHMED",
        customer_code: "1001",
        voucher_type: "SALES-NON FOOD DIVISION",
        sales_amount: 100,
        credit_sales_amount: 100,
        category: "Stationery",
      },
    ],
    month: "2026-11",
    priorMonth: "2026-10",
    salesmanCodes: ["AHMED"],
    currentReceipts: [{ customer_code: "1001", amount: 30 }],
    outstandingInvoices: [
      { customer_code: "1001", invoice_date: "2026-10-01", pending_amount: 100 },
    ],
    avgDaysByCustomer: new Map([["1001", 60]]),
    categoryMix: new Map([["1001", { buildingMaterial: 0, electronics: 40, rest: 60, nonBuilding: 100 }]]),
    monthEnd: "2026-11-30",
    salesByMonth: {
      "2026-11": { riyadh: 0, dammam: 0, jeddah: 250, other: 0 },
    },
    customerBranchMix: new Map([
      ["1001", { riyadh: 0, dammam: 0, jeddah: 250, other: 0 }],
    ]),
  });
  assert.equal(breakdown.salesBuckets.jeddah, 250);
  assert.equal(breakdown.collectionBuckets.jeddah, 30);
  assert.equal(breakdown.expectedCollectionBuckets.jeddah, 60);
  assert.equal(breakdown.expectedCollectionBuckets.electronics, undefined);
});

test("branch and salesman collection-days inputs drop legal-queue customers", () => {
  const excluded = buildKpiUploadSummaryExcludedCustomerSet(["1258C"]);
  const branch = buildKpiUploadSummaryBranchBreakdown({
    facts: [
      {
        month: "2026-11",
        salesman_code: "AHMED",
        customer_code: "1001",
        voucher_type: "RIYADH W/S CREDIT",
        sales_amount: 100,
        credit_sales_amount: 100,
      },
      {
        month: "2026-11",
        salesman_code: "AHMED",
        customer_code: "1258C",
        voucher_type: "RIYADH W/S CREDIT",
        sales_amount: 500,
        credit_sales_amount: 500,
      },
    ],
    month: "2026-11",
    priorMonth: "2026-10",
    salesmanCodes: ["AHMED"],
    currentReceipts: [
      { customer_code: "1001", amount: 30 },
      { customer_code: "1258C", amount: 80 },
    ],
    outstandingInvoices: [
      { customer_code: "1001", pending_amount: 40 },
      { customer_code: "1258C", pending_amount: 900 },
    ],
    excludedCustomerCodes: excluded,
    customerBranchMix: new Map([
      ["1001", { riyadh: 100, dammam: 0, jeddah: 0, other: 0 }],
      ["1258C", { riyadh: 500, dammam: 0, jeddah: 0, other: 0 }],
    ]),
  });
  assert.equal(branch.outstandingBuckets.riyadh, 40);
  assert.equal(branch.credit3m.riyadh, 100);
  assert.equal(branch.collectionMtd.riyadh, 30);
  assert.equal(branch.collectionBuckets.riyadh, 110);

  const salesman = buildKpiUploadSummarySalesmanBreakdown({
    facts: [
      {
        month: "2026-11",
        salesman_code: "AHMED",
        salesman_name: "Ahmed",
        customer_code: "1001",
        sales_amount: 100,
        credit_sales_amount: 100,
      },
      {
        month: "2026-11",
        salesman_code: "AHMED",
        salesman_name: "Ahmed",
        customer_code: "1258C",
        sales_amount: 500,
        credit_sales_amount: 500,
      },
    ],
    month: "2026-11",
    priorMonth: "2026-10",
    currentReceipts: [
      { customer_code: "1001", amount: 10 },
      { customer_code: "1258C", amount: 80 },
    ],
    outstandingInvoices: [
      { customer_code: "1001", pending_amount: 40 },
      { customer_code: "1258C", pending_amount: 900 },
    ],
    excludedCustomerCodes: excluded,
  });
  const ahmed = salesman.people.find((person) => person.code === "AHMED");
  assert.equal(ahmed.outstanding, 40);
  assert.equal(ahmed.credit3m, 100);
  assert.equal(ahmed.collectionMtd, 10);
});

test("salesman collection days follow invoice credit sales and customer sales mix for open AR", () => {
  const breakdown = buildKpiUploadSummarySalesmanBreakdown({
    facts: [
      {
        month: "2026-11",
        salesman_code: "AHMED",
        salesman_name: "Ahmed",
        customer_code: "1001",
        sales_amount: 100,
        credit_sales_amount: 100,
      },
      {
        month: "2026-10",
        salesman_code: "AHMED",
        salesman_name: "Ahmed",
        customer_code: "1001",
        sales_amount: 50,
        credit_sales_amount: 50,
      },
      {
        month: "2026-09",
        salesman_code: "NOON",
        salesman_name: "NOON",
        customer_code: "2002",
        sales_amount: 80,
        credit_sales_amount: 80,
      },
    ],
    month: "2026-11",
    priorMonth: "2026-10",
    currentReceipts: [{ customer_code: "1001", amount: 10 }],
    outstandingInvoices: [{ customer_code: "1001", pending_amount: 40 }],
  });
  const ahmed = breakdown.people.find((person) => person.code === "AHMED");
  assert.ok(ahmed);
  assert.equal(ahmed.outstanding, 40);
  assert.equal(ahmed.collectionMtd, 10);
  assert.equal(ahmed.credit3m, 150);
  assert.equal(breakdown.people.some((person) => person.code === "NOON"), false);
});

test("active customer dimensions count a buyer in each branch, salesman, and category", () => {
  const report = buildActiveCustomersReport([
    {
      transaction_date: "2026-10-10",
      customer_code: "1001",
      salesman_code: "AHMED",
      salesman_name: "Ahmed",
      voucher_type: "JEDDAH W/S CREDIT",
      voucher_number: "JNFD/1",
      category: "Electronics",
      item_name: "LED",
      sales_amount: 25,
    },
    {
      transaction_date: "2026-10-11",
      customer_code: "1001",
      salesman_code: "AHMED",
      salesman_name: "Ahmed",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/1",
      category: "Building Material",
      item_name: "MDF",
      sales_amount: 40,
    },
    {
      transaction_date: "2026-10-12",
      customer_code: "1001",
      salesman_code: "AHMED",
      salesman_name: "Ahmed",
      voucher_type: "Credit Note",
      voucher_number: "872",
      reference: "RNFR/003",
      category: "Building Material",
      item_name: "MDF",
      sales_amount: -10,
      source_data: { godown: "RIYADH W/H 1" },
    },
    {
      transaction_date: "2026-10-13",
      customer_code: "1001",
      salesman_code: "AHMED",
      salesman_name: "Ahmed",
      voucher_type: "Credit Note",
      voucher_number: "824",
      reference: "ABA122",
      category: "Building Material",
      item_name: "MDF",
      sales_amount: -5,
      source_data: { godown: "RIYADH W/H 2" },
    },
  ], {
    asOfDate: "2026-11-15",
    companyOnly: true,
    includeDimensions: true,
    salesmanCodes: ["AHMED"],
  });

  assert.equal(report.salesmanRows.length, 0);
  assert.equal(report.dimensions.branches.find((row) => row.key === "jeddah").latestCompleteCount, 1);
  assert.equal(report.dimensions.branches.find((row) => row.key === "riyadh").latestCompleteCount, 1);
  assert.equal(report.dimensions.branches.find((row) => row.key === "dammam").latestCompleteCount, 0);
  assert.equal(report.dimensions.branches.find((row) => row.key === "other"), undefined);
  assert.equal(report.dimensions.salesmen[0].label, "Ahmed");
  assert.equal(report.dimensions.salesmen[0].latestCompleteCount, 1);
  assert.equal(report.dimensions.categories.find((row) => row.key === "electronics").latestCompleteCount, 1);
  assert.equal(report.dimensions.categories.find((row) => row.key === "buildingMaterial").latestCompleteCount, 1);
  assert.equal(report.dimensions.categories.find((row) => row.key === "nonBuilding").latestCompleteCount, 1);
  assert.equal(report.branchSalesByMonth["2026-10"].jeddah, 25);
  assert.equal(report.branchSalesByMonth["2026-10"].riyadh, 25);
  assert.equal(report.branchSalesByMonth["2026-10"].other, 0);
});

test("upload summary email lists branch, salesman, and category under the requested modules", () => {
  const activeCustomersReport = buildActiveCustomersReport([
    {
      transaction_date: "2026-10-10",
      customer_code: "1001",
      salesman_code: "AHMED",
      salesman_name: "Ahmed",
      voucher_type: "RIYADH W/S CREDIT",
      category: "Stationery",
      item_name: "Paper",
      sales_amount: 30,
    },
  ], {
    asOfDate: "2026-11-15",
    companyOnly: true,
    includeDimensions: true,
  });
  const summary = buildKpiUploadSummaryTable({
    rows: [{
      salesmanCode: "AHMED",
      salesmanName: "Ahmed",
      isTeam: false,
      totalSales: "400",
      collection: "200",
      officeSupplies: "0",
      localItemSales: "0",
      otherSales: "0",
      kpis: [
        { key: "totalSales", actual: 400 },
        { key: "collection", actual: 200 },
        { key: "totalCashCollected", actual: 200 },
        { key: "officeSupplies", actual: 0 },
        { key: "localItemSales", actual: 0 },
        { key: "otherSales", actual: 0 },
        { key: "cashCollection", actual: 0 },
        { key: "newCustomers", actual: 0 },
        { key: "repeatCustomers", actual: 0 },
      ],
    }],
    reportDate: "2026-11-01",
    todayIso: "2026-11-15",
    salesAsOfDate: "2026-11-11",
    receiptAsOfDate: "2026-11-11",
    priorMonth: "2026-10",
    priorMonthActualsByCode: { AHMED: { totalSales: 300, collection: 100 } },
    activeCustomersReport,
    receivableDaysReport: buildReceivableDaysReport({
      monthlyCreditSales: { "2026-10": 100000, "2026-11": 120000 },
      monthlyReceivables: { "2026-10": 50000, "2026-11": 40000 },
      asOfDate: "2026-11-15",
    }),
    categoryBreakdown: {
      branchBreakdown: {
        salesBuckets: { riyadh: 300, dammam: 100, jeddah: 0, other: 0 },
        priorSalesBuckets: { riyadh: 200, dammam: 100, jeddah: 0, other: 0 },
        collectionBuckets: { riyadh: 80, dammam: 20, jeddah: 0, other: 0 },
        priorCollectionBuckets: { riyadh: 40, dammam: 10, jeddah: 0, other: 0 },
        expectedCollectionBuckets: { riyadh: 30, dammam: 10, jeddah: 0, other: 0 },
        outstandingBuckets: { riyadh: 900, dammam: 100, jeddah: 0, other: 0 },
        credit3m: { riyadh: 1000, dammam: 500, jeddah: 0, other: 0 },
        priorCredit3m: { riyadh: 800, dammam: 400, jeddah: 0, other: 0 },
        creditThisMonth: { riyadh: 200, dammam: 50, jeddah: 0, other: 0 },
        collectionMtd: { riyadh: 80, dammam: 20, jeddah: 0, other: 0 },
      },
      salesmanBreakdown: {
        people: [{
          code: "AHMED",
          label: "Ahmed · AHMED",
          outstanding: 1000,
          collectionMtd: 100,
          credit3m: 1500,
          priorCredit3m: 1200,
          creditThisMonth: 250,
        }],
      },
    },
  });

  const labels = summary.rows.map((row) => row.label);
  const salesIndex = labels.indexOf("Total sales");
  const riyadhSales = labels.indexOf("Sales — Riyadh");
  const collectionIndex = labels.indexOf("Collection");
  assert.ok(salesIndex < riyadhSales);
  assert.ok(riyadhSales < collectionIndex);
  assert.equal(
    summary.rows.find((row) => row.key === "totalSales_branch_riyadh").totalFiltered.actual
      + summary.rows.find((row) => row.key === "totalSales_branch_dammam").totalFiltered.actual
      + summary.rows.find((row) => row.key === "totalSales_branch_jeddah").totalFiltered.actual,
    400,
  );
  assert.ok(labels.indexOf("Avg collection days (Rolling 3m)") < labels.indexOf("Avg collection days (Rolling 3m) — Riyadh"));
  assert.ok(labels.includes("Avg collection days (Rolling 3m) — Ahmed · AHMED"));
  const salesmanDays = summary.rows.find((row) => row.key === "averageCollectionDays3m_salesman_ahmed");
  assert.equal(salesmanDays.vsLastMonth.polarity, "lower-is-better");
  assert.equal(salesmanDays.paceEstimate.estimate, null);
  assert.ok(labels.indexOf("Active customers") < labels.indexOf("Active customers — Riyadh"));
  assert.ok(labels.includes("Active customers — Ahmed"));
  assert.ok(labels.includes("Active customers — Rest"));
  assert.ok(labels.includes("Active customers sales (120d) — Riyadh"));
  assert.equal(isKpiUploadSummaryModuleParentRow(summary.rows.find((row) => row.key === "activeCustomers_branch_riyadh")), false);
  assert.equal(isKpiUploadSummaryModuleParentRow(summary.rows.find((row) => row.key === "activeCustomersSales")), true);

  const message = buildKpiUploadSummaryEmail({ summary });
  assert.match(message.html, /Sales — Riyadh/);
  assert.match(message.html, /Active customers — Ahmed/);
  assert.match(message.html, /Avg collection days \(Rolling 3m\) — Riyadh/);
  assert.match(message.text, /Active customers — Rest/);
});
