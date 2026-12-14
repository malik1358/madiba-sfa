import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateOutstandingBalances,
  buildOutstandingAnnualRebateRows,
  groupSalesRowsByCustomer,
} from "../app/lib/annualRebateReport.js";

test("aggregateOutstandingBalances sums positive balances by account code", () => {
  const byCode = aggregateOutstandingBalances({
    rows: [
      {
        customer_code: "1224",
        customer_name: "RAWAAT MAZAYA",
        salesman: "ALI",
        total_outstanding: 1000,
        buckets: { "0-30": 1000 },
      },
      {
        customer_code: "1224",
        customer_name: "RAWAAT MAZAYA",
        total_outstanding: 500,
        buckets: { "31-60": 500 },
      },
      {
        customer_code: "9999",
        customer_name: "ZERO",
        total_outstanding: 0,
        buckets: {},
      },
    ],
  });
  assert.equal(byCode.get("1224").outstanding, 1500);
  assert.equal(byCode.get("1224").salesman, "ALI");
  assert.equal(byCode.has("9999"), false);
});

test("buildOutstandingAnnualRebateRows joins OS with remapped category rebates", () => {
  const outstandingByCode = aggregateOutstandingBalances({
    rows: [{
      customer_code: "1224",
      customer_name: "RAWAAT",
      total_outstanding: 5000,
      buckets: { "0-30": 5000 },
      salesman: "BASHEER",
    }],
  });
  const salesByCode = groupSalesRowsByCustomer([
    {
      customer_code: "1224",
      customer_name: "RAWAAT",
      category: "Stationery",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/1",
      sales_amount: 150000,
    },
    {
      customer_code: "1224",
      category: "Sundry",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/2",
      sales_amount: 120000,
    },
  ]);

  const report = buildOutstandingAnnualRebateRows({
    outstandingByCode,
    salesByCode,
    year: 2026,
  });

  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].customerCode, "1224");
  assert.equal(report.rows[0].outstanding, 5000);
  assert.equal(report.rows[0].cosmeticSales, 150000);
  assert.equal(report.rows[0].cosmeticRebate, 1500);
  assert.equal(report.rows[0].glovesSales, 120000);
  assert.equal(report.rows[0].glovesRebate, 300);
  assert.equal(report.rows[0].rebateTotal, 1800);
  assert.equal(report.totals.rebateTotal, 1800);
  assert.equal(report.totals.customersWithRebate, 1);
});

test("onlyWithRebate drops zero-rebate outstanding customers", () => {
  const outstandingByCode = aggregateOutstandingBalances({
    rows: [{
      customer_code: "1001",
      customer_name: "SMALL",
      total_outstanding: 200,
      buckets: { "0-30": 200 },
    }],
  });
  const salesByCode = groupSalesRowsByCustomer([
    {
      customer_code: "1001",
      category: "Cosmetics",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/9",
      sales_amount: 5000,
    },
  ]);
  const report = buildOutstandingAnnualRebateRows({
    outstandingByCode,
    salesByCode,
    year: 2026,
    onlyWithRebate: true,
  });
  assert.equal(report.rows.length, 0);
});
