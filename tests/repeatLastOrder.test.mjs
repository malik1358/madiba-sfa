import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRepeatLastOrderQuantities,
  lastSalesOrderLines,
} from "../app/lib/repeatLastOrder.js";

const history = [
  { transaction_date: "2026-12-01", voucher_number: "RN1", item_code: "A001", quantity: 2, sales_amount: 100, rate: 50 },
  { transaction_date: "2026-12-14", voucher_number: "RN9", item_code: "a001", quantity: 3, sales_amount: 150, rate: 50 },
  { transaction_date: "2026-12-14", voucher_number: "RN9", item_code: "A002", quantity: 1, sales_amount: 80, rate: 80 },
  { transaction_date: "2026-12-14", voucher_number: "RN8", item_code: "A009", quantity: 9, sales_amount: 40, rate: 4 },
  { transaction_date: "2026-12-14", voucher_number: "CN1", item_code: "A001", quantity: -1, sales_amount: -50, rate: 50 },
];

test("last sales order uses the latest positive voucher and skips returns", () => {
  const last = lastSalesOrderLines(history);
  assert.equal(last.date, "2026-12-14");
  assert.equal(last.voucher, "RN9");
  assert.deepEqual(last.lines.map((row) => row.item_code), ["a001", "A002"]);
});

test("repeat last order copies master quantities and drops unpriced or capped items", () => {
  const repeated = buildRepeatLastOrderQuantities(history, {
    allowedCodes: ["A001", "A002"],
    priceList: { A001: 50, A002: 0 },
    maxQtyFor: (code) => (code === "A001" ? 2 : null),
  });
  assert.equal(repeated.voucher, "RN9");
  assert.deepEqual(repeated.quantities, { A001: 2 });
  assert.equal(repeated.itemCount, 1);
});
