import test from "node:test";
import assert from "node:assert/strict";
import {
  PREPARED_MANAGEMENT_REPORT_VERSION,
  deserializePreparedManagementReport,
  filterAnnualRebatePreparedReport,
  filterItemsSoldAtLossPreparedReport,
  filterLocalRepeatPreparedReport,
  isDateSensitivePreparedReport,
  preparedPayloadMatchesRequest,
  preparedReportNeedsRebuild,
  preparedReportSettingKey,
  reportsForPreparedTrigger,
  serializePreparedManagementReport,
} from "../app/lib/preparedManagementReports.js";

test("upload triggers rebuild only the reports that depend on that upload", () => {
  assert.deepEqual(reportsForPreparedTrigger("receipts"), ["expectedCollection"]);
  assert.ok(reportsForPreparedTrigger("sales").includes("expectedStockedSales"));
  assert.ok(reportsForPreparedTrigger("sales").includes("expectedCollection"));
  assert.deepEqual(reportsForPreparedTrigger("eod"), ["interCityStockTransfer", "localRepeatOrder"]);
  assert.equal(reportsForPreparedTrigger("cron").length, 9);
});

test("prepared report snapshot round-trips and rejects an old version", () => {
  const stored = serializePreparedManagementReport({
    reportId: "expectedCollection",
    payload: { total: 12, monthEnd: "2027-01-31" },
    asOfDate: "2027-01-01",
    preparedAt: "2027-01-01T04:00:00.000Z",
    trigger: "sales",
  });
  assert.equal(stored.version, PREPARED_MANAGEMENT_REPORT_VERSION);
  assert.equal(preparedReportSettingKey("expectedCollection"), "prepared_report_v1:expectedCollection");
  const parsed = deserializePreparedManagementReport(stored);
  assert.equal(parsed.payload.total, 12);
  assert.equal(deserializePreparedManagementReport({ ...stored, version: 99 }), null);
});

test("date-sensitive snapshots rebuild when the KSA day changes", () => {
  assert.equal(isDateSensitivePreparedReport("expectedCollection"), true);
  assert.equal(isDateSensitivePreparedReport("returnsAboveSales"), false);
  const stored = serializePreparedManagementReport({
    reportId: "expectedStockedSales",
    payload: { rows: [] },
    asOfDate: "2026-12-31",
  });
  assert.equal(preparedReportNeedsRebuild(stored, {
    reportId: "expectedStockedSales",
    today: "2027-01-01",
  }), true);
  assert.equal(preparedReportNeedsRebuild(stored, {
    reportId: "returnsAboveSales",
    today: "2027-01-01",
  }), false);
  assert.equal(preparedReportNeedsRebuild(null, { reportId: "activeCustomers", today: "2027-01-01" }), true);
});

test("default open requests match the stored slice", () => {
  assert.equal(preparedPayloadMatchesRequest("expectedCollection", { monthEnd: "2027-01-31" }, {}), true);
  assert.equal(preparedPayloadMatchesRequest("annualRebate", { simulationYear: 2026 }, { year: 2026 }), true);
  assert.equal(preparedPayloadMatchesRequest("annualRebate", { simulationYear: 2026 }, { year: 2025 }), false);
  assert.equal(preparedPayloadMatchesRequest("annualRebate", { simulationYear: 2026 }, { customerCode: "1001" }), false);
  assert.equal(preparedPayloadMatchesRequest("ledgerInvoices", { from: "2027-01-01", to: "2027-01-31" }, {
    from: "2027-01-01",
    to: "2027-01-31",
    todayIso: "2027-01-15",
  }), true);
});

test("prepared filters keep the stored full report and narrow the open view", () => {
  const rebate = filterAnnualRebatePreparedReport({
    rows: [
      { customerCode: "1", outstanding: 100, creditSalesTotal: 50, rebateTotal: 10 },
      { customerCode: "2", outstanding: 80, creditSalesTotal: 20, rebateTotal: 0 },
    ],
    totals: { customers: 2 },
  }, { onlyWithRebate: true });
  assert.equal(rebate.rows.length, 1);
  assert.equal(rebate.totals.rebateTotal, 10);

  const repeat = filterLocalRepeatPreparedReport({
    cities: ["riyadh"],
    byCity: { riyadh: { city: "riyadh", rows: [] } },
    rows: [
      { city: "riyadh", needsReorder: true, suggestedQty: 4 },
      { city: "riyadh", needsReorder: false, suggestedQty: 0 },
    ],
  }, { includeOk: false });
  assert.equal(repeat.rows.length, 1);
  assert.equal(repeat.summary.reorderCount, 1);

  const loss = filterItemsSoldAtLossPreparedReport({
    rows: [
      { transactionDate: "2026-12-02", quantity: 1, salesAmount: 10, profitAmount: -2 },
      { transactionDate: "2027-01-04", quantity: 2, salesAmount: 20, profitAmount: -3 },
    ],
  }, { dateFrom: "2027-01-01", dateTo: "2027-01-31" });
  assert.equal(loss.rows.length, 1);
  assert.equal(loss.totals.lineCount, 1);
});
