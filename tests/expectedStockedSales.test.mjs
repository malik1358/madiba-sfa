import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildExpectedStockedSalesReport,
  detectSeasonalCalendarMonths,
  expectedStockedFamilyKeysMatch,
  expectedStockedItemFamilyKey,
  isExpectedStockedSalesItem,
  isLocalProductItemCode,
  pickSecondHighestMonth,
} from "../app/lib/expectedStockedSales.js";
import { resolveCanonicalItemCode } from "../app/lib/itemCodeAliases.js";

test("non-A0 item codes are local products", () => {
  assert.equal(isLocalProductItemCode("LP00318"), true);
  assert.equal(isLocalProductItemCode("lp100"), true);
  assert.equal(isLocalProductItemCode("TIMBER"), true);
  assert.equal(isLocalProductItemCode("B000122"), true);
  assert.equal(isLocalProductItemCode("ACTI9"), true);
  assert.equal(isLocalProductItemCode("ACCESS"), true);
  assert.equal(isLocalProductItemCode("ABS"), true);
  assert.equal(isLocalProductItemCode("A"), true);
  assert.equal(isLocalProductItemCode("A004101"), false);
  assert.equal(isLocalProductItemCode("A005215/1"), false);
  assert.equal(isLocalProductItemCode("a004075"), false);
});

test("expected stocked sales keeps A0 imports and local non-BM items", () => {
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "A004101",
    itemName: "Import fragrance",
    category: "Fragrance",
  }), true);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "A003623",
    itemName: "A003623_MDF 7.5 MM X 1220MM X 2440MM X",
    category: "Building Material",
  }), true);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "ACTI9",
    itemName: "Acti9 breaker",
    category: "Electronics",
  }), true);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "LP00656",
    itemName: "PP trolley",
    category: "Sundry",
  }), true);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "LP001",
    itemName: "Local board",
    category: "Building Material",
  }), false);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "TIMBER",
    itemName: "Timber Wood 100mm",
    category: "Building Material",
  }), false);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "LP00030",
    itemName: "Red Meranti",
    category: "Missing Category",
  }), false);
});

test("a GSM weight in the name does not let local building material through", () => {
  const wire = {
    itemCode: "LP00349",
    itemName: "Galvanized Barbed Wire 2.5mm, 2-Ply, With Zinc Coating (70-100 GSM)/200Mtr/Roll",
  };
  assert.equal(isExpectedStockedSalesItem({ ...wire, category: "Building Material" }), false);
  assert.equal(isExpectedStockedSalesItem({ ...wire, category: "Missing Category" }), false);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "LP00315",
    itemName: "Safety Vest Yellow 120 Gsm S",
    category: "Sundry",
  }), true);
  assert.equal(isExpectedStockedSalesItem({
    itemCode: "LP00688",
    itemName: "Detergent Powder Super hero (Blue) 10kg Bag",
    category: "Sundry",
  }), true);
});

test("detects seasonal calendar months from company peaks above median", () => {
  const season = detectSeasonalCalendarMonths([
    { month: "2026-04", sales: 400 },
    { month: "2026-05", sales: 420 },
    { month: "2026-06", sales: 450 },
    { month: "2026-07", sales: 480 },
    { month: "2026-08", sales: 900 },
    { month: "2026-09", sales: 1100 },
    { month: "2026-10", sales: 950 },
    { month: "2026-11", sales: 200 },
  ], { incompleteMonth: "2026-11" });

  assert.deepEqual(season.calendarMonths, ["08", "09", "10"]);
  assert.deepEqual(season.peakYearMonths, ["2026-09", "2026-10", "2026-08"]);
});

test("glove replacements merge through the alias list when the new catalogue code stays in the name", () => {
  assert.equal(
    expectedStockedFamilyKeysMatch(
      expectedStockedItemFamilyKey("A003948_Gloves, clear vinyl, L 100 pcs/box, 10 boxes /carton -"),
      expectedStockedItemFamilyKey("MADIBA VINYL GLOVES SIZE LARGE TRANSPARENT CLEAR (VG-L-70-MDB)"),
    ),
    false,
  );
  assert.equal(resolveCanonicalItemCode("A003948"), "A006299");
  assert.equal(resolveCanonicalItemCode("A006299"), "A006299");
});

