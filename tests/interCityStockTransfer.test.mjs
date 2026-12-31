import assert from "node:assert/strict";
import { test } from "node:test";
import { isEodStockSectionLabel } from "../app/lib/eodStock.js";
import {
  INTER_CITY_TRANSFER_SALES_DAYS,
  INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS,
  allocateJeddahInboundFromRiyadhFirst,
  applyCbmToInterCityReport,
  applyHighCbmSecondPeak,
  applyMasterUnitsToInterCityReport,
  buildInterCityStockTransferReport,
  buildPeakWeeklySalesByItemCity,
  buildSteadyStockAvailability,
  interCityAvailabilityHistoryStart,
  interCitySecondPeakCandidateCodes,
  findInterCityStockImbalances,
  interCityJeddahStockReady,
  interCityWeekKey,
  isInterCityExcludedItem,
  isInterCityImportItemCode,
  isReportableInterCityTransferRow,
  resolveInterCitySalesWindow,
  salesCityFromVoucherType,
  suggestTransferQty,
} from "../app/lib/interCityStockTransfer.js";

test("sales city comes from voucher type tokens", () => {
  assert.equal(salesCityFromVoucherType("RIYADH W/S CREDIT"), "riyadh");
  assert.equal(salesCityFromVoucherType("DAMMAM CASH SALES"), "dammam");
  assert.equal(salesCityFromVoucherType("JEDDAH W/S CREDIT"), "jeddah");
  assert.equal(salesCityFromVoucherType("SALES NON FOOD DIVISION"), "");
});

test("Monday-start week key groups dates in the same week", () => {
  assert.equal(interCityWeekKey("2026-11-09"), "2026-11-09"); // Monday
  assert.equal(interCityWeekKey("2026-11-11"), "2026-11-09"); // Wednesday
  assert.equal(interCityWeekKey("2026-11-08"), "2026-11-02"); // Sunday → prior Monday
});

test("Tally section titles are not treated as stock items", () => {
  assert.equal(isEodStockSectionLabel("NON FOOD DIVISION"), true);
  assert.equal(isEodStockSectionLabel("RIYADH W/H 1"), true);
  assert.equal(isEodStockSectionLabel("Location : DAMMAM W/H 1"), true);
  assert.equal(isEodStockSectionLabel("FRAGRANCE"), true);
  assert.equal(isEodStockSectionLabel("STATIONARY"), true);
  assert.equal(isEodStockSectionLabel("A004426_MADIBA LIGHTER"), false);
  assert.equal(isInterCityExcludedItem({ itemCode: "NON FOOD DIVISION", itemName: "NON FOOD DIVISION" }), true);
  assert.equal(isInterCityExcludedItem({ itemCode: "RIYADH W/H 1", itemName: "RIYADH W/H 1" }), true);
});

