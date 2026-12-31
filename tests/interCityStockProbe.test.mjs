import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildInterCityItemProbe,
  parseInterCityProbeCodes,
} from "../app/lib/interCityStockProbe.js";
import { buildInterCityStockTransferReport } from "../app/lib/interCityStockTransfer.js";

test("parseInterCityProbeCodes normalizes and dedupes", () => {
  assert.deepEqual(
    parseInterCityProbeCodes("a004555, A004555; a000057 A006061"),
    ["A004555", "A000057", "A006061"],
  );
});

test("probe reports Omnia A4 suggested qty when Dammam is empty", () => {
  const stockRows = [
    {
      itemCode: "A004555",
      itemName: "OMNIA PAPER A4 80GSM",
      unit: "CTN",
      category: "Office supplies",
      cities: { riyadh: { qty: 2000 }, dammam: { qty: 0 }, store: { qty: 0 }, jeddah: { qty: 100 } },
    },
  ];
  const saleRows = [
    {
      item_code: "A004555",
      quantity: 700,
      sales_amount: 1000,
      transaction_date: "2026-12-01",
      voucher_type: "DAMMAM CASH SALES",
    },
    {
      item_code: "A004555",
      quantity: 100,
      sales_amount: 200,
      transaction_date: "2026-12-02",
      voucher_type: "RIYADH W/S CREDIT",
    },
  ];
  const report = buildInterCityStockTransferReport({
    stockRows,
    saleRows,
    now: new Date("2026-12-15T08:00:00+03:00"),
    stockDate: "2026-12-31",
  });
  const [item] = buildInterCityItemProbe({
    codes: ["A004555"],
    stockRows,
    saleRows,
    report,
  });

  assert.equal(item.itemCode, "A004555");
  assert.equal(item.stock.riyadhQty, 2000);
  assert.equal(item.stock.dammamQty, 0);
  assert.equal(item.riyadhToDammam.onEmailReport, true);
  assert.ok(item.riyadhToDammam.reportRow.suggestedQty > 0);
  assert.equal(item.riyadhToDammam.reason, "on_report");
  // 700 peak week / 7 * 15 ≈ 1500 cover target
  assert.equal(item.riyadhToDammam.suggestion.targetCoverQty, 1500);
  assert.equal(item.riyadhToDammam.suggestion.suggestedQty, 1500);
  assert.equal(item.stock.jeddahQty, 100);
  assert.equal(item.riyadhToJeddah.onEmailReport, false);
});

test("probe explains covered destination, low-stock top-up, and reserve block", () => {
  const stockRows = [
    {
      itemCode: "A004555",
      itemName: "OMNIA PAPER A4 80GSM",
      category: "Office supplies",
      cities: { riyadh: { qty: 100 }, dammam: { qty: 50 }, store: { qty: 0 } },
    },
    {
      itemCode: "A000057",
      itemName: "PAPERLINE A4 80 GSM",
      category: "Office supplies",
      cities: { riyadh: { qty: 40 }, dammam: { qty: 0 }, store: { qty: 0 } },
    },
    {
      itemCode: "A003454",
      itemName: "Madiba Pure Petrolium Jelly 100gm x 72 (Regular)",
      category: "Personal Care",
      cities: { riyadh: { qty: 392 }, dammam: { qty: 1 }, store: { qty: 0 } },
    },
  ];
  const saleRows = [
    {
      item_code: "A000057",
      quantity: 70,
      sales_amount: 500,
      transaction_date: "2026-12-01",
      voucher_type: "RIYADH W/S CREDIT",
    },
    {
      item_code: "A000057",
      quantity: 70,
      sales_amount: 500,
      transaction_date: "2026-12-03",
      voucher_type: "DAMMAM CASH SALES",
    },
    {
      item_code: "A003454",
      quantity: 2,
      sales_amount: 234,
      transaction_date: "2026-12-10",
      voucher_type: "DAMMAM W/S CREDIT",
    },
  ];
  const report = buildInterCityStockTransferReport({
    stockRows,
    saleRows,
    now: new Date("2026-12-15T08:00:00+03:00"),
  });
  const items = buildInterCityItemProbe({
    codes: ["A004555", "A000057", "A003454"],
    stockRows,
    saleRows,
    report,
  });
  assert.equal(items[0].riyadhToDammam.reason, "destination_already_covered");
  assert.equal(items[0].riyadhToDammam.onEmailReport, false);
  assert.equal(items[1].riyadhToDammam.reason, "blocked_by_source_30day_reserve");
  assert.equal(items[1].riyadhToDammam.onEmailReport, false);
  assert.equal(items[1].riyadhToDammam.suggestion.blockedBySourceReserve, true);
  assert.equal(items[2].riyadhToDammam.reason, "on_report");
  assert.equal(items[2].riyadhToDammam.onEmailReport, true);
  assert.equal(items[2].riyadhToDammam.reportRow.suggestedQty, 4);
});
