import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  activeSchemeLabels,
  formatLastOrderValue,
  formatSchemeValue,
  lastOrderFromTransactions,
  outstandingFromMyDayRow,
  overdueLabelFromMyDayRow,
} from "../app/lib/visitSnapshot.js";

test("My Day snapshot totals outstanding buckets and names the oldest aging band", () => {
  const row = {
    outstanding_0_30: 1000,
    outstanding_30_60: 200,
    outstanding_61_90: 0,
    outstanding_above_90: 450,
  };
  assert.equal(outstandingFromMyDayRow(row), 1650);
  assert.equal(overdueLabelFromMyDayRow(row, "en"), ">90 days");
  assert.equal(overdueLabelFromMyDayRow({}, "ar"), "لا يوجد");
});

test("last order uses the latest voucher date and sums that voucher", () => {
  const last = lastOrderFromTransactions([
    { transaction_date: "2026-12-01", voucher_number: "RN1", sales_amount: 100 },
    { transaction_date: "2026-12-14", voucher_number: "RN9", sales_amount: 2000 },
    { transaction_date: "2026-12-14", voucher_number: "RN9", sales_amount: 1180 },
    { transaction_date: "2026-12-14", voucher_number: "RN8", sales_amount: 50 },
  ]);
  assert.deepEqual(last, { date: "2026-12-14", amount: 3230, voucher: "RN9" });
  assert.equal(formatLastOrderValue({ ...last, language: "en" }), "3,230 · 2026-12-14");
});

test("active schemes list only live scheme names", () => {
  const schemes = [
    { id: "a", name: "Mix deal", active: true, rewardItemCode: "A005425", rewardEveryQty: 40, unitDiscountSar: 1 },
    { id: "b", name: "Old deal", active: false, rewardItemCode: "A001", rewardEveryQty: 1, unitDiscountSar: 1 },
  ];
  assert.deepEqual(activeSchemeLabels(schemes), ["Mix deal"]);
  assert.equal(formatSchemeValue(schemes, "en"), "Mix deal");
});

test("visit snapshot card is shown before My Day, Collections, and New Order forms", () => {
  const myDay = fs.readFileSync(new URL("../app/management/my-day/page.js", import.meta.url), "utf8");
  const collections = fs.readFileSync(new URL("../app/management/payment-collections/PaymentCollectionsView.jsx", import.meta.url), "utf8");
  const newOrder = fs.readFileSync(new URL("../app/management/new-order/page.js", import.meta.url), "utf8");
  assert.match(myDay, /VisitSnapshotCard/);
  assert.match(collections, /VisitSnapshotCard/);
  assert.match(newOrder, /VisitSnapshotCard/);
  assert.match(myDay, /visit-report-panel/);
});
