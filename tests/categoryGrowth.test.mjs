import test from "node:test";
import assert from "node:assert/strict";

import {
  UNCLASSIFIED_CATEGORY,
  buildCategoryGrowthReport,
  cagrPercent,
  classifyCategoryStatus,
  consecutiveDecliningMonths,
  createCategoryGrowthAccumulator,
  enumerateMonths,
  buildContributionGridRows,
  dimensionValue,
  formatAmountWithDelta,
  formatContributionPercent,
  formatGrowthPercent,
  formatSharePointDelta,
  formatWholePercent,
  growthPercent,
  ingestCategoryGrowthRows,
  emptyItemGrowthFilters,
  pickBiMeasure,
  monthChangeTone,
  monthGridTotals,
  monthsInQuarter,
  normalizeGrowthFilters,
  normalizeCategoryName,
  quarterGridTotals,
  yearGridTotals,
  yearCellComparisonPrevious,
  attachAvgPayingDaysToGrowthReport,
  quarterKeyFromMonthKey,
  quarterLabel,
  selectRecentGrowthMonths,
  selectRecentGrowthQuarters,
  silentMonthCount,
} from "../app/lib/categoryGrowth.js";
import {
  avgPayingDaysFromOutstandingCustomer,
  outstandingBucketMidpointDays,
} from "../app/lib/biAvgPayingDays.js";

test("blank categories become Unclassified", () => {
  assert.equal(normalizeCategoryName(""), UNCLASSIFIED_CATEGORY);
  assert.equal(normalizeCategoryName("  Fridge  "), "Fridge");
});

test("Body Care folds into Personal Care", () => {
  assert.equal(normalizeCategoryName("Body Care"), "Personal Care");
  assert.equal(normalizeCategoryName("  body   care  "), "Personal Care");
  assert.equal(normalizeCategoryName("Personal Care"), "Personal Care");
});

test("current year cell compares to prior YTD not full prior year", () => {
  const row = {
    yearValues: { 2025: 1000, 2026: 400 },
    priorYtd: 500,
  };
  assert.equal(yearCellComparisonPrevious(row, "2026", "2026", ["2025", "2026"], 1), 500);
  assert.equal(yearCellComparisonPrevious(row, "2025", "2026", ["2025", "2026"], 0), 0);
  assert.equal(growthPercent(400, 500), -20);
  assert.notEqual(growthPercent(400, 1000), -20);
});

test("avg paying days attach weights open-AR days by category sales", () => {
  assert.equal(outstandingBucketMidpointDays("0-30"), 15);
  assert.equal(outstandingBucketMidpointDays("31-60"), 46);
  assert.equal(avgPayingDaysFromOutstandingCustomer({
    buckets: { "0-30": 100, "31-60": 100 },
  }), 31);

  const report = {
    filters: { groupBy: "category" },
    groups: [
      { label: "Personal Care", category: "Personal Care", lifetime: 150 },
      { label: "Office", category: "Office", lifetime: 50 },
    ],
  };
  const enriched = attachAvgPayingDaysToGrowthReport(
    report,
    [
      { category: "Personal Care", customer_code: "C1", sales_amount: 100 },
      { category: "Personal Care", customer_code: "C2", sales_amount: 50 },
      { category: "Office", customer_code: "C1", sales_amount: 50 },
    ],
    new Map([["C1", 40], ["C2", 20]]),
  );
  assert.equal(enriched.groups[0].avgDaysToPay, 33);
  assert.equal(enriched.groups[1].avgDaysToPay, 40);
});

test("category growth merges Body Care into Personal Care", () => {
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, [
    {
      transaction_date: "2026-01-15",
      sales_amount: 100,
      category: "Body Care",
      item_code: "A1",
      item_name: "Lotion",
    },
    {
      transaction_date: "2026-01-20",
      sales_amount: 50,
      category: "Personal Care",
      item_code: "A2",
      item_name: "Soap",
    },
  ]);
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-01-31" });
  const personal = report.categories.find((row) => row.category === "Personal Care");
  assert.equal(Boolean(personal), true);
  assert.equal(personal.lifetime, 150);
  assert.equal(report.categories.some((row) => row.category === "Body Care"), false);
});

