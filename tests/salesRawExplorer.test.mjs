import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSalesRawExplorer,
  normalizeSalesRawQuery,
  salesRawAvgRate,
  salesRawMarginPercent,
  salesRawMonth,
  salesRawYear,
} from "../app/lib/salesRawExplorer.js";

const ROWS = [
  {
    id: 1,
    transaction_date: "2026-01-15",
    voucher_type: "Sales",
    voucher_number: "NFD/1",
    reference: "",
    customer_code: "1001",
    customer_name: "Skyfront Trading",
    salesman_code: "SM001",
    salesman_name: "Thamer",
    item_code: "A001",
    item_name: "Paper",
    category: "Office",
    local_import: "Import",
    abc_class: "A",
    quantity: 2,
    rate: 10,
    sales_amount: 20,
    profit_amount: 4,
    first_purchase_date: "2025-06-01",
    source_row_number: 8,
    import_batch_id: 10,
    created_at: "2026-02-01T08:00:00Z",
  },
  {
    id: 2,
    transaction_date: "2026-03-02",
    voucher_type: "Credit Note",
    voucher_number: "44",
    reference: "NFD/1",
    customer_code: "1001",
    customer_name: "skyfront trading",
    salesman_code: "SM001",
    salesman_name: "Thamer",
    item_code: "A001",
    item_name: "Paper",
    category: "Office",
    local_import: "Import",
    abc_class: "A",
    quantity: -1,
    rate: 10,
    sales_amount: -10,
    profit_amount: -2,
    first_purchase_date: "2025-06-01",
    source_row_number: 9,
    import_batch_id: 10,
    created_at: "2026-03-03T08:00:00Z",
  },
  {
    id: 3,
    transaction_date: "2026-03-20",
    voucher_type: "Sales",
    voucher_number: "NFD/9",
    reference: "",
    customer_code: "2002",
    customer_name: "Jeddah Store",
    salesman_code: "SM002",
    salesman_name: "Basheer",
    item_code: "B010",
    item_name: "Timber",
    category: "Building",
    local_import: "Local",
    abc_class: "",
    quantity: 5,
    rate: 12.5,
    sales_amount: 62.5,
    profit_amount: 0,
    first_purchase_date: "",
    source_row_number: "",
    import_batch_id: 10,
    created_at: "2026-03-21T08:00:00Z",
  },
];

test("sales raw month and average rate", () => {
  assert.equal(salesRawMonth("2026-03-20"), "2026-03");
  assert.equal(salesRawMonth(""), "");
  assert.equal(salesRawYear("2026-03-20"), "2026");
  assert.equal(salesRawYear(""), "");
  assert.equal(salesRawMarginPercent(0.065), "6.50%");
  assert.equal(salesRawMarginPercent(null), "");
  assert.equal(salesRawAvgRate(20, 2), 10);
  assert.equal(salesRawAvgRate(20, 0), null);
});

test("uploaded godown, margin percent, and output come from source_data", () => {
  const report = buildSalesRawExplorer([
    {
      ...ROWS[2],
      source_data: {
        godown: "DAMMAM W/H 1",
        other_reference: "Zia",
        margin_percent: 0.1852,
        output_amount: 6.62,
        cost: 99,
      },
    },
  ], { groupBy: ["godown"] }, { hasProfit: true });
  assert.equal(report.lines[0].godown, "DAMMAM W/H 1");
  assert.equal(report.lines[0].other_reference, "Zia");
  assert.equal(report.lines[0].margin_percent, "18.52%");
  assert.equal(report.lines[0].output_amount, 6.62);
  assert.equal(report.lines[0].transaction_year, "2026");
  assert.equal(report.groups[0].godown, "DAMMAM W/H 1");
  assert.equal(report.totals.output_amount, 6.62);
  assert.equal(Object.hasOwn(report.lines[0], "source_data"), false);
  assert.deepEqual(report.options.godown, ["DAMMAM W/H 1"]);
});

test("sales raw query keeps known columns and swaps a reversed date range", () => {
  const query = normalizeSalesRawQuery({
    from: "2026-12-01",
    to: "2026-01-01",
    groupBy: ["category", "nope", "category"],
    selected: {
      customer_name: ["  Skyfront Trading  ", ""],
      secret: ["drop"],
      salesman_name: "Thamer",
    },
  });
  assert.equal(query.from, "2026-01-01");
  assert.equal(query.to, "2026-12-01");
  assert.deepEqual(query.groupBy, ["category"]);
  assert.deepEqual(query.selected, {
    customer_name: ["Skyfront Trading"],
    salesman_name: ["Thamer"],
  });
});

