import test from "node:test";
import assert from "node:assert/strict";

import {
  detectProfitColumn,
  findImportValue,
  findProfitAmount,
  isImportableMappedSalesRow,
  isSalesImportNoiseText,
  parseImportNumber,
  salesUploadExtraData,
  summarizeProfitImport,
} from "../app/lib/salesImportHeaders.js";

test("findImportValue ignores extra spaces and punctuation", () => {
  const row = { " Party  Name ": "1224 SHOP" };
  assert.equal(findImportValue(row, ["Party Name"]), "1224 SHOP");
});

test("findProfitAmount reads common GP headers that are not an exact GP label", () => {
  assert.equal(findProfitAmount({ "GP Amt": 25 }), 25);
  assert.equal(findProfitAmount({ "G.P. Amount": 40 }), 40);
  assert.equal(findProfitAmount({ "Gross  Profit": 12 }), 12);
  assert.equal(findProfitAmount({ GrossProfit: 9 }), 9);
  assert.equal(findProfitAmount({ "Profit/Loss": 7 }), 7);
});

test("sales upload keeps godown, other reference, output, and margin percent", () => {
  const extra = salesUploadExtraData({
    Godown: "RIYADH W/H 1",
    "Other Reference": "Junaid",
    Output: 12.5,
    "Margin %": 0.065,
    Margin: 40,
    Cost: 90,
    "GP %": 12,
  });
  assert.deepEqual(extra, {
    godown: "RIYADH W/H 1",
    other_reference: "Junaid",
    output_amount: 12.5,
    margin_percent: 0.065,
  });
  assert.equal(salesUploadExtraData({ Cost: 10, "Profit %": 4 }), null);
});

test("findProfitAmount skips percent columns and can use Margin amount", () => {
  assert.equal(findProfitAmount({ "GP %": 35, "Sales Amount": 100 }), null);
  assert.equal(detectProfitColumn({ "Margin %": 20 }), null);
  assert.equal(findProfitAmount({ Margin: 18 }), 18);
});

test("parseImportNumber reads accounting and currency cells", () => {
  assert.equal(parseImportNumber("(1,250.50)"), -1250.5);
  assert.equal(parseImportNumber("SAR 2,000"), 2000);
  assert.equal(parseImportNumber(15.25), 15.25);
});

test("summarizeProfitImport reports the matched column", () => {
  const source = [{ "Sales Amount": 100, "GP Amt": 30 }];
  const mapped = [{ profit_amount: 30 }];
  const summary = summarizeProfitImport(source, mapped);
  assert.equal(summary.profitColumn, "GP Amt");
  assert.equal(summary.profitRows, 1);
  assert.equal(summary.profitSum, 30);
});

test("isSalesImportNoiseText catches Power BI Total and filter footers", () => {
  assert.equal(isSalesImportNoiseText("Total"), true);
  assert.equal(isSalesImportNoiseText("Grand Total"), true);
  assert.equal(isSalesImportNoiseText("Sub-Total"), true);
  assert.equal(isSalesImportNoiseText("Applied filters:\nDay is 23"), true);
  assert.equal(isSalesImportNoiseText("NFD/2273"), false);
  assert.equal(isSalesImportNoiseText("Cash Sales"), false);
});

test("isImportableMappedSalesRow requires date, customer, item and rejects Total", () => {
  assert.equal(
    isImportableMappedSalesRow({
      transaction_date: "2026-11-23",
      customer_code: "1591",
      item_code: "A005230",
      voucher_number: "NFD/2273",
      sales_amount: 100,
    }),
    true,
  );
  assert.equal(
    isImportableMappedSalesRow({
      transaction_date: null,
      customer_code: null,
      item_code: null,
      voucher_number: "Total",
      sales_amount: 93397,
    }),
    false,
  );
  assert.equal(
    isImportableMappedSalesRow({
      transaction_date: "2026-11-23",
      customer_code: "1591",
      item_code: null,
      sales_amount: 100,
    }),
    false,
  );
});