test("growth and CAGR use a prior baseline", () => {
  assert.equal(growthPercent(120, 100), 20);
  assert.equal(growthPercent(80, 0), null);
  assert.equal(Math.round(cagrPercent(100, 121, 2) * 10) / 10, 10);
  assert.equal(formatWholePercent(-12.34), "-12%");
  assert.equal(formatGrowthPercent(-12.34), "-12%");
  assert.equal(formatGrowthPercent(null), "—");
  assert.equal(formatAmountWithDelta(120, 100, true), `${Number(120).toLocaleString("en-SA")} +20%`);
  assert.equal(formatAmountWithDelta(80, 0, true), Number(80).toLocaleString("en-SA"));
  assert.equal(formatContributionPercent(42.4), "42%");
  assert.equal(formatSharePointDelta(42, 38, true), "+4pp");
});

test("contribution rows are each category's share of the period total", () => {
  const rows = buildContributionGridRows(
    [
      { label: "Building", monthValues: { "2026-08": 80, "2026-09": 50 } },
      { label: "Office", monthValues: { "2026-08": 20, "2026-09": 50 } },
    ],
    ["2026-08", "2026-09"],
  );
  assert.equal(rows[0].contributionValues["2026-08"], 80);
  assert.equal(rows[1].contributionValues["2026-08"], 20);
  assert.equal(rows[0].contributionValues["2026-09"], 50);
  assert.equal(rows[0].windowShare, 65);
});

test("enumerateMonths fills inclusive calendar months", () => {
  assert.deepEqual(enumerateMonths("2025-11", "2026-02"), [
    "2025-11",
    "2025-12",
    "2026-01",
    "2026-02",
  ]);
});

test("category growth report tracks yearly expansion since first sale", () => {
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, [
    { transaction_date: "2024-02-10", category: "Fridge", sales_amount: 100 },
    { transaction_date: "2024-08-10", category: "Fridge", sales_amount: 100 },
    { transaction_date: "2025-02-10", category: "Fridge", sales_amount: 160 },
    { transaction_date: "2025-08-10", category: "Fridge", sales_amount: 160 },
    { transaction_date: "2025-08-10", category: "Office", sales_amount: 40 },
    { transaction_date: "2026-02-10", category: "Fridge", sales_amount: 200 },
    { transaction_date: "2026-02-10", category: "", sales_amount: 10 },
  ]);

  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-09-11" });
  const fridge = report.categories.find((row) => row.category === "Fridge");
  const office = report.categories.find((row) => row.category === "Office");
  const unclassified = report.categories.find((row) => row.category === UNCLASSIFIED_CATEGORY);

  assert.equal(report.firstDate, "2024-02-10");
  assert.equal(report.lastDate, "2026-02-10");
  assert.deepEqual(report.years, ["2024", "2025", "2026"]);
  assert.equal(fridge.yearValues["2024"], 200);
  assert.equal(fridge.yearValues["2025"], 320);
  assert.equal(fridge.yearValues["2026"], 200);
  assert.equal(fridge.currentYtd, 200);
  assert.equal(fridge.priorYtd, 160);
  assert.equal(fridge.yoyPercent, 25);
  assert.equal(fridge.status, "green");
  assert.equal(office.status, "red");
  assert.equal(office.statusCode, "silent");
  assert.equal(unclassified.lifetime, 10);
  assert.equal(report.meta.decliningCount >= 1, true);
  assert.equal(report.alerts.some((alert) => alert.title === "Office"), true);
});

test("status lights flag year-over-year drops and new categories", () => {
  assert.equal(classifyCategoryStatus({ yoyPercent: -20 }).status, "red");
  assert.equal(classifyCategoryStatus({ momPercent: -16 }).status, "red");
  assert.equal(classifyCategoryStatus({
    momPercent: -100,
    currentMonthAmount: 88957,
    peakMonthAmount: 88957,
  }).code, "record_month");
  assert.equal(classifyCategoryStatus({ decliningMonths: 3 }).status, "red");
  assert.equal(classifyCategoryStatus({ yoyPercent: -8 }).status, "orange");
  assert.equal(classifyCategoryStatus({ yoyPercent: 12 }).status, "green");
  assert.equal(classifyCategoryStatus({ yearCount: 1 }).status, "neutral");
});

