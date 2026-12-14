import test from "node:test";
import assert from "node:assert/strict";
import {
  ANNUAL_REBATE_SCHEME_2027,
  classifyAnnualRebateBucket,
  isAnnualRebateEligibleSale,
  resolveAnnualRebateRate,
  simulateAnnualRebateScheme,
} from "../app/lib/annualRebateScheme.js";

test("2027 cosmetic rates climb 1% → 4% by tier", () => {
  assert.equal(resolveAnnualRebateRate("cosmetic", 99999), 0);
  assert.equal(resolveAnnualRebateRate("cosmetic", 100000), 0.01);
  assert.equal(resolveAnnualRebateRate("cosmetic", 200000), 0.02);
  assert.equal(resolveAnnualRebateRate("cosmetic", 300000), 0.03);
  assert.equal(resolveAnnualRebateRate("cosmetic", 400000), 0.04);
  assert.equal(resolveAnnualRebateRate("cosmetic", 999999), 0.04);
});

test("2027 paper / gloves / local rates climb 0.25% → 1%", () => {
  for (const key of ["paper", "glovesAndLighter", "localItems"]) {
    assert.equal(resolveAnnualRebateRate(key, 100000), 0.0025);
    assert.equal(resolveAnnualRebateRate(key, 200000), 0.005);
    assert.equal(resolveAnnualRebateRate(key, 300000), 0.0075);
    assert.equal(resolveAnnualRebateRate(key, 400000), 0.01);
  }
});

test("classify maps Cosmetics / Paper / Gloves / Local separately", () => {
  assert.equal(classifyAnnualRebateBucket({ category: "Cosmetics" }), "cosmetic");
  assert.equal(classifyAnnualRebateBucket({ category: "Personal Care" }), "cosmetic");
  assert.equal(classifyAnnualRebateBucket({ category: "Stationery" }), "cosmetic");
  assert.equal(classifyAnnualRebateBucket({ category: "Fragrance" }), "cosmetic");
  assert.equal(classifyAnnualRebateBucket({ category: "Paper" }), "paper");
  assert.equal(classifyAnnualRebateBucket({ category: "Office Supplies" }), "paper");
  assert.equal(classifyAnnualRebateBucket({ category: "POS Supplies" }), "paper");
  assert.equal(classifyAnnualRebateBucket({ category: "Gloves" }), "glovesAndLighter");
  assert.equal(classifyAnnualRebateBucket({ category: "Lighter" }), "glovesAndLighter");
  assert.equal(classifyAnnualRebateBucket({ category: "Sundry" }), "glovesAndLighter");
  assert.equal(
    classifyAnnualRebateBucket({ category: "Electronics", local_import: "Local" }),
    "localItems",
  );
  assert.equal(
    classifyAnnualRebateBucket({ category: "Electronics", local_import: "Import" }),
    null,
  );
});

test("Local Cosmetics stay in Cosmetic (higher scheme), not Local items", () => {
  assert.equal(
    classifyAnnualRebateBucket({ category: "Cosmetics", local_import: "Local" }),
    "cosmetic",
  );
});

test("cash voucher types and RC/DC/JC are not eligible", () => {
  assert.equal(isAnnualRebateEligibleSale({
    voucher_type: "RIYADH CASH SALES",
    voucher_number: "RS/1",
  }), false);
  assert.equal(isAnnualRebateEligibleSale({
    voucher_type: "RIYADH W/S CREDIT",
    voucher_number: "RC/100",
  }), false);
  assert.equal(isAnnualRebateEligibleSale({
    voucher_type: "RIYADH W/S CREDIT",
    voucher_number: "RNFD/900",
  }), true);
});

test("simulate applies per-category targets on credit sales only", () => {
  const rows = [
    {
      category: "Cosmetics",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/1",
      sales_amount: 250000,
    },
    {
      category: "Cosmetics",
      voucher_type: "RIYADH CASH SALES",
      voucher_number: "RS/9",
      sales_amount: 500000,
    },
    {
      category: "Paper",
      voucher_type: "DAMMAM W/S CREDIT",
      voucher_number: "DNFD/2",
      sales_amount: 150000,
    },
    {
      category: "Gloves",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/3",
      sales_amount: 90000,
    },
    {
      category: "Sundry",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/4",
      sales_amount: 400000,
    },
    {
      category: "Stationery",
      voucher_type: "RIYADH W/S CREDIT",
      voucher_number: "RNFD/5",
      sales_amount: 50000,
    },
    {
      category: "Cosmetics",
      voucher_type: "CREDIT NOTE",
      voucher_number: "CN/1",
      sales_amount: 10000,
    },
  ];

  const result = simulateAnnualRebateScheme({
    rows,
    scheme: ANNUAL_REBATE_SCHEME_2027,
    customerCode: "1224",
    year: 2026,
  });

  const byKey = Object.fromEntries(result.buckets.map((row) => [row.key, row]));
  // Cosmetics 250k − CN 10k + Stationery 50k = 290k → 2%
  assert.equal(byKey.cosmetic.creditSales, 290000);
  assert.equal(byKey.cosmetic.rate, 0.02);
  assert.equal(byKey.cosmetic.rebate, 5800);
  assert.equal(byKey.paper.creditSales, 150000);
  assert.equal(byKey.paper.rate, 0.0025);
  assert.equal(byKey.paper.rebate, 375);
  // Gloves 90k + Sundry 400k = 490k → 1%
  assert.equal(byKey.glovesAndLighter.creditSales, 490000);
  assert.equal(byKey.glovesAndLighter.rate, 0.01);
  assert.equal(byKey.glovesAndLighter.rebate, 4900);
  assert.equal(byKey.localItems.creditSales, 0);
  assert.equal(result.rebateTotal, 11075);
  assert.ok(result.cashSalesExcluded >= 500000);
});
