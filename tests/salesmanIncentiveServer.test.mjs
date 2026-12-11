import test from "node:test";
import assert from "node:assert/strict";
import { buildSalesmanIncentiveReportFromDb } from "../app/lib/salesmanIncentiveServer.js";
import { listIncentiveSalesmen } from "../app/lib/salesmanIncentiveServer.js";
import { splitSalesActuals } from "../app/lib/performanceKpis.js";
import { clearSalesBiCubeMemory } from "../app/lib/salesBiCubeServer.js";
import { serializeSalesBiCube } from "../app/lib/salesBiCube.js";

function mockAdmin(salesRows, settingsRows = [], stats = { salesQueries: 0, countQueries: 0 }) {
  return {
    stats,
    from(table) {
      let rows = table === "active_sales" ? [...salesRows]
        : table === "system_settings" ? [...settingsRows]
          : [];
      const orders = [];
      let start = 0;
      let end = 999;
      let withCount = false;
      const query = {
        select(_columns, options) {
          withCount = options?.count === "exact";
          return query;
        },
        gte(key, value) { rows = rows.filter((row) => row[key] >= value); return query; },
        lte(key, value) { rows = rows.filter((row) => row[key] <= value); return query; },
        in(key, values) { rows = rows.filter((row) => values.includes(row[key])); return query; },
        eq(key, value) { rows = rows.filter((row) => row[key] === value); return query; },
        neq(key, value) { rows = rows.filter((row) => row[key] != null && row[key] !== value); return query; },
        limit(count) { end = Math.min(end, start + count - 1); return query; },
        order(key, { ascending = true } = {}) { orders.push({ key, ascending }); return query; },
        range(from, to) { start = from; end = to; return query; },
        delete() { return query; },
        insert() { return Promise.resolve({ error: null }); },
        upsert() { return Promise.resolve({ error: null }); },
        maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
        then(resolve, reject) {
          if (table === "active_sales") {
            stats.salesQueries += 1;
            if (withCount) stats.countQueries += 1;
            if (orders.some(({ key }) => key === "transaction_date")) {
              assert.ok(orders.some(({ key }) => key === "id"), "sales pagination needs a unique id tie-breaker");
            }
            rows.sort((left, right) => {
              for (const { key, ascending } of orders) {
                const comparison = String(left[key] ?? "").localeCompare(String(right[key] ?? ""), undefined, { numeric: true });
                if (comparison) return ascending ? comparison : -comparison;
              }
              return 0;
            });
          }
          return Promise.resolve({
            data: rows.slice(start, end + 1),
            count: withCount ? rows.length : null,
            error: null,
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

test("incentive sales retain every row across pages with the same transaction date", async () => {
  const salesRows = Array.from({ length: 1005 }, (_, index) => ({
    id: index + 1,
    transaction_date: "2026-09-10",
    customer_code: "C001",
    salesman_code: "SM001",
    salesman_name: "George",
    voucher_number: `S/${index + 1}`,
    voucher_type: "Sales",
    sales_amount: 100,
    category: "Other",
  }));
  const report = await buildSalesmanIncentiveReportFromDb(mockAdmin(salesRows), {
    month: "2026-09",
    salesmanCodes: ["SM001"],
  });

  const kpi = splitSalesActuals(salesRows);
  assert.equal(report.totals.current_month_sales, kpi.officeSupplies + kpi.otherSales);
  assert.equal(report.totals.current_month_sales, 100500);
});

test("incentive full-ledger load keeps every row when pages load in parallel", async () => {
  clearSalesBiCubeMemory();
  const salesRows = Array.from({ length: 7350 }, (_, index) => ({
    id: index + 1,
    transaction_date: `2026-09-${String((index % 28) + 1).padStart(2, "0")}`,
    customer_code: `C${String(index % 40).padStart(3, "0")}`,
    salesman_code: "SM001",
    salesman_name: "George",
    voucher_number: `S/${index + 1}`,
    voucher_type: "Sales",
    sales_amount: 10,
    category: "Other",
  }));
  const admin = mockAdmin(salesRows);

  try {
    const report = await buildSalesmanIncentiveReportFromDb(admin, { month: "2026-09" });
    assert.equal(report.totals.current_month_sales, 73500);
    assert.equal(report.customerCount, 40);
    assert.ok(admin.stats.countQueries >= 1, "first page of the ledger load asks for the row count");
  } finally {
    clearSalesBiCubeMemory();
  }
});

test("incentive current-month sales refresh a stale cube from active sales", async () => {
  clearSalesBiCubeMemory();
  const salesRows = [
    {
      id: 1,
      transaction_date: "2026-08-10",
      customer_code: "C001",
      salesman_code: "GEORGE",
      salesman_name: "George",
      voucher_number: "S/0",
      voucher_type: "Sales",
      sales_amount: 90000,
    },
    {
      id: 2,
      transaction_date: "2026-09-10",
      customer_code: "C001",
      salesman_code: "GEORGE",
      salesman_name: "George",
      voucher_number: "S/1",
      voucher_type: "Sales",
      sales_amount: 80000,
    },
    {
      id: 3,
      transaction_date: "2026-09-11",
      customer_code: "C001",
      salesman_code: "GEORGE",
      salesman_name: "George",
      voucher_number: "CN/1",
      voucher_type: "Credit Note",
      sales_amount: 3860.14,
    },
  ];
  // Stale cube with different history: must be ignored for the best-month benchmark.
  const staleCube = serializeSalesBiCube({
    batchId: "active-batch",
    builtAt: new Date().toISOString(),
    facts: [
      { month: "2026-07", salesman_code: "GEORGE", sales_amount: 137519.3 },
      { month: "2026-09", salesman_code: "GEORGE", sales_amount: 72039.86 },
    ],
  });
  const admin = mockAdmin(salesRows, [
    { setting_key: "active_sales_batch_id", setting_value: "active-batch" },
    { setting_key: "sales_bi_cube_v1", setting_value: JSON.stringify(staleCube) },
  ]);

  try {
    const report = await buildSalesmanIncentiveReportFromDb(admin, {
      month: "2026-09",
      salesmanCodes: ["GEORGE"],
    });
    const george = report.salesmen.find((row) => row.salesman_code === "GEORGE");

    assert.equal(george.current_month_sales, 76139.86);
    assert.equal(george.peak_month_sales, 90000);
    assert.equal(george.peak_month, "2026-08");
    const septemberRows = salesRows.filter((row) => row.transaction_date.startsWith("2026-09"));
    assert.equal(george.current_month_sales, splitSalesActuals(septemberRows).officeSupplies
      + splitSalesActuals(septemberRows).otherSales);
  } finally {
    clearSalesBiCubeMemory();
  }
});

test("incentive best month uses each invoice's own salesman, not the customer's new owner", async () => {
  clearSalesBiCubeMemory();
  const salesRows = [
    {
      id: 1,
      transaction_date: "2026-03-11",
      customer_code: "1732",
      salesman_code: "AHMED HADIA",
      salesman_name: "AHMED HADIA",
      voucher_number: "S/3",
      voucher_type: "Sales",
      sales_amount: 46233,
    },
    {
      id: 2,
      transaction_date: "2026-09-22",
      customer_code: "1732",
      salesman_code: "BASHEER KARUVAL",
      salesman_name: "BASHEER KARUVAL",
      voucher_number: "S/9",
      voucher_type: "Sales",
      sales_amount: 1000,
    },
  ];
  // The cube had re-stamped the March invoice onto Basheer (customer's new owner).
  const cube = serializeSalesBiCube({
    batchId: "active-batch",
    builtAt: new Date().toISOString(),
    facts: [
      { month: "2026-03", salesman_code: "BASHEER KARUVAL", sales_amount: 46233 },
      { month: "2026-09", salesman_code: "BASHEER KARUVAL", sales_amount: 1000 },
    ],
  });
  const admin = mockAdmin(salesRows, [
    { setting_key: "active_sales_batch_id", setting_value: "active-batch" },
    { setting_key: "sales_bi_cube_v1", setting_value: JSON.stringify(cube) },
  ]);

  try {
    const report = await buildSalesmanIncentiveReportFromDb(admin, {
      month: "2026-09",
      salesmanCodes: ["BASHEER KARUVAL"],
    });
    const basheer = report.salesmen.find((row) => row.salesman_code === "BASHEER KARUVAL");

    assert.equal(basheer.current_month_sales, 1000);
    assert.equal(basheer.has_sales_history, false);
    assert.equal(basheer.peak_month_sales, 0);
    assert.equal(basheer.growth_incentive, 0);
  } finally {
    clearSalesBiCubeMemory();
  }
});

function salesAdmin(rows) {
  return {
    from: () => ({
      select: () => {
        const filters = [];
        const query = {
          gte: (column, value) => { filters.push((row) => row[column] >= value); return query; },
          lte: (column, value) => { filters.push((row) => row[column] <= value); return query; },
          order: () => query,
          range: () => query,
          then: (resolve) => resolve({ data: rows.filter((row) => filters.every((filter) => filter(row))), error: null }),
        };
        return query;
      },
    }),
  };
}

test("incentive salesman list merges Thamer's imported code variants", async () => {
  const salesmen = await listIncentiveSalesmen(salesAdmin([
    { transaction_date: "2026-03-02", salesman_code: "SM002", salesman_name: "Thamer" },
    { transaction_date: "2026-03-03", salesman_code: "THAMER", salesman_name: "THAMER" },
    { transaction_date: "2026-04-03", salesman_code: "THAMER MOHAMMAD AHMED QASEM", salesman_name: "THAMER MOHAMMAD AHMED QASEM" },
  ]), { month: "2026-04" });

  assert.deepEqual(salesmen, [{ salesman_code: "SM002", salesman_name: "Thamer" }]);
});