test("filters and group-by slice the same sales into different rows", () => {
  const rows = [
    { transaction_date: "2025-01-10", category: "Fridge", salesman_name: "Ali", salesman_code: "S1", customer_name: "Hotel", customer_code: "C1", item_name: "Ice", item_code: "I1", voucher_type: "SI", local_import: "Local", abc_class: "A", sales_amount: 100, quantity: 2 },
    { transaction_date: "2025-06-10", category: "Office", salesman_name: "Ali", salesman_code: "S1", customer_name: "Shop", customer_code: "C2", item_name: "Paper", item_code: "I2", voucher_type: "SI", local_import: "Import", abc_class: "B", sales_amount: 40, quantity: 8 },
    { transaction_date: "2026-02-10", category: "Fridge", salesman_name: "Omar", salesman_code: "S2", customer_name: "Hotel", customer_code: "C1", item_name: "Ice", item_code: "I1", voucher_type: "SR", local_import: "Local", abc_class: "A", sales_amount: 80, quantity: 1 },
  ];

  const salesmanAcc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(salesmanAcc, rows, { groupBy: "salesman" });
  const salesmanReport = buildCategoryGrowthReport(salesmanAcc, { asOfDate: "2026-09-11" });
  assert.equal(salesmanReport.groups.length, 2);
  assert.equal(salesmanReport.groups.some((row) => row.label === "Ali · S1"), true);

  const itemAcc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(itemAcc, rows, { groupBy: "item" });
  const itemReport = buildCategoryGrowthReport(itemAcc, { asOfDate: "2026-09-11" });
  assert.equal(emptyItemGrowthFilters().groupBy, "item");
  assert.equal(itemReport.groups.length, 2);
  assert.equal(itemReport.groups.some((row) => row.label === "Ice · I1"), true);
  assert.equal(itemReport.groups.find((row) => row.label === "Ice · I1").lifetime, 180);

  const fridgeAcc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(fridgeAcc, rows, {
    filters: { values: { category: ["Fridge"] } },
  });
  const fridgeReport = buildCategoryGrowthReport(fridgeAcc, { asOfDate: "2026-09-11" });
  assert.equal(fridgeReport.categories.length, 1);
  assert.equal(fridgeReport.categories[0].lifetime, 180);
  assert.equal(fridgeReport.meta.sourceRowCount, 3);
  assert.equal(fridgeReport.meta.rowCount, 2);

  const dateAcc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(dateAcc, rows, { filters: { dateFrom: "2026-01-01" } });
  const dateReport = buildCategoryGrowthReport(dateAcc, { asOfDate: "2026-09-11" });
  assert.equal(dateReport.lifetimeTotal, 80);
});

test("item growth merges same item codes even when names differ", () => {
  const rows = [
    {
      transaction_date: "2026-01-10",
      item_code: "A004555",
      item_name: "A004555_PHOTOCOPY PAPER OMNIA 80GSM 500SHEE/PCK , 5PCK/BOX",
      sales_amount: 1283,
    },
    {
      transaction_date: "2026-02-10",
      item_code: "a004555",
      item_name: "A004555 OMNIA PAPER DO NOT USEE",
      sales_amount: 543,
    },
    {
      transaction_date: "2026-02-10",
      item_code: "A000057",
      item_name: "PAPERLINE A4 80 GSM DO NOT USEE",
      sales_amount: 495,
    },
  ];
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, rows, { groupBy: "item" });
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-09-11" });

  assert.equal(report.groups.length, 2);
  const omnia = report.groups.find((row) => String(row.label).includes("A004555"));
  assert.ok(omnia);
  assert.equal(omnia.lifetime, 1826);
  assert.match(omnia.label, /PHOTOCOPY PAPER OMNIA/i);
  assert.equal(/do\s*not\s*use+/i.test(omnia.label), false);

  const filtered = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(filtered, rows, {
    filters: {
      groupBy: "item",
      values: { item: ["A004555 OMNIA PAPER DO NOT USEE · A004555"] },
    },
  });
  const filteredReport = buildCategoryGrowthReport(filtered, { asOfDate: "2026-09-11" });
  assert.equal(filteredReport.groups.length, 1);
  assert.equal(filteredReport.groups[0].lifetime, 1826);
});

test("salesman report dimensions merge Thamer's imported identity variants", () => {
  const rows = [
    { transaction_date: "2026-09-01", salesman_name: "Thamer", salesman_code: "SM002", sales_amount: 100 },
    { transaction_date: "2026-09-02", salesman_name: "THAMER", salesman_code: "THAMER", sales_amount: 200 },
    { transaction_date: "2026-09-03", salesman_name: "THAMER MOHAMMAD AHMED QASEM", salesman_code: "THAMER MOHAMMAD AHMED QASEM", sales_amount: 300 },
  ];
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, rows, { groupBy: "salesman" });
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-10-01" });

  assert.equal(report.groups.length, 1);
  assert.equal(report.groups[0].label, "Thamer · SM002");
  assert.equal(report.groups[0].lifetime, 600);
  assert.deepEqual(
    [...new Set(rows.flatMap((row) => [dimensionValue(row, "salesman_code"), dimensionValue(row, "salesman_name")]))],
    ["SM002", "Thamer"],
  );

  const legacyFilter = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(legacyFilter, rows, {
    filters: { groupBy: "salesman", values: { salesman: ["THAMER MOHAMMAD AHMED QASEM · THAMER MOHAMMAD AHMED QASEM"] } },
  });
  assert.equal(buildCategoryGrowthReport(legacyFilter, { asOfDate: "2026-10-01" }).groups[0].lifetime, 600);
});

