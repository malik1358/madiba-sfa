import test from "node:test";
import assert from "node:assert/strict";
import {
  SALES_ORDER_ITEMS_PUNCH_ORDER,
  sortSalesOrderItemsByItemCode,
  sortSalesOrderItemsByPunchOrder,
} from "../app/lib/salesOrderItems.js";
import { buildTallyOrderExportRows } from "../app/lib/tallyItemUnits.js";

test("punch-order column is identity id", () => {
  assert.equal(SALES_ORDER_ITEMS_PUNCH_ORDER, "id");
});

test("sortSalesOrderItemsByPunchOrder keeps punched sequence by id", () => {
  const punched = [
    { id: 40, item_code: "A4", item_name: "Zebra" },
    { id: 41, item_code: "A6", item_name: "Apple" },
    { id: 42, item_code: "A0", item_name: "Mango" },
    { id: 43, item_code: "A8", item_name: "Banana" },
  ];
  const shuffled = [punched[2], punched[0], punched[3], punched[1]];
  assert.deepEqual(
    sortSalesOrderItemsByPunchOrder(shuffled).map((line) => line.item_code),
    ["A4", "A6", "A0", "A8"],
  );
});

test("sortSalesOrderItemsByPunchOrder keeps input order when ids are missing", () => {
  const lines = [
    { item_code: "B", item_name: "B" },
    { item_code: "A", item_name: "A" },
  ];
  assert.deepEqual(
    sortSalesOrderItemsByPunchOrder(lines).map((line) => line.item_code),
    ["B", "A"],
  );
});

test("sortSalesOrderItemsByItemCode sorts by item serial / item_code", () => {
  const punched = [
    { id: 10, item_code: "C", item_name: "Zebra" },
    { id: 11, item_code: "A", item_name: "Apple" },
    { id: 12, item_code: "B", item_name: "Mango" },
  ];
  assert.deepEqual(
    sortSalesOrderItemsByItemCode(punched).map((line) => line.item_code),
    ["A", "B", "C"],
  );
});

test("sortSalesOrderItemsByItemCode uses numeric-aware code order", () => {
  const lines = [
    { id: 1, item_code: "A10" },
    { id: 2, item_code: "A2" },
    { id: 3, item_code: "A005215/1" },
  ];
  assert.deepEqual(
    sortSalesOrderItemsByItemCode(lines).map((line) => line.item_code),
    ["A2", "A10", "A005215/1"],
  );
});

test("Tally Excel export sorts by item code, not punch order", () => {
  const rows = buildTallyOrderExportRows({
    order: { customer_name: "CUST", salesman_name: "ALI" },
    lines: [
      { id: 10, item_code: "C", item_name: "Zebra", quantity: 1, rate: 10, category: "PAPER" },
      { id: 11, item_code: "A", item_name: "Apple", quantity: 1, rate: 10, category: "PAPER" },
      { id: 12, item_code: "B", item_name: "Mango", quantity: 1, rate: 10, category: "PAPER" },
    ],
    orderNumber: "SO-ORDER",
    pricingRegion: "riyadh",
    paymentType: "credit",
  });
  const itemRows = rows.filter((row) => row["Item Name"]);
  assert.deepEqual(
    itemRows.map((row) => row["Item Name"]),
    ["A_Apple", "B_Mango", "C_Zebra"],
  );
});