test("scent, size, and catalogue-code variants stay separate", () => {
  const cocoa = expectedStockedItemFamilyKey("Madiba Beauty Lotion 400ml x 30 (Cocoa Butter)");
  const rose = expectedStockedItemFamilyKey("Madiba Beauty Lotion 400ml x 30 (Rose)");
  const age = expectedStockedItemFamilyKey("Madiba Beauty Lotion 400ml x 30 (Age Defying)");
  const aloe = expectedStockedItemFamilyKey("Madiba Beauty Lotion 400ml x 30 (Aloevera)");
  assert.equal(expectedStockedFamilyKeysMatch(cocoa, rose), false);
  assert.equal(expectedStockedFamilyKeysMatch(cocoa, age), false);
  assert.equal(expectedStockedFamilyKeysMatch(rose, aloe), false);

  const wipes60 = expectedStockedItemFamilyKey(
    "WET BABY WIPES FRAGRANCED 60 PIECES / PACKET X 24 PACKET / WHITE CARTON (BW-60-MD)",
  );
  const wipes120 = expectedStockedItemFamilyKey(
    "WET BABY WIPES FRAGRANCED 120 PIECES / PACKET X 24 PACKET / WHITE CARTON (BW-120-MD)",
  );
  assert.equal(expectedStockedFamilyKeysMatch(wipes60, wipes120), false);

  const scrub250 = expectedStockedItemFamilyKey("MADIBA SCRUB ALOE CUCUMBER - 250 GM - 6PCS X 8PACK");
  const scrub500 = expectedStockedItemFamilyKey("MADIBA SCRUB ALOE CUCUMBER - 500 GM - 6PCS X 4PACK");
  assert.equal(expectedStockedFamilyKeysMatch(scrub250, scrub500), false);
});