test("MADIBA item-name slice isolates category sales and profit over time", () => {
  const rows = [
    { transaction_date: "2025-05-10", category: "Gloves", item_name: "MADIBA VINYL", sales_amount: 100, profit_amount: 25 },
    { transaction_date: "2026-05-10", category: "Gloves", item_name: "A1_Madiba Latex", sales_amount: 180, profit_amount: 45 },
    { transaction_date: "2026-05-10", category: "Gloves", item_name: "Other Latex", sales_amount: 300, profit_amount: 80 },
    { transaction_date: "2026-06-10", category: "Stationery", item_name: "MADIBA NOTEBOOK", sales_amount: 50, profit_amount: 10 },
  ];
  const filters = normalizeGrowthFilters({ itemNameContains: " MADIBA " });
  assert.equal(filters.itemNameContains, "madiba");
  for (const [measure, expected] of [["sales", 280], ["profit", 70]]) {
    const acc = createCategoryGrowthAccumulator();
    ingestCategoryGrowthRows(acc, rows, { filters, measure });
    const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-10-02" });
    assert.equal(report.lifetimeTotal, expected + (measure === "sales" ? 50 : 10));
    assert.equal(report.categories.find((row) => row.category === "Gloves").yearValues["2025"], measure === "sales" ? 100 : 25);
    assert.equal(report.categories.find((row) => row.category === "Gloves").yearValues["2026"], measure === "sales" ? 180 : 45);
    assert.equal(report.meta.rowCount, 3);
  }
});

test("silent and declining helpers count gaps and losing streaks", () => {
  assert.equal(silentMonthCount("2026-01", "2026-04"), 3);
  const byMonth = new Map([
    ["2026-01", 90],
    ["2026-02", 80],
    ["2026-03", 60],
    ["2026-04", 40],
  ]);
  assert.equal(consecutiveDecliningMonths(byMonth, "2026-04"), 3);
});

test("month cells compare to the previous month and keep the current month in view", () => {
  assert.equal(monthChangeTone(120, 100), "up");
  assert.equal(monthChangeTone(80, 100), "down");
  assert.equal(monthChangeTone(100, 100), "");
  assert.deepEqual(
    selectRecentGrowthMonths({
      firstMonth: "2025-01",
      lastDataMonth: "2026-08",
      asOfMonth: "2026-09",
    }),
    [
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
    ],
  );

  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, [
    { transaction_date: "2026-07-10", category: "Fridge", sales_amount: 100 },
    { transaction_date: "2026-08-10", category: "Fridge", sales_amount: 80 },
  ]);
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-09-11" });
  assert.equal(report.currentMonth, "2026-09");
  assert.equal(report.recentMonths.at(-1), "2026-09");
  assert.equal(report.categories[0].monthValues["2026-09"], 0);
});

test("month grid totals add a row total, month totals, and grand total", () => {
  const totals = monthGridTotals(
    [
      { monthValues: { "2026-07": 100, "2026-08": 80 } },
      { monthValues: { "2026-07": 20, "2026-08": 40 } },
    ],
    ["2026-07", "2026-08", "2026-09"],
  );
  assert.deepEqual(totals.rowTotals, [180, 60]);
  assert.deepEqual(totals.columnTotals, [120, 120, 0]);
  assert.equal(totals.grandTotal, 240);
});

test("year grid totals add a row total, year totals, and grand total", () => {
  const totals = yearGridTotals(
    [
      { yearValues: { 2025: 100, 2026: 80 } },
      { yearValues: { 2025: 20, 2026: 40 } },
    ],
    ["2025", "2026"],
  );
  assert.deepEqual(totals.rowTotals, [180, 60]);
  assert.deepEqual(totals.columnTotals, [120, 120]);
  assert.equal(totals.grandTotal, 240);
});

test("profit measure uses GP and stays separate from sales", () => {
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, [
    { transaction_date: "2026-02-10", category: "Fridge", sales_amount: 200, profit_amount: 40 },
    { transaction_date: "2026-03-10", category: "Fridge", sales_amount: 100, profit_amount: 25 },
  ], { measure: "profit" });
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-09-11" });
  assert.equal(report.lifetimeTotal, 65);
  assert.equal(report.categories[0].yearValues["2026"], 65);
  const picked = pickBiMeasure({ lifetimeTotal: 300, measures: { sales: { lifetimeTotal: 300 }, profit: { lifetimeTotal: 65 } } }, "profit");
  assert.equal(picked.lifetimeTotal, 65);
});