test("finds city transfer candidates whenever source has stock (including low destination stock)", () => {
  const { riyadhToDammam, dammamToRiyadh, storeToRiyadh, riyadhToStore } = findInterCityStockImbalances([
    {
      itemCode: "A004101",
      itemName: "Only Riyadh",
      unit: "PCS",
      cities: { riyadh: { qty: 40 }, dammam: { qty: 0 }, jeddah: { qty: 5 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004102",
      itemName: "Only Dammam",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 12 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004103",
      itemName: "Both",
      cities: { riyadh: { qty: 8 }, dammam: { qty: 3 }, jeddah: { qty: 0 }, store: { qty: 2 } },
    },
    {
      itemCode: "A004104",
      itemName: "Warehouse only",
      cities: { riyadh: { qty: 15 }, dammam: { qty: 4 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004105",
      itemName: "Store only",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 22 } },
    },
    {
      itemCode: "NON FOOD DIVISION",
      itemName: "NON FOOD DIVISION",
      cities: { riyadh: { qty: 99 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    },
  ]);

  assert.deepEqual(riyadhToDammam.map((row) => row.itemCode), ["A004101", "A004103", "A004104", "A004105"]);
  assert.deepEqual(dammamToRiyadh.map((row) => row.itemCode), ["A004102", "A004103", "A004104"]);
  assert.equal(riyadhToStore, undefined);
  assert.deepEqual(storeToRiyadh.map((row) => row.itemCode), ["A004105"]);
  assert.equal(riyadhToDammam[0].sourceQty, 40);
  assert.equal(riyadhToDammam[0].destinationQty, 0);
  assert.equal(riyadhToDammam[1].sourceQty, 10);
  assert.equal(riyadhToDammam[1].destinationQty, 3);
  assert.equal(storeToRiyadh[0].sourceQty, 22);
  assert.equal(storeToRiyadh[0].destinationQty, 0);
});

test("finds Jeddah candidates against Riyadh and Dammam", () => {
  const gaps = findInterCityStockImbalances([
    {
      itemCode: "A004101",
      itemName: "Riyadh and Jeddah",
      cities: { riyadh: { qty: 40 }, dammam: { qty: 0 }, jeddah: { qty: 5 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004102",
      itemName: "Only Dammam",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 12 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004106",
      itemName: "Only Jeddah",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 18 }, store: { qty: 0 } },
    },
    {
      itemCode: "A004107",
      itemName: "Riyadh and Dammam",
      cities: { riyadh: { qty: 9 }, dammam: { qty: 2 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    },
  ]);

  assert.deepEqual(gaps.riyadhToJeddah.map((row) => row.itemCode), ["A004101", "A004107"]);
  assert.equal(gaps.riyadhToJeddah[0].sourceQty, 40);
  assert.equal(gaps.riyadhToJeddah[0].destinationQty, 5);
  assert.equal(gaps.riyadhToJeddah[1].sourceQty, 9);
  assert.equal(gaps.riyadhToJeddah[1].destinationQty, 0);
  assert.deepEqual(gaps.dammamToJeddah.map((row) => row.itemCode), ["A004102", "A004107"]);
  assert.deepEqual(gaps.jeddahToRiyadh.map((row) => row.itemCode), ["A004101", "A004106"]);
  assert.deepEqual(gaps.jeddahToDammam.map((row) => row.itemCode), ["A004101", "A004106"]);
});

test("missing Jeddah upload still lists transfers into Jeddah and keeps 30 days at origin", () => {
  assert.equal(interCityJeddahStockReady({ citiesPresent: ["riyadh", "dammam"], coverage: { jeddahItems: 0 } }), false);
  assert.equal(interCityJeddahStockReady({ citiesPresent: ["jeddah"], coverage: { jeddahItems: 0 } }), true);
  assert.equal(interCityJeddahStockReady({ citiesPresent: [], coverage: { jeddahItems: 3 } }), true);

  const missing = buildInterCityStockTransferReport({
    stockDate: "2026-12-20",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-21T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004900",
        itemName: "Riyadh only",
        unit: "CTN",
        cities: { riyadh: { qty: 20 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004902",
        itemName: "Dammam only",
        unit: "CTN",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 18 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [],
  });
  assert.equal(missing.jeddahStockReady, false);
  assert.equal(missing.directions.riyadhToDammam.itemCount, 1);
  assert.equal(missing.directions.riyadhToJeddah.itemCount, 1);
  assert.equal(missing.directions.riyadhToJeddah.rows[0].itemCode, "A004900");
  assert.equal(missing.directions.dammamToJeddah.itemCount, 1);
  assert.equal(missing.directions.dammamToJeddah.rows[0].itemCode, "A004902");
  assert.equal(missing.directions.jeddahToRiyadh.itemCount, 0);
  assert.equal(missing.directions.jeddahToDammam.itemCount, 0);

  const reserved = buildInterCityStockTransferReport({
    stockDate: "2026-12-20",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-21T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004903",
        itemName: "Jeddah inbound reserve",
        unit: "CTN",
        cities: { riyadh: { qty: 100 }, dammam: { qty: 80 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004904",
        itemName: "Jeddah inbound blocked",
        unit: "CTN",
        cities: { riyadh: { qty: 40 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      // Riyadh peak 21 → reserve 90; stock 100 → send at most 10 and leave ≥30 days.
      { item_code: "A004903", quantity: 21, sales_amount: 210, transaction_date: "2026-12-10", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      { item_code: "A004903", quantity: 35, sales_amount: 350, transaction_date: "2026-12-11", voucher_type: "JEDDAH W/S CREDIT", category: "Personal Care" },
      // Dammam peak 14 → reserve 60; stock 80 → can spare stock, still ≥30 days after.
      { item_code: "A004903", quantity: 14, sales_amount: 140, transaction_date: "2026-12-12", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      // Riyadh peak 70 → reserve 300 > stock 40 → blocked, omitted from the list.
      { item_code: "A004904", quantity: 70, sales_amount: 700, transaction_date: "2026-12-10", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
    ],
  });
  const fromRiyadh = reserved.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004903");
  const fromDammam = reserved.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A004903");
  assert.equal(fromRiyadh.suggestedQty, 10);
  assert.ok(fromRiyadh.daysCoverAfterAtSource >= 30);
  assert.equal(fromRiyadh.remainingAtSource, 90);
  assert.ok(fromDammam.suggestedQty > 0);
  assert.ok(fromDammam.daysCoverAfterAtSource >= 30);
  assert.equal(reserved.directions.riyadhToJeddah.rows.some((row) => row.itemCode === "A004904"), false);

  const ready = buildInterCityStockTransferReport({
    stockDate: "2026-12-20",
    citiesPresent: ["riyadh", "dammam", "jeddah"],
    now: new Date("2026-12-21T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004900",
        itemName: "Riyadh only",
        unit: "CTN",
        cities: { riyadh: { qty: 100 }, dammam: { qty: 4 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004901",
        itemName: "Jeddah only",
        unit: "CTN",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 11 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      { item_code: "A004900", quantity: 14, sales_amount: 140, transaction_date: "2026-12-10", voucher_type: "JEDDAH W/S CREDIT", category: "Personal Care" },
      { item_code: "A004900", quantity: 7, sales_amount: 70, transaction_date: "2026-12-11", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
    ],
  });
  assert.equal(ready.jeddahStockReady, true);
  assert.equal(ready.summary.jeddahStockItems, 1);
  const toJeddah = ready.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004900");
  // Jeddah peak 14 → daily 2 → 30-day target 60.
  assert.equal(toJeddah.suggestedQty, 60);
  assert.equal(toJeddah.peakWeeklyQty, 14);
  assert.equal(ready.directions.jeddahToRiyadh.rows[0].itemCode, "A004901");
  assert.equal(ready.directions.jeddahToDammam.rows[0].itemCode, "A004901");
});

test("Jeddah inbound is filled from Riyadh first and Dammam sends only the remainder", () => {
  const report = applyMasterUnitsToInterCityReport(buildInterCityStockTransferReport({
    stockDate: "2026-12-20",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-26T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004910",
        itemName: "Covered by Riyadh",
        unit: "CTN",
        cities: { riyadh: { qty: 40 }, dammam: { qty: 40 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004911",
        itemName: "Riyadh short, Dammam remainder",
        unit: "CTN",
        cities: { riyadh: { qty: 12 }, dammam: { qty: 40 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004912",
        itemName: "Dammam only",
        unit: "CTN",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 25 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [],
  }), {});

  // Independent lists would send 5 from Riyadh and 5 from Dammam for the same never-sold item.
  assert.equal(report.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004910").suggestedQty, 5);
  assert.equal(report.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A004910").suggestedQty, 5);

  const allocated = allocateJeddahInboundFromRiyadhFirst(report);
  const coveredRiyadh = allocated.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004910");
  assert.equal(coveredRiyadh.suggestedQty, 5);
  assert.equal(allocated.directions.dammamToJeddah.rows.some((row) => row.itemCode === "A004910"), false);

  const shortRiyadh = allocated.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004911");
  const remainderDammam = allocated.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A004911");
  // Never-sold Jeddah need is 5. Riyadh has only 12 and no sales pace, so it can send 5.
  // Use a sales-driven need below: this never-sold case is fully covered by Riyadh.
  assert.equal(shortRiyadh.suggestedQty, 5);
  assert.equal(remainderDammam, undefined);

  const dammamOnly = allocated.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A004912");
  assert.equal(dammamOnly.suggestedQty, 5);
  assert.equal(allocated.directions.riyadhToJeddah.rows.some((row) => row.itemCode === "A004912"), false);
});

test("Dammam sends only the Jeddah sales need Riyadh cannot cover", () => {
  const report = applyMasterUnitsToInterCityReport(buildInterCityStockTransferReport({
    stockDate: "2026-12-20",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-26T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004913",
        itemName: "Split Jeddah need",
        unit: "CTN",
        cities: { riyadh: { qty: 100 }, dammam: { qty: 80 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      // Riyadh peak 21 → reserve 90; stock 100 → Riyadh can send at most 10.
      { item_code: "A004913", quantity: 21, sales_amount: 210, transaction_date: "2026-12-10", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      // Jeddah peak 35 → 30-day target 150.
      { item_code: "A004913", quantity: 35, sales_amount: 350, transaction_date: "2026-12-11", voucher_type: "JEDDAH W/S CREDIT", category: "Personal Care" },
      // Dammam peak 14 → reserve 60; stock 80 → Dammam can send at most 20.
      { item_code: "A004913", quantity: 14, sales_amount: 140, transaction_date: "2026-12-12", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
    ],
  }), {});

  const allocated = allocateJeddahInboundFromRiyadhFirst(report);
  const fromRiyadh = allocated.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A004913");
  const fromDammam = allocated.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A004913");
  assert.equal(fromRiyadh.suggestedQty, 10);
  assert.ok(fromRiyadh.daysCoverAfterAtSource >= 30);
  // Need 75, Riyadh sends 10, Dammam can spare 20, so Dammam sends 20 and Jeddah is still short.
  assert.equal(fromDammam.suggestedQty, 20);
  assert.equal(fromDammam.remainderAfterRiyadh, false);
  assert.ok(fromDammam.daysCoverAfterAtSource >= 30);
  assert.equal(fromRiyadh.afterAtDestination, 30);
  assert.equal(fromDammam.afterAtDestination, 30);
});

test("keeps only A0 import codes and drops local LP / non-A0 series", () => {
  assert.equal(isInterCityImportItemCode("A004101"), true);
  assert.equal(isInterCityImportItemCode("A005215/1"), true);
  assert.equal(isInterCityImportItemCode("LP00656"), false);
  assert.equal(isInterCityImportItemCode("B004101"), false);
  assert.equal(isInterCityExcludedItem({
    itemCode: "LP00656",
    itemName: "3PCS PP TROLLY-2242/2243-20-24-28",
    category: "Sundry",
  }), true);
});

test("excludes building-material items by category or name, and all local codes", () => {
  const { riyadhToDammam, dammamToRiyadh } = findInterCityStockImbalances(
    [
      {
        itemCode: "A004200",
        itemName: "Office stapler",
        cities: { riyadh: { qty: 10 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004201",
        itemName: "Rebar 12mm",
        cities: { riyadh: { qty: 20 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004202",
        itemName: "Generic pack",
        category: "Building Material",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 8 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "LP00318",
        itemName: "Latex gloves",
        category: "Building Material",
        cities: { riyadh: { qty: 5 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "LP00030",
        itemName: "Red Meranti 52 X 26 X 430",
        cities: { riyadh: { qty: 8 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "LP00219",
        itemName: "Projector LED 400 W , 6500K, IP66, INVINCI,",
        cities: { riyadh: { qty: 1 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "LP00656",
        itemName: "3PCS PP TROLLY-2242/2243-20-24-28",
        category: "Sundry",
        cities: { riyadh: { qty: 12 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004203",
        itemName: "Sales-tagged board",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 4 }, jeddah: { qty: 0 } },
      },
    ],
    {
      categoryByCode: new Map([
        ["A004203", "Building Material"],
        ["LP00219", "Building Material"],
      ]),
    },
  );

  assert.deepEqual(riyadhToDammam.map((row) => row.itemCode), ["A004200"]);
  assert.deepEqual(dammamToRiyadh.map((row) => row.itemCode), []);
});

test("report excludes local codes and BM via items_master category", () => {
  const report = buildInterCityStockTransferReport({
    stockRows: [
      {
        itemCode: "LP00219",
        itemName: "Projector LED 400 W , 6500K, IP66, INVINCI,",
        cities: { riyadh: { qty: 4 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "LP00030",
        itemName: "Red Meranti 52 X 26 X 430",
        cities: { riyadh: { qty: 3 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "LP00656",
        itemName: "3PCS PP TROLLY-2242/2243-20-24-28",
        category: "Sundry",
        cities: { riyadh: { qty: 7 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004200",
        itemName: "Office stapler",
        cities: { riyadh: { qty: 10 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [],
    masterCategoryRows: [
      { item_code: "LP00219", category: "Building Material" },
    ],
    now: new Date("2026-12-03T09:00:00+03:00"),
  });

  assert.deepEqual(
    report.directions.riyadhToDammam.rows.map((row) => row.itemCode),
    ["A004200"],
  );
});

test("peak weekly sales uses the highest week for the destination city", () => {
  const peaks = buildPeakWeeklySalesByItemCity([
    { item_code: "A004301", quantity: 10, sales_amount: 100, transaction_date: "2026-05-05", voucher_type: "DAMMAM W/S CREDIT" },
    { item_code: "A004301", quantity: 20, sales_amount: 200, transaction_date: "2026-05-06", voucher_type: "DAMMAM W/S CREDIT" },
    { item_code: "A004301", quantity: 5, sales_amount: 50, transaction_date: "2026-06-02", voucher_type: "DAMMAM W/S CREDIT" },
    { item_code: "A004301", quantity: 100, sales_amount: 1000, transaction_date: "2026-05-05", voucher_type: "RIYADH W/S CREDIT" },
    { item_code: "A004301", quantity: 50, sales_amount: -10, transaction_date: "2026-05-07", voucher_type: "DAMMAM CREDIT NOTE" },
  ]);

  const dammam = peaks.get("A004301|dammam");
  assert.equal(dammam.peakWeeklyQty, 30);
  assert.equal(dammam.peakWeekKey, "2026-05-04");
  assert.equal(peaks.get("A004301|riyadh").peakWeeklyQty, 100);
});

test("suggested transfer covers 15 days from peak weekly demand and caps at source", () => {
  // Peak week 70 → daily 10 → 15-day target 150; source only has 40.
  const capped = suggestTransferQty({
    sourceQty: 40,
    destinationQty: 0,
    peakWeeklyQty: 70,
    coverDays: 15,
  });
  assert.equal(capped.dailyDemand, 10);
  assert.equal(capped.targetCoverQty, 150);
  assert.equal(capped.suggestedQty, 40);
  assert.equal(capped.cappedBySource, true);

  const exact = suggestTransferQty({
    sourceQty: 200,
    destinationQty: 0,
    peakWeeklyQty: 70,
    coverDays: 15,
  });
  assert.equal(exact.suggestedQty, 150);
  assert.equal(exact.daysCoverAfter, 15);
  assert.equal(exact.daysCoverAfterAtDestination, 15);
  assert.equal(exact.cappedBySource, false);

  const withSourcePace = suggestTransferQty({
    sourceQty: 200,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 35,
    coverDays: 15,
    sourceReserveDays: 30,
  });
  // Dest cover 150; source reserve ceil(35/7*30)=150; max transfer 50 → remaining 150 → source days 30
  assert.equal(withSourcePace.suggestedQty, 50);
  assert.equal(withSourcePace.daysCoverAfterAtSource, 30);
  assert.equal(withSourcePace.daysCoverAfterAtDestination, 5);

  const noSales = suggestTransferQty({
    sourceQty: 25,
    destinationQty: 0,
    peakWeeklyQty: 0,
    coverDays: 15,
  });
  assert.equal(noSales.targetCoverQty, 5);
  assert.equal(noSales.suggestedQty, 5);
  assert.equal(noSales.usedUnsoldMinimum, true);

  const noSalesShortSource = suggestTransferQty({
    sourceQty: 3,
    destinationQty: 0,
    peakWeeklyQty: 0,
    coverDays: 15,
  });
  assert.equal(noSalesShortSource.suggestedQty, 3);
  assert.equal(noSalesShortSource.cappedBySource, true);
});

test("builds both direction reports with suggested quantities", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004400",
        itemName: "Gloves",
        unit: "CTN",
        cities: { riyadh: { qty: 100 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004401",
        itemName: "Tape",
        unit: "PCS",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 50 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004402",
        itemName: "Plywood sheet",
        unit: "PCS",
        cities: { riyadh: { qty: 80 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004403",
        itemName: "Never sold in Dammam",
        unit: "CTN",
        cities: { riyadh: { qty: 12 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "NON FOOD DIVISION",
        itemName: "NON FOOD DIVISION",
        cities: { riyadh: { qty: 50 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      // Window for now=2026-11-09 is 2026-10-06 → 2026-11-09 (35 days).
      // Dammam peak week for A004400: 35 → daily 5 → 15-day target 75
      { item_code: "A004400", quantity: 20, sales_amount: 200, transaction_date: "2026-10-19", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      { item_code: "A004400", quantity: 15, sales_amount: 150, transaction_date: "2026-10-21", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      { item_code: "A004400", quantity: 4, sales_amount: 40, transaction_date: "2026-10-28", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      // Riyadh source pace 7/week → reserve 30; stock 100 → max 70; after send cover = 30.
      { item_code: "A004400", quantity: 7, sales_amount: 70, transaction_date: "2026-10-20", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      // Outside the 35-day window: must be ignored (would otherwise raise the peak to 200)
      { item_code: "A004400", quantity: 200, sales_amount: 2000, transaction_date: "2026-10-05", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      // Riyadh peak week for A004401: 14 → daily 2 → 15-day target 30
      { item_code: "A004401", quantity: 14, sales_amount: 140, transaction_date: "2026-10-20", voucher_type: "RIYADH CASH SALES", category: "Office supplies" },
      { item_code: "A004401", quantity: 3, sales_amount: 30, transaction_date: "2026-11-03", voucher_type: "RIYADH W/S CREDIT", category: "Office supplies" },
      // Dammam source pace 7/week → reserve 30; stock 50 → max 20; after send cover = 30.
      { item_code: "A004401", quantity: 7, sales_amount: 70, transaction_date: "2026-10-21", voucher_type: "DAMMAM W/S CREDIT", category: "Office supplies" },
      // Building material sales must not create a transfer row
      { item_code: "A004402", quantity: 40, sales_amount: 400, transaction_date: "2026-10-21", voucher_type: "DAMMAM W/S CREDIT", category: "Building Material" },
    ],
  });

  assert.equal(report.stockDate, "2026-11-08");
  assert.equal(report.coverDays, 15);
  assert.equal(report.directions.riyadhToDammam.itemCount, 2);
  const gloves = report.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A004400");
  const unsold = report.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A004403");
  assert.equal(gloves.suggestedQty, 70);
  assert.equal(gloves.peakWeeklyQty, 35);
  assert.equal(gloves.destinationSalesQty, 39);
  assert.equal(gloves.destinationSalesQty6m, 39);
  assert.equal(gloves.sourceMonthReserveQty, 30);
  assert.equal(gloves.cappedBySourceReserve, true);
  assert.equal(gloves.blockedBySourceReserve, false);
  assert.ok(gloves.daysCoverAfterAtSource >= 30);
  assert.equal(unsold.suggestedQty, 5);
  assert.equal(unsold.usedUnsoldMinimum, true);
  assert.equal(unsold.daysCoverAfterAtSource, null);
  assert.equal(report.directions.riyadhToDammam.rows.some((row) => row.itemCode === "NON FOOD DIVISION"), false);
  assert.equal(report.directions.dammamToRiyadh.itemCount, 1);
  assert.equal(report.directions.dammamToRiyadh.rows[0].suggestedQty, 20);
  assert.ok(report.directions.dammamToRiyadh.rows[0].daysCoverAfterAtSource >= 30);
  assert.equal(report.summary.riyadhToDammamSuggestedQty, 75);
  assert.equal(report.summary.dammamToRiyadhSuggestedQty, 20);
  assert.equal(report.directions.riyadhToStore, undefined);
});

test("store-only Riyadh stock still counts as in Riyadh vs Dammam and Store → Riyadh", () => {
  const { riyadhToDammam, dammamToRiyadh, storeToRiyadh } = findInterCityStockImbalances([
    {
      itemCode: "A004500",
      itemName: "Shop only",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 9 } },
    },
  ]);
  assert.deepEqual(riyadhToDammam.map((row) => row.itemCode), ["A004500"]);
  assert.equal(riyadhToDammam[0].sourceQty, 9);
  assert.deepEqual(dammamToRiyadh, []);
  assert.deepEqual(storeToRiyadh.map((row) => row.itemCode), ["A004500"]);
  assert.equal(storeToRiyadh[0].sourceQty, 9);
  assert.equal(storeToRiyadh[0].destinationQty, 0);
});

test("sales window is 35 days and the source reserve is 30 days", () => {
  assert.equal(INTER_CITY_TRANSFER_SALES_DAYS, 35);
  assert.equal(INTER_CITY_TRANSFER_SOURCE_RESERVE_DAYS, 30);
  const window = resolveInterCitySalesWindow({ now: new Date("2026-11-09T08:00:00+03:00") });
  assert.equal(window.fromDate, "2026-10-06");
  assert.equal(window.toDate, "2026-11-09");
  assert.equal(window.days, 35);
  assert.equal(window.sourceReserveDays, 30);
});

test("source keeps 30 days of its own peak weekly sales before transferring", () => {
  // Source peak 14/week → reserve ceil(14/7*30)=60; source 100 → max transferable 40.
  const capped = suggestTransferQty({
    sourceQty: 100,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 14,
  });
  assert.equal(capped.targetCoverQty, 150);
  assert.equal(capped.sourceMonthReserveQty, 60);
  assert.equal(capped.maxTransferable, 40);
  assert.equal(capped.suggestedQty, 40);
  assert.equal(capped.remainingAtSource, 60);
  assert.equal(capped.cappedBySourceReserve, true);
  assert.equal(capped.blockedBySourceReserve, false);

  // Destination need smaller than the spare stock: no reserve cap.
  const small = suggestTransferQty({
    sourceQty: 100,
    destinationQty: 0,
    peakWeeklyQty: 14,
    sourcePeakWeeklyQty: 14,
  });
  assert.equal(small.targetCoverQty, 30);
  assert.equal(small.suggestedQty, 30);
  assert.equal(small.cappedBySourceReserve, false);

  // Source peak 28/week → reserve 120 > stock 100 → nothing may move.
  const blocked = suggestTransferQty({
    sourceQty: 100,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 28,
  });
  assert.equal(blocked.sourceMonthReserveQty, 120);
  assert.equal(blocked.maxTransferable, 0);
  assert.equal(blocked.suggestedQty, 0);
  assert.equal(blocked.blockedBySourceReserve, true);
  assert.equal(blocked.cappedBySourceReserve, false);
});

test("report applies the source-city reserve from the source peak week", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004600",
        itemName: "Reserve limited",
        unit: "CTN",
        cities: { riyadh: { qty: 100 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004601",
        itemName: "Reserve blocked",
        unit: "CTN",
        cities: { riyadh: { qty: 50 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      // Riyadh peak 21/week → reserve 90 → max transferable 10; Dammam peak 35 → target 75.
      { item_code: "A004600", quantity: 21, sales_amount: 210, transaction_date: "2026-10-27", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      { item_code: "A004600", quantity: 35, sales_amount: 350, transaction_date: "2026-10-20", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      // Riyadh peak 70/week → reserve 300 > stock 50 → blocked.
      { item_code: "A004601", quantity: 70, sales_amount: 700, transaction_date: "2026-11-03", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      { item_code: "A004601", quantity: 35, sales_amount: 350, transaction_date: "2026-11-04", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
    ],
  });

  const limited = report.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A004600");
  assert.equal(limited.sourcePeakWeeklyQty, 21);
  assert.equal(limited.sourceMonthReserveQty, 90);
  assert.equal(limited.maxTransferableQty, 10);
  assert.equal(limited.targetCoverQty, 75);
  assert.equal(limited.suggestedQty, 10);
  assert.equal(limited.remainingAtSource, 90);
  assert.equal(limited.cappedBySourceReserve, true);
  assert.ok(limited.daysCoverAfterAtSource >= 30);

  // Blocked (source already under 30 days) is omitted from the report.
  assert.equal(report.directions.riyadhToDammam.rows.some((row) => row.itemCode === "A004601"), false);
  assert.equal(report.summary.riyadhToDammamSuggestedQty, 10);
});

test("CBM per carton multiplies suggested cartons and totals per direction", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004700",
        itemName: "With CBM",
        unit: "CTN",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A004701",
        itemName: "No CBM",
        unit: "CTN",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      { item_code: "A004700", quantity: 14, sales_amount: 140, transaction_date: "2026-10-20", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      { item_code: "A004700", quantity: 7, sales_amount: 70, transaction_date: "2026-10-21", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
      { item_code: "A004701", quantity: 14, sales_amount: 140, transaction_date: "2026-10-20", voucher_type: "DAMMAM W/S CREDIT", category: "Personal Care" },
      { item_code: "A004701", quantity: 7, sales_amount: 70, transaction_date: "2026-10-21", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
    ],
  });
  const withCbm = applyCbmToInterCityReport(
    applyMasterUnitsToInterCityReport(report, {}),
    { A004700: 0.125, A004799: 1 },
  );
  const rows = withCbm.directions.riyadhToDammam.rows;
  const priced = rows.find((row) => row.itemCode === "A004700");
  const unpriced = rows.find((row) => row.itemCode === "A004701");
  assert.equal(priced.suggestedQty, 30);
  assert.ok(priced.daysCoverAfterAtSource >= 30);
  assert.equal(priced.cbmPerCtn, 0.125);
  assert.equal(priced.totalCbm, 3.75);
  assert.equal(unpriced.cbmPerCtn, null);
  assert.equal(unpriced.totalCbm, null);
  assert.equal(withCbm.directions.riyadhToDammam.totalCbm, 3.75);
  assert.equal(withCbm.summary.riyadhToDammamTotalCbm, 3.75);
  // Each direction tab reads summary.<direction>TotalCbm beside its item count.
  Object.entries(withCbm.directions).forEach(([key, direction]) => {
    assert.equal(withCbm.summary[`${key}TotalCbm`], direction.totalCbm);
  });
});

test("unsold min stays 5 cartons after master-unit conversion when source cover holds", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004800",
        itemName: "Never sold at dest pcs",
        unit: "PCS",
        cities: { riyadh: { qty: 500 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      // Source pace only — dest never sold → unsold min 5 (after master conversion).
      { item_code: "A004800", quantity: 35, sales_amount: 350, transaction_date: "2026-10-20", voucher_type: "RIYADH W/S CREDIT", category: "Personal Care" },
    ],
  });
  const converted = applyMasterUnitsToInterCityReport(report, {
    A004800: { masterUom: "CTN", baseUom: "PCS", conv: 5 },
  });
  const row = converted.directions.riyadhToDammam.rows.find((r) => r.itemCode === "A004800");
  assert.equal(row.unit, "CTN");
  assert.equal(row.suggestedQty, 5);
  assert.equal(row.usedUnsoldMinimum, true);
  assert.equal(row.targetCoverQty, 5);
  assert.ok(row.daysCoverAfterAtSource >= 30);
});

test("sales, stock, and suggested transfer use the carton when closing qty is base", () => {
  const converted = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004462",
        itemName: "Kettle pcs labeled CTN",
        unit: "CTN",
        unitIsMaster: false,
        cities: { riyadh: { qty: 480 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
      {
        itemCode: "A003234",
        itemName: "Paper already cartons",
        unit: "",
        unitIsMaster: true,
        cities: { riyadh: { qty: 80 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      { item_code: "A004462", quantity: 160, sales_amount: 1600, transaction_date: "2026-10-20", voucher_type: "DAMMAM W/S CREDIT", category: "Sundry" },
      { item_code: "A004462", quantity: 80, sales_amount: 800, transaction_date: "2026-10-21", voucher_type: "RIYADH W/S CREDIT", category: "Sundry" },
      { item_code: "A003234", quantity: 50, sales_amount: 500, transaction_date: "2026-10-20", voucher_type: "DAMMAM W/S CREDIT", category: "Stationary" },
      { item_code: "A003234", quantity: 25, sales_amount: 250, transaction_date: "2026-10-21", voucher_type: "RIYADH W/S CREDIT", category: "Stationary" },
    ],
    masterUnits: {
      A004462: { masterUom: "CTN", baseUom: "PCS", conv: 16 },
      A003234: { masterUom: "Ctn", baseUom: "RIM", conv: 5 },
    },
  });
  const kettle = converted.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A004462");
  assert.equal(kettle.unit, "CTN");
  assert.equal(kettle.sourceQty, 30);
  assert.equal(kettle.peakWeeklyQty, 10);
  assert.equal(kettle.sourcePeakWeeklyQty, 5);
  // 15-day dest need is 22 CTN, but Riyadh must keep 30 days of its own pace (22 CTN).
  assert.equal(kettle.suggestedQty, 8);
  assert.equal(kettle.cappedBySourceReserve, true);
  assert.ok(kettle.daysCoverAfterAtSource >= 30);

  const paper = converted.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A003234");
  assert.equal(paper.unit, "CTN");
  assert.equal(paper.sourceQty, 80);
  assert.equal(paper.peakWeeklyQty, 10);
  assert.ok(paper.suggestedQty > 0);
  assert.ok(paper.suggestedQty < 80);
});

test("Jeddah 30-day target follows the carton peak, not the base-unit sales qty", () => {
  // A004092 packing is 96 pcs/CTN. A Jeddah peak week of 192 pcs is 2 CTN.
  // The old path converted the peak to 2 but left the target at the raw 412 pcs.
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-26",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-26T12:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004092",
        itemName: "MADIBA A5 SC NOTEBOOK 100SHEET",
        unit: "PCS",
        cities: { riyadh: { qty: 9600 }, dammam: { qty: 0 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      { item_code: "A004092", quantity: 192, sales_amount: 192, transaction_date: "2026-12-15", voucher_type: "JEDDAH W/S CREDIT", category: "Stationery" },
      { item_code: "A004092", quantity: 960, sales_amount: 960, transaction_date: "2026-12-16", voucher_type: "RIYADH W/S CREDIT", category: "Stationery" },
    ],
    masterUnits: {
      A004092: { masterUom: "CTN", baseUom: "PCS", conv: 96 },
    },
  });
  const row = report.directions.riyadhToJeddah.rows.find((entry) => entry.itemCode === "A004092");
  assert.equal(row.unit, "CTN");
  assert.equal(row.peakWeeklyQty, 2);
  assert.equal(row.sourceQty, 100);
  assert.equal(row.targetCoverQty, 9);
  assert.ok(row.suggestedQty > 0);
  assert.ok(row.suggestedQty <= 9);
  assert.notEqual(row.targetCoverQty, 412);
});

test("negative destination qty is shown but treated as zero for suggestions", () => {
  const raw = suggestTransferQty({
    sourceQty: 50,
    destinationQty: -212,
    peakWeeklyQty: 70,
  });
  assert.equal(raw.suggestedQty, 50);
  assert.equal(raw.afterAtDestination, 50);

  const report = buildInterCityStockTransferReport({
    stockDate: "2026-11-08",
    now: new Date("2026-11-09T08:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A004801",
        itemName: "Neg dest",
        unit: "CTN",
        cities: { riyadh: { qty: 80 }, dammam: { qty: -212 }, jeddah: { qty: 0 } },
      },
    ],
    saleRows: [
      {
        item_code: "A004801",
        quantity: 14,
        sales_amount: 140,
        transaction_date: "2026-10-20",
        voucher_type: "DAMMAM W/S CREDIT",
        category: "Personal Care",
      },
      {
        item_code: "A004801",
        quantity: 7,
        sales_amount: 70,
        transaction_date: "2026-10-21",
        voucher_type: "RIYADH W/S CREDIT",
        category: "Personal Care",
      },
    ],
  });
  const converted = applyMasterUnitsToInterCityReport(report, {});
  const row = converted.directions.riyadhToDammam.rows.find((r) => r.itemCode === "A004801");
  assert.equal(row.destinationQty, -212);
  assert.equal(row.targetCoverQty, 30);
  assert.equal(row.suggestedQty, 30);
  assert.equal(row.afterAtDestination, 30);
});

test("never leaves source under 30 days cover when source has sales pace", () => {
  // Source peak 70/week → daily 10 → must keep 300; stock 320 → max transfer 20.
  // Dest needs 150, but after any send source days cover must stay ≥ 30.
  const ok = suggestTransferQty({
    sourceQty: 320,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 70,
  });
  assert.equal(ok.sourceMonthReserveQty, 300);
  assert.equal(ok.suggestedQty, 20);
  assert.ok(ok.daysCoverAfterAtSource >= 30);

  // Already under 30 days at source (200 < 300 reserve) → send nothing.
  const under = suggestTransferQty({
    sourceQty: 200,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 70,
  });
  assert.equal(under.suggestedQty, 0);
  assert.equal(under.blockedBySourceReserve, true);
  assert.equal(under.remainingAtSource, 200);
  assert.ok(under.daysCoverAfterAtSource < 30);

  // No source sales pace → days cover is blank (not 0).
  const noPace = suggestTransferQty({
    sourceQty: 50,
    destinationQty: 0,
    peakWeeklyQty: 70,
    sourcePeakWeeklyQty: 0,
  });
  assert.equal(noPace.suggestedQty, 50);
  assert.equal(noPace.daysCoverAfterAtSource, null);

  assert.equal(isReportableInterCityTransferRow(ok), true);
  assert.equal(isReportableInterCityTransferRow(under), false);
  assert.equal(isReportableInterCityTransferRow(noPace), true);
});

function sale(code, date, quantity, city = "DAMMAM") {
  return { item_code: code, quantity, sales_amount: quantity * 10, transaction_date: date, voucher_type: `${city} W/S CREDIT`, category: "Stationery" };
}

function monthlyHistory(code, city = "DAMMAM", skip = "") {
  return ["2026-05-10", "2026-06-10", "2026-07-10", "2026-08-10", "2026-09-10", "2026-10-10", "2026-11-10"]
    .filter((date) => date !== skip)
    .map((date) => sale(code, date, 10, city));
}

test("steady stock needs a sale in every month for more than 6 months", () => {
  const recent = sale("A004800", "2026-12-20", 10);
  const steady = buildSteadyStockAvailability([...monthlyHistory("A004800"), recent]);
  assert.equal(steady.has("A004800"), true);

  const gap = buildSteadyStockAvailability([...monthlyHistory("A004800", "DAMMAM", "2026-09-10"), recent]);
  assert.equal(gap.has("A004800"), false);

  const short = buildSteadyStockAvailability([...monthlyHistory("A004800").slice(2), recent]);
  assert.equal(short.has("A004800"), false);

  const exactlySix = buildSteadyStockAvailability([sale("A004800", "2026-06-20", 10), ...monthlyHistory("A004800").slice(2), recent]);
  assert.equal(exactlySix.has("A004800"), false);

  const window = resolveInterCitySalesWindow({ now: new Date("2026-12-28T12:00:00+03:00") });
  assert.equal(interCityAvailabilityHistoryStart(window), "2026-04-24");
});

test("destination peak uses the 2nd-highest week after more than 6 steady months", () => {
  const stockRows = [{ itemCode: "A004801", itemName: "Steady item", unit: "PCS", cities: { riyadh: { qty: 10000 }, dammam: { qty: 0 } } }];
  const saleRows = [
    sale("A004801", "2026-12-08", 70),
    sale("A004801", "2026-12-15", 140),
    sale("A004801", "2026-12-22", 35),
    sale("A004801", "2026-12-08", 20, "RIYADH"),
    sale("A004801", "2026-12-15", 40, "RIYADH"),
  ];
  const base = { stockDate: "2026-12-28", now: new Date("2026-12-28T12:00:00+03:00"), stockRows, saleRows };
  const history = [...monthlyHistory("A004801"), ...monthlyHistory("A004801", "RIYADH")];

  const row = buildInterCityStockTransferReport({ ...base, availabilitySaleRows: history }).directions.riyadhToDammam.rows[0];
  assert.equal(row.usedSecondPeak, true);
  assert.equal(row.peakWeeklyQty, 70);
  assert.equal(row.peakWeekKey, "2026-12-07");
  assert.equal(row.highestPeakWeeklyQty, 140);
  assert.equal(row.targetCoverQty, 150);
  assert.equal(row.sourcePeakWeeklyQty, 40);

  const gapped = buildInterCityStockTransferReport({
    ...base,
    availabilitySaleRows: monthlyHistory("A004801", "DAMMAM", "2026-08-10"),
  }).directions.riyadhToDammam.rows[0];
  assert.equal(gapped.usedSecondPeak, false);
  assert.equal(gapped.peakWeeklyQty, 140);

  const masterUnits = { A004801: { masterUom: "CTN", baseUom: "PCS", conv: 10 } };
  const cartons = buildInterCityStockTransferReport({ ...base, availabilitySaleRows: history, masterUnits }).directions.riyadhToDammam.rows[0];
  assert.equal(cartons.peakWeeklyQty, 7);
  assert.equal(cartons.highestPeakWeeklyQty, 14);
  assert.equal(cartons.targetCoverQty, 15);

  const tiny = buildInterCityStockTransferReport({
    ...base,
    saleRows: [sale("A004801", "2026-12-08", 2), sale("A004801", "2026-12-15", 140)],
    availabilitySaleRows: history,
    masterUnits,
  }).directions.riyadhToDammam.rows[0];
  assert.equal(tiny.usedSecondPeak, false);
  assert.equal(tiny.peakWeeklyQty, 14);
  assert.equal(tiny.peakWeekKey, "2026-12-14");

  assert.deepEqual(
    interCitySecondPeakCandidateCodes(findInterCityStockImbalances(stockRows), buildPeakWeeklySalesByItemCity(saleRows)),
    ["A004801"],
  );
});

test("steady stock counts sales across all cities, so a new Jeddah destination can use the 2nd-highest week", () => {
  const history = monthlyHistory("A005355", "RIYADH").map((row, index) => (
    index < 3 ? { ...row, voucher_type: "SALES-NON FOOD DIVISION" } : row
  ));
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-28",
    now: new Date("2026-12-28T12:00:00+03:00"),
    stockRows: [{ itemCode: "A005355", itemName: "Westpoint Window AC 18K COOL ONLY", unit: "PCS", cities: { riyadh: { qty: 289 }, dammam: { qty: 0 }, jeddah: { qty: 0 } } }],
    saleRows: [
      sale("A005355", "2026-12-01", 52, "JEDDAH"),
      sale("A005355", "2026-12-15", 20, "JEDDAH"),
      sale("A005355", "2026-12-20", 32, "RIYADH"),
    ],
    availabilitySaleRows: history,
  });
  const row = report.directions.riyadhToJeddah.rows[0];
  assert.equal(row.usedSecondPeak, true);
  assert.equal(row.peakWeeklyQty, 20);
  assert.equal(row.highestPeakWeeklyQty, 52);
  assert.equal(row.sourcePeakWeeklyQty, 32);
});

test("rows above 10 CBM always use the 2nd-highest destination week", () => {
  const stock = (itemCode) => ({ itemCode, itemName: itemCode, unit: "PCS", cities: { riyadh: { qty: 1000 }, dammam: { qty: 1000 }, jeddah: { qty: 0 } } });
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-28",
    now: new Date("2026-12-28T12:00:00+03:00"),
    stockRows: ["A005355", "A005353", "A005356"].map(stock),
    saleRows: [
      sale("A005355", "2026-12-01", 52, "JEDDAH"),
      sale("A005355", "2026-12-15", 14, "JEDDAH"),
      sale("A005353", "2026-12-01", 5, "JEDDAH"),
      sale("A005353", "2026-12-15", 2, "JEDDAH"),
      sale("A005356", "2026-12-01", 52, "JEDDAH"),
    ],
    masterUnits: {},
  });
  const cbm = { A005355: 0.2833, A005353: 0.4, A005356: 0.3 };
  const out = applyCbmToInterCityReport(
    allocateJeddahInboundFromRiyadhFirst(applyHighCbmSecondPeak(report, cbm)),
    cbm,
  );
  const rows = Object.fromEntries(out.directions.riyadhToJeddah.rows.map((row) => [row.itemCode, row]));
  assert.equal(rows.A005355.usedSecondPeak, true);
  assert.equal(rows.A005355.peakWeeklyQty, 14);
  assert.equal(rows.A005355.peakWeekKey, "2026-12-14");
  assert.equal(rows.A005355.highestPeakWeeklyQty, 52);
  assert.equal(rows.A005355.targetCoverQty, 60);
  assert.equal(rows.A005355.suggestedQty, 60);
  assert.equal(rows.A005355.totalCbm, 16.998);
  assert.equal(rows.A005353.usedSecondPeak, false);
  assert.equal(rows.A005353.peakWeeklyQty, 5);
  assert.equal(rows.A005356.usedSecondPeak, false);
  assert.equal(rows.A005356.peakWeeklyQty, 52);
  assert.equal(out.directions.dammamToJeddah.rows.length, 0);
});

test("transfers out of Riyadh always leave at least 5 at Riyadh", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-28",
    now: new Date("2026-12-28T12:00:00+03:00"),
    stockRows: [
      { itemCode: "A007001", itemName: "No Riyadh pace", unit: "CTN", cities: { riyadh: { qty: 12 }, dammam: { qty: 0 }, jeddah: { qty: 5 } } },
      { itemCode: "A007002", itemName: "Riyadh holds only 5", unit: "CTN", cities: { riyadh: { qty: 5 }, dammam: { qty: 0 }, jeddah: { qty: 5 } } },
      { itemCode: "A007003", itemName: "Jeddah need", unit: "CTN", cities: { riyadh: { qty: 8 }, dammam: { qty: 50 }, jeddah: { qty: 0 } } },
    ],
    saleRows: [
      sale("A007001", "2026-12-15", 70, "DAMMAM"),
      sale("A007002", "2026-12-15", 70, "DAMMAM"),
      sale("A007003", "2026-12-15", 70, "JEDDAH"),
      sale("A007003", "2026-12-15", 7, "DAMMAM"),
    ],
  });
  const dammam = report.directions.riyadhToDammam.rows.find((row) => row.itemCode === "A007001");
  assert.equal(dammam.suggestedQty, 7);
  assert.equal(dammam.remainingAtSource, 5);
  assert.equal(dammam.cappedByRiyadhMinimum, true);
  assert.equal(report.directions.riyadhToDammam.rows.some((row) => row.itemCode === "A007002"), false);

  const riyadhJeddah = report.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A007003");
  assert.equal(riyadhJeddah.remainingAtSource >= 5 || !riyadhJeddah, true);
  const split = allocateJeddahInboundFromRiyadhFirst(report);
  const fromRiyadh = split.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A007003");
  const fromDammam = split.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A007003");
  assert.equal(fromRiyadh.suggestedQty, 3);
  assert.equal(fromRiyadh.remainingAtSource, 5);
  // Dammam keeps its own 30-day reserve (30), so it sends 20 of the 297 still needed.
  assert.equal(fromRiyadh.targetCoverQty, 300);
  assert.equal(fromDammam.suggestedQty, 20);
});

test("Riyadh minimum of 5 applies after carton conversion", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-28",
    now: new Date("2026-12-28T12:00:00+03:00"),
    stockRows: [{ itemCode: "A007004", itemName: "Pieces", unit: "PCS", cities: { riyadh: { qty: 40 }, dammam: { qty: 0 }, jeddah: { qty: 5 } } }],
    saleRows: [sale("A007004", "2026-12-15", 70, "DAMMAM")],
    masterUnits: { A007004: { masterUom: "CTN", baseUom: "PCS", conv: 5 } },
  });
  const row = report.directions.riyadhToDammam.rows[0];
  assert.equal(row.sourceQty, 8);
  assert.equal(row.suggestedQty, 3);
  assert.equal(row.remainingAtSource, 5);
});

test("only transfers into Jeddah cover 30 days; other cities stay at 15", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-30",
    now: new Date("2026-12-30T12:00:00+03:00"),
    stockRows: [
      { itemCode: "A007010", itemName: "From Riyadh", unit: "CTN", cities: { riyadh: { qty: 1000 }, dammam: { qty: 0 }, jeddah: { qty: 0 } } },
      { itemCode: "A007011", itemName: "From Jeddah", unit: "CTN", cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 1000 } } },
    ],
    saleRows: [
      sale("A007010", "2026-12-15", 14, "JEDDAH"),
      sale("A007010", "2026-12-15", 14, "DAMMAM"),
      sale("A007011", "2026-12-15", 14, "RIYADH"),
    ],
    masterUnits: {},
  });
  const { directions } = report;
  assert.equal(directions.riyadhToJeddah.coverDays, 30);
  assert.equal(directions.dammamToJeddah.coverDays, 30);
  assert.equal(directions.riyadhToDammam.coverDays, 15);
  assert.equal(directions.jeddahToRiyadh.coverDays, 15);
  assert.equal(directions.riyadhToJeddah.rows[0].suggestedQty, 60);
  assert.equal(directions.riyadhToJeddah.rows[0].daysCoverAfterAtDestination, 30);
  assert.equal(directions.riyadhToDammam.rows[0].suggestedQty, 30);
  assert.equal(directions.jeddahToRiyadh.rows[0].suggestedQty, 30);
});

test("low-stock destinations top up to max(cover target, 5) while source keeps 30-day reserve and min 5", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-31",
    citiesPresent: ["riyadh", "dammam"],
    now: new Date("2026-12-31T12:00:00+03:00"),
    stockRows: [
      // A003454 live case: Riyadh 28,189 pcs (392 CTN), Dammam 45 pcs (1 CTN), conv 72.
      // Dammam peak 144 pcs (2 CTN) → 15d target 5 CTN → shortfall 4 CTN.
      {
        itemCode: "A003454",
        itemName: "Madiba Pure Petrolium Jelly 100gm x 72 (Regular)",
        unit: "",
        unitIsMaster: false,
        cities: { riyadh: { qty: 28189 }, dammam: { qty: 45 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Slow-selling dest (peak 1 CTN/wk → 15d demand = 3 CTN < 5 floor): Dammam has 1 CTN → top up 4 CTN to 5.
      {
        itemCode: "A007101",
        itemName: "Slow seller min 5 floor",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 50 }, dammam: { qty: 1 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Unsold dest with partial stock (2 CTN): top up 3 CTN to 5.
      {
        itemCode: "A007102",
        itemName: "Unsold partial stock",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 20 }, dammam: { qty: 2 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Dest has ≥ 5 CTN (10 CTN) but below 15-day cover (peak 14/wk → target 30): top up 20 CTN.
      {
        itemCode: "A007103",
        itemName: "Below 15d cover with 10 CTN",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 200 }, dammam: { qty: 10 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Dest already covered (30 CTN >= target 30): omitted.
      {
        itemCode: "A007104",
        itemName: "Already covered",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 200 }, dammam: { qty: 30 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Source 30-day reserve blocks low-stock top-up: Riyadh 40 < reserve 60 (peak 14/wk).
      {
        itemCode: "A007105",
        itemName: "Blocked by Riyadh 30d reserve",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 40 }, dammam: { qty: 1 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Source 30-day reserve caps low-stock top-up: Riyadh 62, reserve 60 → sends at most 2 (not 4).
      {
        itemCode: "A007106",
        itemName: "Capped by Riyadh 30d reserve",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 62 }, dammam: { qty: 1 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Non-Riyadh source (Dammam) also keeps at least 5 CTN so it does not empty itself into Riyadh.
      {
        itemCode: "A007107",
        itemName: "Both under 5",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 4 }, dammam: { qty: 1 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      // Dammam has 10 CTN (no pace), Riyadh has 1 CTN (no pace) → Dammam sends 4, leaving 6 (>= 5).
      {
        itemCode: "A007108",
        itemName: "Dammam tops up Riyadh to 5",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 1 }, dammam: { qty: 10 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      sale("A003454", "2026-12-19", 144, "DAMMAM"),
      sale("A003454", "2026-12-01", 444, "RIYADH"),
      sale("A007101", "2026-12-19", 1, "DAMMAM"),
      sale("A007103", "2026-12-19", 14, "DAMMAM"),
      sale("A007103", "2026-12-19", 7, "RIYADH"),
      sale("A007104", "2026-12-19", 14, "DAMMAM"),
      sale("A007105", "2026-12-19", 14, "RIYADH"),
      sale("A007106", "2026-12-19", 14, "RIYADH"),
    ],
    masterUnits: {
      A003454: { masterUom: "CTN", baseUom: "PC", conv: 72 },
    },
  });

  const r2d = Object.fromEntries(report.directions.riyadhToDammam.rows.map((row) => [row.itemCode, row]));
  const d2r = Object.fromEntries(report.directions.dammamToRiyadh.rows.map((row) => [row.itemCode, row]));

  // A003454: 1 CTN in Dammam, 5 CTN target → send 4 CTN, leave 388 CTN at Riyadh (>> 30d reserve).
  assert.equal(r2d.A003454.sourceQty, 392);
  assert.equal(r2d.A003454.destinationQty, 1);
  assert.equal(r2d.A003454.targetCoverQty, 5);
  assert.equal(r2d.A003454.suggestedQty, 4);
  assert.equal(r2d.A003454.afterAtDestination, 5);
  assert.equal(r2d.A003454.remainingAtSource, 388);
  assert.ok(r2d.A003454.daysCoverAfterAtSource >= 30);

  // Slow seller floored at 5 CTN.
  assert.equal(r2d.A007101.targetCoverQty, 5);
  assert.equal(r2d.A007101.suggestedQty, 4);
  assert.equal(r2d.A007101.usedDestinationMinimum, true);
  assert.equal(r2d.A007101.usedUnsoldMinimum, false);

  // Unsold partial stock topped up from 2 to 5.
  assert.equal(r2d.A007102.targetCoverQty, 5);
  assert.equal(r2d.A007102.suggestedQty, 3);
  assert.equal(r2d.A007102.usedUnsoldMinimum, true);

  // Below 15d cover with 10 CTN already on hand → send 20.
  assert.equal(r2d.A007103.targetCoverQty, 30);
  assert.equal(r2d.A007103.suggestedQty, 20);
  assert.equal(r2d.A007103.afterAtDestination, 30);
  assert.ok(r2d.A007103.daysCoverAfterAtSource >= 30);

  // Already covered → omitted.
  assert.equal(r2d.A007104, undefined);

  // Blocked by Riyadh 30d reserve → omitted.
  assert.equal(r2d.A007105, undefined);

  // Capped by Riyadh 30d reserve → sends 2, leaves 60 (30d cover).
  assert.equal(r2d.A007106.suggestedQty, 2);
  assert.equal(r2d.A007106.remainingAtSource, 60);
  assert.equal(r2d.A007106.cappedBySourceReserve, true);
  assert.ok(r2d.A007106.daysCoverAfterAtSource >= 30);

  // Both cities under 5 → neither sends.
  assert.equal(r2d.A007107, undefined);
  assert.equal(d2r.A007107, undefined);

  // Dammam tops up Riyadh from 1 to 5, keeping 6 (>= 5).
  assert.equal(d2r.A007108.suggestedQty, 4);
  assert.equal(d2r.A007108.afterAtDestination, 5);
  assert.equal(d2r.A007108.remainingAtSource, 6);

  // Never suggest contradictory two-way transfers for the same item.
  const r2dCodes = new Set(Object.keys(r2d));
  Object.keys(d2r).forEach((code) => {
    assert.equal(r2dCodes.has(code), false, `${code} must not appear in both directions`);
  });
});

test("Jeddah low-stock top-up splits Riyadh-first then Dammam remainder", () => {
  const report = buildInterCityStockTransferReport({
    stockDate: "2026-12-31",
    citiesPresent: ["riyadh", "dammam", "jeddah"],
    now: new Date("2026-12-31T12:00:00+03:00"),
    stockRows: [
      {
        itemCode: "A007120",
        itemName: "Jeddah low stock",
        unit: "CTN",
        unitIsMaster: true,
        cities: { riyadh: { qty: 100 }, dammam: { qty: 80 }, jeddah: { qty: 10 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      // Jeddah peak 14/wk → 30-day target 60; Jeddah has 10 → need 50.
      sale("A007120", "2026-12-19", 14, "JEDDAH"),
      // Riyadh peak 21/wk → 30d reserve 90; stock 100 → Riyadh can spare 10.
      sale("A007120", "2026-12-19", 21, "RIYADH"),
      // Dammam peak 14/wk → 30d reserve 60; stock 80 → Dammam can spare 20.
      sale("A007120", "2026-12-19", 14, "DAMMAM"),
    ],
    masterUnits: {},
  });

  const allocated = allocateJeddahInboundFromRiyadhFirst(report);
  const fromRiyadh = allocated.directions.riyadhToJeddah.rows.find((row) => row.itemCode === "A007120");
  const fromDammam = allocated.directions.dammamToJeddah.rows.find((row) => row.itemCode === "A007120");
  assert.equal(fromRiyadh.suggestedQty, 10);
  assert.equal(fromDammam.suggestedQty, 20);
  assert.equal(fromRiyadh.afterAtDestination, 40);
  assert.equal(fromDammam.afterAtDestination, 40);
  assert.ok(fromRiyadh.daysCoverAfterAtSource >= 30);
  assert.ok(fromDammam.daysCoverAfterAtSource >= 30);
});