test("empty group-by is one company total; a missing group-by uses the default", () => {
  assert.deepEqual(normalizeSalesRawQuery({ groupBy: [] }).groupBy, []);
  assert.deepEqual(normalizeSalesRawQuery({}).groupBy, ["transaction_month", "category", "salesman_name"]);
  const report = buildSalesRawExplorer(ROWS, { groupBy: [] }, { hasProfit: true, batchId: "10" });
  assert.equal(report.groups.length, 1);
  assert.equal(report.groups[0].line_count, 3);
  assert.equal(report.groups[0].sales_amount, 72.5);
  assert.equal(report.batchId, "10");
});

test("dropdown picks match any selected value and totals follow the match", () => {
  const report = buildSalesRawExplorer(ROWS, {
    from: "2026-03-01",
    to: "2026-03-31",
    selected: { customer_name: ["skyfront trading"] },
    groupBy: ["category", "salesman_name"],
  }, { hasProfit: true });
  assert.equal(report.matchedLines, 1);
  assert.equal(report.totals.sales_amount, -10);
  assert.equal(report.totals.quantity, -1);
  assert.equal(report.totals.profit_amount, -2);
  assert.equal(report.groups.length, 1);
  assert.equal(report.groups[0].category, "Office");
  assert.equal(report.groups[0].salesman_name, "Thamer");
  assert.equal(report.lines[0].transaction_month, "2026-03");
  assert.equal(report.lines[0].voucher_number, "44");
  assert.deepEqual(report.options.salesman_name, ["Basheer", "Thamer"]);
  assert.equal(report.options.customer_name.includes("Skyfront Trading"), false);
});

test("several ticked values match any of them, and the rate option is the stored number", () => {
  const either = buildSalesRawExplorer(ROWS, {
    selected: { salesman_name: ["Thamer", "Basheer"] },
    groupBy: ["salesman_name"],
  }, { hasProfit: true });
  assert.equal(either.matchedLines, 3);
  const rate = buildSalesRawExplorer(ROWS, {
    selected: { rate: ["12.5"] },
    groupBy: ["item_code"],
  }, { hasProfit: true });
  assert.equal(rate.matchedLines, 1);
  assert.equal(rate.groups[0].item_code, "B010");
  assert.equal(rate.groups[0].sales_amount, 62.5);
  assert.deepEqual(rate.options.rate, ["10", "12.5"]);
});

test("blank dimensions stay blank and profit is omitted when the column is absent", () => {
  const report = buildSalesRawExplorer(ROWS, {
    selected: { item_code: ["B010"] },
    groupBy: ["abc_class", "first_purchase_date"],
  }, { hasProfit: false });
  assert.equal(report.hasProfit, false);
  assert.equal(report.groups[0].abc_class, "");
  assert.equal(report.groups[0].first_purchase_date, "");
  assert.equal(Object.hasOwn(report.totals, "profit_amount"), false);
  assert.equal(Object.hasOwn(report.lines[0], "profit_amount"), false);
  assert.equal(report.matchedLines, 1);
});

test("a blank dropdown value matches empty cells, and profit ticks are ignored when profit is absent", () => {
  const blanks = buildSalesRawExplorer(ROWS, {
    selected: { abc_class: ["-"] },
    groupBy: ["item_code"],
  }, { hasProfit: true });
  assert.equal(blanks.matchedLines, 1);
  assert.equal(blanks.groups[0].item_code, "B010");
  const report = buildSalesRawExplorer(ROWS, {
    selected: { profit_amount: ["999"] },
    groupBy: ["category"],
  }, { hasProfit: false });
  assert.equal(report.matchedLines, 3);
  assert.equal(report.options.profit_amount, undefined);
});

test("line and group caps keep the newest lines and the largest amounts", () => {
  const report = buildSalesRawExplorer(ROWS, { groupBy: ["voucher_number"] }, {
    hasProfit: true,
    lineLimit: 2,
    groupLimit: 1,
  });
  assert.equal(report.linesTruncated, true);
  assert.equal(report.lines.length, 2);
  assert.deepEqual(report.lines.map((line) => line.id), ["3", "2"]);
  assert.equal(report.groupsTruncated, true);
  assert.equal(report.groupCount, 3);
  assert.equal(report.groups[0].voucher_number, "NFD/9");
  assert.equal(report.totals.line_count, 3);
});
