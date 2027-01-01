import test from "node:test";
import assert from "node:assert/strict";

import {
  buildMisKsaSalesReport,
  divisionForSalesLine,
  lineAmountInclVat,
  resolveKsaSalesPeriod,
} from "../app/lib/misKsaSales.js";

test("last 7 days compares with the 7 days before", () => {
  const window = resolveKsaSalesPeriod({ period: "last-7", today: "2027-01-01" });
  assert.equal(window.dateFrom, "2026-12-26");
  assert.equal(window.dateTo, "2027-01-01");
  assert.equal(window.priorFrom, "2026-12-19");
  assert.equal(window.priorTo, "2026-12-25");
});

test("sales lines add 15% VAT and credit notes stay negative", () => {
  assert.equal(lineAmountInclVat({ sales_amount: 100, category: "Stationery", quantity: 1 }), 115);
  assert.equal(lineAmountInclVat({
    sales_amount: 100,
    voucher_type: "Credit Note",
    quantity: -1,
    category: "Stationery",
  }), -115);
});

test("cash and store parties stay in Cash, online and store", () => {
  assert.equal(divisionForSalesLine({ customer_name: "Wallet Noon Cash", category: "Sundry" }), "Cash, online and store");
  assert.equal(divisionForSalesLine({ category: "Building Material" }), "Building Material");
  assert.equal(divisionForSalesLine({ category: "Office Supplies" }), "Stationery");
  assert.equal(divisionForSalesLine({ category: "" }), "No division set");
});

test("KSA sales pack totals customers, lapsed buyers, returns, and pending orders", () => {
  const report = buildMisKsaSalesReport({
    today: "2027-01-01",
    period: "last-7",
    salesRows: [
      {
        transaction_date: "2026-12-31",
        customer_code: "1211",
        customer_name: "OFFICE CARE",
        category: "Stationery",
        voucher_type: "Riyadh credit",
        voucher_number: "RNFD/1",
        sales_amount: 100,
        quantity: 1,
        salesman_name: "Soyeb",
      },
      {
        transaction_date: "2026-12-31",
        customer_code: "1211",
        customer_name: "OFFICE CARE",
        category: "Stationery",
        voucher_type: "Credit Note",
        voucher_number: "CN/1",
        sales_amount: 20,
        quantity: -1,
        salesman_name: "Soyeb",
      },
      {
        transaction_date: "2026-12-22",
        customer_code: "1575",
        customer_name: "White Crystal",
        category: "Stationery",
        voucher_type: "Riyadh credit",
        voucher_number: "RNFD/9",
        sales_amount: 50,
        quantity: 1,
      },
    ],
    receiptRows: [
      { receipt_date: "2026-12-30", customer_code: "1211", vch_type: "Receipt", amount: 40 },
      { receipt_date: "2026-12-20", customer_code: "1211", vch_type: "Receipt", amount: 10 },
    ],
    orders: [
      {
        id: "o1",
        order_number: "J106",
        customer_code: "1575",
        customer_name: "White Crystal",
        salesman_name: "Junaid",
        created_at: "2026-12-17T08:00:00Z",
        status: "SUBMITTED",
        total_value: 20476,
      },
      {
        id: "o2",
        order_number: "SOY1",
        customer_code: "1211",
        customer_name: "OFFICE CARE",
        salesman_name: "Soyeb",
        created_at: "2026-12-28T08:00:00Z",
        status: "SUBMITTED",
        total_value: 35650,
      },
    ],
    invoiceMetaByOrderId: {
      o1: { status: "Pending for approval" },
      o2: { status: "Invoice made", invoiceUploadedAt: "2026-12-28T10:00:00Z", invoiceFilePath: "inv.pdf" },
    },
  });

  assert.equal(report.headline.grossSales, 115);
  assert.equal(report.headline.returnsTotal, 23);
  assert.equal(report.headline.netSales, 92);
  assert.equal(report.headline.invoices, 1);
  assert.equal(report.headline.customersWhoBought, 1);
  assert.equal(report.headline.collected, 40);
  assert.equal(report.customers[0].division, "Stationery");
  assert.equal(report.lapsedCount, 1);
  assert.equal(report.lapsed[0].customerCode, "1575");
  assert.equal(report.returns[0].returned, 23);
  assert.equal(report.pendingOrders.length, 1);
  assert.equal(report.pendingOrders[0].orderNumber, "J106");
  assert.equal(report.pendingOrders[0].bucket, "Credit approval");
  const soyeb = report.salesmen.find((row) => row.salesman === "Soyeb");
  assert.equal(soyeb.invoiced, 1);
  assert.equal(soyeb.ordersPlaced, 1);
});

test("division filter keeps only that division", () => {
  const report = buildMisKsaSalesReport({
    today: "2027-01-01",
    period: "last-7",
    division: "Stationery",
    salesRows: [
      {
        transaction_date: "2026-12-30",
        customer_code: "1",
        customer_name: "Paper Co",
        category: "Stationery",
        voucher_number: "A1",
        voucher_type: "Riyadh credit",
        sales_amount: 100,
        quantity: 1,
      },
      {
        transaction_date: "2026-12-30",
        customer_code: "2",
        customer_name: "Build Co",
        category: "Building Material",
        voucher_number: "A2",
        voucher_type: "Riyadh credit",
        sales_amount: 200,
        quantity: 1,
      },
    ],
  });
  assert.equal(report.customers.length, 1);
  assert.equal(report.customers[0].customerCode, "1");
  assert.equal(report.headline.grossSales, 115);
});