test("beauty lotion scents are not collapsed into one expected-sales row", () => {
  const now = new Date("2026-12-12T08:00:00+03:00");
  const scents = [
    ["A003457", "Madiba Beauty Lotion 400ml x 30 (Cocoa Butter)"],
    ["A003458", "Madiba Beauty Lotion 400ml x 30 (Aloevera)"],
    ["A003459", "Madiba Beauty Lotion 400ml x 30 (Rose)"],
    ["A003460", "Madiba Beauty Lotion 400ml x 30 (Age Defying)"],
  ];
  const rows = [
    { transaction_date: "2026-05-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 100, profit_amount: 20 },
    { transaction_date: "2026-06-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 110, profit_amount: 22 },
    { transaction_date: "2026-07-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 120, profit_amount: 24 },
    { transaction_date: "2026-08-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5000, profit_amount: 1000 },
    { transaction_date: "2026-09-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 6000, profit_amount: 1200 },
    { transaction_date: "2026-10-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5500, profit_amount: 1100 },
  ];
  scents.forEach(([code, name], index) => {
    rows.push(
      { transaction_date: "2026-05-10", item_code: code, item_name: name, category: "Personal Care", quantity: 10, sales_amount: 1000 + index, profit_amount: 200 },
      { transaction_date: "2026-06-10", item_code: code, item_name: name, category: "Personal Care", quantity: 8, sales_amount: 800 + index, profit_amount: 160 },
    );
  });
  const report = buildExpectedStockedSalesReport(rows, { now });
  const lotions = report.profitableRows.filter((row) => row.itemCode.startsWith("A00345") || row.itemCode === "A003460");
  assert.deepEqual(lotions.map((row) => row.itemCode).sort(), ["A003457", "A003458", "A003459", "A003460"]);
  assert.equal(lotions.filter((row) => row.itemName.includes("Cocoa Butter")).length, 1);
  assert.equal(lotions.find((row) => row.itemCode === "A003460").itemName.includes("Age Defying"), true);
});

test("second highest month is used when at least two eligible months exist", () => {
  const picked = pickSecondHighestMonth([
    { month: "2026-01", sales: 100, qty: 10 },
    { month: "2026-03", sales: 250, qty: 25 },
    { month: "2026-04", sales: 180, qty: 18 },
  ]);
  assert.equal(picked.expectedMonth, "2026-04");
  assert.equal(picked.expectedSales, 180);
  assert.equal(picked.expectedQty, 18);
  assert.equal(picked.peakMonth, "2026-03");
  assert.equal(picked.eligibleMonthCount, 3);
});

test("buildExpectedStockedSalesReport applies GP, local BM, and seasonal filters", () => {
  const now = new Date("2026-11-14T08:00:00+03:00");
  const rows = [
    // Company peaks in Aug/Sep/Oct so those calendar months drop.
    { transaction_date: "2026-05-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 10, sales_amount: 100, profit_amount: 20 },
    { transaction_date: "2026-06-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 20, sales_amount: 200, profit_amount: 40 },
    { transaction_date: "2026-07-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 30, sales_amount: 300, profit_amount: 60 },
    { transaction_date: "2026-08-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 80, sales_amount: 800, profit_amount: 160 },
    { transaction_date: "2026-09-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 90, sales_amount: 900, profit_amount: 180 },
    { transaction_date: "2026-10-10", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 85, sales_amount: 850, profit_amount: 170 },

    { transaction_date: "2026-05-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 5, sales_amount: 50, profit_amount: 12 },
    { transaction_date: "2026-06-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 8, sales_amount: 80, profit_amount: 20 },
    { transaction_date: "2026-07-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 6, sales_amount: 60, profit_amount: 15 },
    { transaction_date: "2026-08-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 40, sales_amount: 400, profit_amount: 100 },
    { transaction_date: "2026-09-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 50, sales_amount: 500, profit_amount: 125 },
    { transaction_date: "2026-10-12", item_code: "A001200", item_name: "Soap", category: "Personal Care", quantity: 45, sales_amount: 450, profit_amount: 110 },

    // Low GP item — excluded by GP cut (still A0 so it reaches the cohort gate).
    { transaction_date: "2026-05-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 10, sales_amount: 100, profit_amount: 5 },
    { transaction_date: "2026-06-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 10, sales_amount: 100, profit_amount: 5 },
    { transaction_date: "2026-07-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 10, sales_amount: 100, profit_amount: 5 },
    { transaction_date: "2026-08-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 40, sales_amount: 400, profit_amount: 20 },
    { transaction_date: "2026-09-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 50, sales_amount: 500, profit_amount: 25 },
    { transaction_date: "2026-10-15", item_code: "A001300", item_name: "Cheap", category: "Sundry", quantity: 45, sales_amount: 450, profit_amount: 22 },

    // Local building material — excluded.
    { transaction_date: "2026-05-20", item_code: "LP001", item_name: "Local", category: "Building Material", quantity: 10, sales_amount: 1000, profit_amount: 300 },
    { transaction_date: "2026-09-20", item_code: "LP001", item_name: "Local", category: "Building Material", quantity: 50, sales_amount: 5000, profit_amount: 1500 },
    { transaction_date: "2026-05-22", item_code: "TIMBER", item_name: "Timber Wood 100mm", category: "Building Material", quantity: 10, sales_amount: 2000, profit_amount: 600 },
    { transaction_date: "2026-09-22", item_code: "TIMBER", item_name: "Timber Wood 100mm", category: "Building Material", quantity: 40, sales_amount: 8000, profit_amount: 2400 },

    // Local non-BM items — included. Sales stay small so seasonal peaks stay Aug/Sep/Oct.
    { transaction_date: "2026-05-23", item_code: "ACTI9", item_name: "Acti9 breaker", category: "Electronics", quantity: 4, sales_amount: 80, profit_amount: 20 },
    { transaction_date: "2026-06-23", item_code: "ACTI9", item_name: "Acti9 breaker", category: "Electronics", quantity: 5, sales_amount: 90, profit_amount: 22 },
    { transaction_date: "2026-07-23", item_code: "ACTI9", item_name: "Acti9 breaker", category: "Electronics", quantity: 3, sales_amount: 70, profit_amount: 18 },
    { transaction_date: "2026-05-24", item_code: "LP00656", item_name: "PP trolley", category: "Sundry", quantity: 2, sales_amount: 40, profit_amount: 10 },
    { transaction_date: "2026-06-24", item_code: "LP00656", item_name: "PP trolley", category: "Sundry", quantity: 3, sales_amount: 50, profit_amount: 12 },
    { transaction_date: "2026-07-24", item_code: "LP00656", item_name: "PP trolley", category: "Sundry", quantity: 2, sales_amount: 45, profit_amount: 11 },

    // Current incomplete month — ignored.
    { transaction_date: "2026-11-02", item_code: "A001100", item_name: "Pen", category: "Stationery", quantity: 5, sales_amount: 50, profit_amount: 10 },
  ];

  const report = buildExpectedStockedSalesReport(rows, { now });
  assert.deepEqual(report.season.calendarMonths, ["08", "09", "10"]);
  assert.equal(report.incompleteMonth, "2026-11");
  assert.equal(report.summary.itemCount, 4);
  assert.equal(report.rows.some((row) => row.itemCode === "A001300"), false);
  assert.equal(report.rows.some((row) => row.itemCode === "LP001"), false);
  assert.equal(report.rows.some((row) => row.itemCode === "TIMBER"), false);
  assert.equal(report.rows.some((row) => row.itemCode === "ACTI9"), true);
  assert.equal(report.rows.some((row) => row.itemCode === "LP00656"), true);

  const pen = report.rows.find((row) => row.itemCode === "A001100");
  assert.equal(pen.expectedMonth, "2026-06");
  assert.equal(pen.expectedSales, 200);
  assert.equal(pen.peakMonth, "2026-07");
  assert.equal(pen.peakSales, 300);
  assert.ok(pen.gpPercent > 10);

  const soap = report.rows.find((row) => row.itemCode === "A001200");
  assert.equal(soap.expectedMonth, "2026-07");
  assert.equal(soap.expectedSales, 60);
  assert.equal(soap.peakMonth, "2026-06");

  const acti9 = report.rows.find((row) => row.itemCode === "ACTI9");
  assert.equal(acti9.expectedMonth, "2026-05");
  assert.equal(acti9.expectedSales, 80);
  assert.equal(acti9.peakMonth, "2026-06");

  const trolley = report.rows.find((row) => row.itemCode === "LP00656");
  assert.equal(trolley.expectedMonth, "2026-07");
  assert.equal(trolley.expectedSales, 45);
  assert.equal(trolley.peakMonth, "2026-06");

  assert.equal(report.summary.expectedSales, 385);
  assert.ok(Number.isFinite(report.summary.expectedProfit));
  assert.ok(Number.isFinite(report.summary.expectedGpPercent));
  assert.ok(Array.isArray(report.profitableRows));
  assert.ok(report.profitableSummary.itemCount >= report.summary.itemCount);
  const stationery = report.categoryRows.find((row) => row.category === "Stationery");
  const personal = report.categoryRows.find((row) => row.category === "Personal Care");
  assert.equal(stationery.expectedSales, 200);
  assert.equal(personal.expectedSales, 60);
  assert.equal(stationery.sharePercent, 51.95);
  assert.ok(Number.isFinite(stationery.expectedProfit));
  assert.ok(Number.isFinite(stationery.expectedGpPercent));
});

test("old and new glove codes are merged so history is not double-counted", () => {
  const now = new Date("2026-11-14T08:00:00+03:00");
  const rows = [
    // Company filler so Aug/Sep/Oct become seasonal peaks (must dominate glove months).
    { transaction_date: "2026-05-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 100, profit_amount: 20 },
    { transaction_date: "2026-06-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 110, profit_amount: 22 },
    { transaction_date: "2026-07-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 120, profit_amount: 24 },
    { transaction_date: "2026-08-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5000, profit_amount: 1000 },
    { transaction_date: "2026-09-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 6000, profit_amount: 1200 },
    { transaction_date: "2026-10-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5500, profit_amount: 1100 },

    // Old 100-pc large gloves
    { transaction_date: "2026-05-10", item_code: "A003948", item_name: "Gloves, clear vinyl, L 100 pcs/box, 10 boxes /carton -", category: "Personal Care", quantity: 10, sales_amount: 1000, profit_amount: 200 },
    { transaction_date: "2026-06-10", item_code: "A003948", item_name: "Gloves, clear vinyl, L 100 pcs/box, 10 boxes /carton -", category: "Personal Care", quantity: 12, sales_amount: 1200, profit_amount: 240 },
    { transaction_date: "2026-07-10", item_code: "A003948", item_name: "MADIBA VINYL GLOVES SIZE Do Not Use", category: "Personal Care", quantity: 8, sales_amount: 800, profit_amount: 160 },

    // New 70-pc large gloves — same product family
    { transaction_date: "2026-05-15", item_code: "A006299", item_name: "MADIBA VINYL GLOVES SIZE LARGE TRANSPARENT CLEAR (VG-L-70-MDB)", category: "Personal Care", quantity: 5, sales_amount: 500, profit_amount: 100 },
    { transaction_date: "2026-06-15", item_code: "A006299", item_name: "MADIBA VINYL GLOVES SIZE LARGE TRANSPARENT CLEAR (VG-L-70-MDB)", category: "Personal Care", quantity: 6, sales_amount: 600, profit_amount: 120 },
    { transaction_date: "2026-07-15", item_code: "A006299", item_name: "MADIBA VINYL GLOVES SIZE LARGE TRANSPARENT CLEAR (VG-L-70-MDB)", category: "Personal Care", quantity: 7, sales_amount: 700, profit_amount: 140 },
  ];

  const report = buildExpectedStockedSalesReport(rows, { now });
  const gloves = report.rows.filter((row) => row.itemCode === "A006299" || row.itemCode === "A003948");
  assert.equal(gloves.length, 1);
  assert.equal(gloves[0].itemCode, "A006299");
  assert.match(gloves[0].mergedFrom, /A003948/);
  // May = 1000+500, Jun = 1200+600, Jul = 800+700 → peak Jun 1800, second Jul 1500
  assert.equal(gloves[0].peakSales, 1800);
  assert.equal(gloves[0].expectedSales, 1500);
  assert.equal(gloves[0].expectedMonth, "2026-07");
  assert.equal(gloves[0].expectedProfit, 300);
  assert.equal(gloves[0].expectedGpPercent, 20);
});

test("profitable cohort includes GP between 0 and 10 and reports margin totals", () => {
  const now = new Date("2026-11-14T08:00:00+03:00");
  const rows = [
    { transaction_date: "2026-05-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 100, profit_amount: 20 },
    { transaction_date: "2026-06-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 110, profit_amount: 22 },
    { transaction_date: "2026-07-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 120, profit_amount: 24 },
    { transaction_date: "2026-08-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5000, profit_amount: 1000 },
    { transaction_date: "2026-09-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 6000, profit_amount: 1200 },
    { transaction_date: "2026-10-01", item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: 5500, profit_amount: 1100 },

    // Thin margin item: lifetime GP = 5% — excluded from GP>10, included in GP>0
    { transaction_date: "2026-05-10", item_code: "A001500", item_name: "Thin", category: "Sundry", quantity: 10, sales_amount: 1000, profit_amount: 50 },
    { transaction_date: "2026-06-10", item_code: "A001500", item_name: "Thin", category: "Sundry", quantity: 12, sales_amount: 1200, profit_amount: 60 },
    { transaction_date: "2026-07-10", item_code: "A001500", item_name: "Thin", category: "Sundry", quantity: 8, sales_amount: 800, profit_amount: 40 },
  ];
  const report = buildExpectedStockedSalesReport(rows, { now });
  assert.equal(report.rows.some((row) => row.itemCode === "A001500"), false);
  const thin = report.profitableRows.find((row) => row.itemCode === "A001500");
  assert.ok(thin);
  assert.equal(thin.expectedSales, 1000);
  assert.equal(thin.expectedProfit, 50);
  assert.equal(thin.expectedGpPercent, 5);
  assert.ok(report.profitableSummary.expectedSales > report.summary.expectedSales);
});

// Established filler: seasonal peaks land on Aug/Sep/Oct and the item has a long history.
const fillerMonths = [["05", 100], ["06", 110], ["07", 120], ["08", 5000], ["09", 6000], ["10", 5500], ["11", 130]];
const filler = fillerMonths.map(([month, sales]) => ({
  transaction_date: `2026-${month}-01`, item_code: "A001900", item_name: "Filler", category: "Sundry", quantity: 1, sales_amount: sales, profit_amount: sales / 5,
}));
const sale = (date, code, sales, profit, extra = {}) => ({
  transaction_date: date, item_code: code, item_name: `Item ${code}`, category: "Sundry", quantity: 10, sales_amount: sales, profit_amount: profit, ...extra,
});
const buildAt = (now, rows) => buildExpectedStockedSalesReport([...filler, ...rows], { now: new Date(now) });
const findRow = (report, code) => report.profitableRows.find((row) => row.itemCode === code);

test("a new item counts right after its first sale, scaled by days of history", () => {
  const report = buildAt("2026-12-11T08:00:00+03:00", [
    sale("2026-12-01", "LP00688", 2000, 400, { item_name: "Detergent Powder Super hero (Blue) 10kg Bag" }),
    sale("2026-12-10", "LP00688", 1000, 200, { item_name: "Detergent Powder Super hero (Blue) 10kg Bag" }),
  ]);
  const row = findRow(report, "LP00688");
  assert.equal(row.estimateDays, 10);
  assert.equal(row.estimateSales, 3000);
  assert.equal(row.expectedSales, 9000);
  assert.equal(row.expectedProfit, 1800);
  assert.equal(row.expectedQty, 60);
  assert.equal(row.gpPercent, 20);
  assert.ok(report.rows.some((entry) => entry.itemCode === "LP00688"));
});

test("days of history run to the latest uploaded sale, not to today", () => {
  const report = buildAt("2026-12-20T08:00:00+03:00", [
    sale("2026-12-06", "LP00700", 500, 100),
    sale("2026-12-10", "A001900", 50, 10, { item_name: "Filler" }),
  ]);
  assert.equal(findRow(report, "LP00700").estimateDays, 5);
  assert.equal(findRow(report, "LP00700").expectedSales, 3000);
});

test("a late-month launch does not drop to its few days when the month closes", () => {
  const rows = [sale("2026-11-26", "LP00701", 600, 120), sale("2026-12-05", "LP00701", 400, 80)];
  const december = findRow(buildAt("2026-12-06T08:00:00+03:00", rows), "LP00701");
  assert.equal(december.estimateDays, 10);
  assert.equal(december.expectedSales, 3000);

  const january = findRow(buildAt("2027-01-03T08:00:00+03:00", [
    ...rows, sale("2026-12-20", "LP00701", 1600, 320),
  ]), "LP00701");
  assert.equal(january.estimateDays, null);
  assert.equal(january.expectedMonth, "2026-12");
  assert.equal(january.expectedSales, 2000);
});

test("established items ignore the open month", () => {
  const base = findRow(buildAt("2026-12-20T08:00:00+03:00", []), "A001900");
  const withOpenMonth = findRow(buildAt("2026-12-20T08:00:00+03:00", [
    sale("2026-12-15", "A001900", 9000, -9000, { item_name: "Filler" }),
  ]), "A001900");
  assert.deepEqual(withOpenMonth, base);
});

test("an old item whose only usable sales are this month is estimated", () => {
  const row = findRow(buildAt("2026-12-10T08:00:00+03:00", [
    sale("2026-09-05", "LP00702", 9000, 1800), sale("2026-12-06", "LP00702", 100, 20), sale("2026-12-10", "LP00702", 100, 20),
  ]), "LP00702");
  assert.equal(row.estimateDays, 5);
  assert.equal(row.expectedSales, 1200);
});

test("items that are not counted are listed with a reason", () => {
  const report = buildAt("2026-12-10T08:00:00+03:00", [
    sale("2026-12-05", "LP00703", 100, -5),
    sale("2026-09-05", "LP00704", 100, 20),
    sale("2026-12-05", "LP00705", 100, 20), sale("2026-12-06", "LP00705", -100, -20),
    sale("2026-12-05", "A009001", 90000, 18000, { item_name: "MDF board", category: "Building Material" }),
    sale("2026-12-05", "LP00706", 90000, 18000, { category: "Building Material" }),
  ]);
  const reasons = Object.fromEntries(report.skippedRows.map((row) => [row.itemCode, row.reason]));
  assert.deepEqual(reasons, {
    A009001: "new_building_material",
    LP00703: "no_profit",
    LP00704: "seasonal_only",
    LP00705: "no_net_sales",
  });
  assert.equal(findRow(report, "A009001"), undefined);
});

test("discontinued items are left out unless a merged code is still live", () => {
  const paper = { item_name: "PHOTOCOPY PAPER A4 80 GSM" };
  const rows = [
    ...["2026-05-05", "2026-06-05", "2026-07-05"].flatMap((date) => [
      sale(date, "A004078", 1000, 200, { item_name: "BOX FILE" }),
      sale(date, "A005425", 400, 80, paper),
      sale(date, "A004555", 600, 120, paper),
      sale(date, "A003946", 300, 60, { item_name: "GLOVES SMALL" }),
    ]),
    sale("2026-12-05", "LP00466", 100, 20),
  ];
  const report = buildExpectedStockedSalesReport([...filler, ...rows], {
    now: new Date("2026-12-10T08:00:00+03:00"),
    discontinuedCodes: new Set(["A004078", "A005425", "A003946", "A006297", "LP00466"]),
  });
  assert.equal(findRow(report, "A005425").expectedSales, 1000);
  const discontinued = report.skippedRows.filter((row) => row.reason === "discontinued").map((row) => row.itemCode);
  assert.deepEqual(discontinued.sort(), ["A004078", "A006297", "LP00466"]);
  discontinued.forEach((code) => {
    assert.equal(findRow(report, code), undefined);
    assert.equal(report.rows.some((row) => row.itemCode === code), false);
  });
});