test("quarters roll months together and keep the current quarter as QTD", () => {
  assert.equal(quarterKeyFromMonthKey("2026-09"), "2026-Q3");
  assert.deepEqual(monthsInQuarter("2026-Q3"), ["2026-07", "2026-08", "2026-09"]);
  assert.deepEqual(monthsInQuarter("2026-Q3", "2026-08"), ["2026-07", "2026-08"]);
  assert.equal(quarterLabel("2026-Q3", "2026-Q3"), "Q3 26 QTD");
  assert.deepEqual(
    selectRecentGrowthQuarters({ firstMonth: "2024-02", asOfMonth: "2026-09" }),
    ["2024-Q4", "2025-Q1", "2025-Q2", "2025-Q3", "2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"],
  );

  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, [
    { transaction_date: "2026-01-10", category: "Fridge", sales_amount: 40 },
    { transaction_date: "2026-02-10", category: "Fridge", sales_amount: 60 },
    { transaction_date: "2026-04-10", category: "Fridge", sales_amount: 90 },
    { transaction_date: "2026-07-10", category: "Fridge", sales_amount: 25 },
    { transaction_date: "2026-08-10", category: "Fridge", sales_amount: 15 },
  ]);
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-09-11" });
  const fridge = report.categories.find((row) => row.category === "Fridge");
  assert.equal(report.currentQuarter, "2026-Q3");
  assert.equal(report.recentQuarters.at(-1), "2026-Q3");
  assert.equal(fridge.quarterValues["2026-Q1"], 100);
  assert.equal(fridge.quarterValues["2026-Q2"], 90);
  assert.equal(fridge.quarterValues["2026-Q3"], 40);

  const totals = quarterGridTotals(
    [
      { quarterValues: { "2026-Q1": 100, "2026-Q2": 90 } },
      { quarterValues: { "2026-Q1": 20, "2026-Q2": 10 } },
    ],
    ["2026-Q1", "2026-Q2", "2026-Q3"],
  );
  assert.deepEqual(totals.rowTotals, [190, 30]);
  assert.deepEqual(totals.columnTotals, [120, 100, 0]);
  assert.equal(totals.grandTotal, 220);
});

test("BI field filter ticks survive as plain growth filter values", async () => {
  const { selectedExcelFilterValues, toggleExcelFilterValue } = await import("../app/lib/excelColumnFilter.js");
  const ticked = toggleExcelFilterValue([], "JUNAID");
  const filters = normalizeGrowthFilters({ values: { salesman_name: selectedExcelFilterValues(ticked) } });
  assert.deepEqual(filters.values.salesman_name, ["JUNAID"]);
  const unticked = toggleExcelFilterValue(filters.values.salesman_name, "JUNAID");
  assert.deepEqual(selectedExcelFilterValues(unticked), []);
});

test("day_of_month filter compares till a particular date of each month", async () => {
  const { dayOfMonthRangeThrough, finalizeGrowthCatalogs, createGrowthCatalogs } = await import("../app/lib/categoryGrowth.js");
  const rows = [
    { transaction_date: "2026-01-05", category: "Fridge", sales_amount: 100 },
    { transaction_date: "2026-01-10", category: "Fridge", sales_amount: 50 },
    { transaction_date: "2026-01-20", category: "Fridge", sales_amount: 999 },
    { transaction_date: "2026-02-01", category: "Fridge", sales_amount: 80 },
    { transaction_date: "2026-02-15", category: "Fridge", sales_amount: 500 },
  ];
  const acc = createCategoryGrowthAccumulator();
  ingestCategoryGrowthRows(acc, rows, {
    filters: { values: { day_of_month: dayOfMonthRangeThrough(10) } },
  });
  const report = buildCategoryGrowthReport(acc, { asOfDate: "2026-02-28" });
  assert.equal(report.categories[0].monthValues["2026-01"], 150);
  assert.equal(report.categories[0].monthValues["2026-02"], 80);
  assert.equal(report.lifetimeTotal, 230);

  const catalogs = finalizeGrowthCatalogs(createGrowthCatalogs());
  assert.equal(catalogs.day_of_month.length, 31);
  assert.equal(catalogs.day_of_month[0], "01");
  assert.equal(catalogs.day_of_month[30], "31");
});
