import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSkuPaidCleanMonth,
  buildSkuPaidCleanReport,
  invoiceAgeDays,
  isBuildingMaterialBookSalesman,
  isCountedPaymentVoucher,
  isCountedSaleLine,
  lastSixMonthAsOfDates,
  parseOutstandingReportDate,
  pickOutstandingFileForDate,
} from "../app/lib/skuPaidCleanAging.js";

function sale(overrides = {}) {
  return {
    transaction_date: "2026-12-10",
    voucher_type: "Sales",
    customer_code: "1100",
    customer_name: "Alpha",
    salesman_code: "SM001",
    salesman_name: "Ali",
    item_code: "A000001",
    item_name: "Soap",
    category: "Cosmetics",
    quantity: 1,
    sales_amount: 10,
    ...overrides,
  };
}

function receipt(overrides = {}) {
  return {
    receipt_date: "2026-12-11",
    customer_code: "1100",
    vch_type: "Receipt",
    vch_no: "1",
    amount: 50,
    ...overrides,
  };
}

test("sale lines need a positive qty, amount, item code, and a sales voucher", () => {
  assert.equal(isCountedSaleLine(sale(), "2026-12-28"), true);
  assert.equal(isCountedSaleLine(sale({ voucher_type: "Credit Note" }), "2026-12-28"), false);
  assert.equal(isCountedSaleLine(sale({ voucher_type: "Debit Note Sales" }), "2026-12-28"), false);
  assert.equal(isCountedSaleLine(sale({ quantity: 0 }), "2026-12-28"), false);
  assert.equal(isCountedSaleLine(sale({ transaction_date: "2026-12-29" }), "2026-12-28"), false);
});

test("payments count distinct Receipt and JV-Collection vouchers only", () => {
  assert.equal(isCountedPaymentVoucher(receipt(), "2026-12-28"), true);
  assert.equal(isCountedPaymentVoucher(receipt({ vch_type: "JV-Collection" }), "2026-12-28"), true);
  assert.equal(isCountedPaymentVoucher(receipt({ vch_type: "NSTC JV" }), "2026-12-28"), false);
  assert.equal(isCountedPaymentVoucher(receipt({ amount: 0 }), "2026-12-28"), false);
});

test("last six months end on month-end except the current MTD date", () => {
  const months = lastSixMonthAsOfDates("2026-12-28");
  assert.deepEqual(months.map((row) => row.asOfDate), [
    "2026-07-31",
    "2026-08-31",
    "2026-09-30",
    "2026-10-31",
    "2026-11-30",
    "2026-12-28",
  ]);
  assert.equal(months[5].label, "Dec MTD");
  assert.equal(months[5].current, true);
});

test("outstanding file dates parse from stored workbook names", () => {
  assert.equal(parseOutstandingReportDate("outstanding/2026-09-16T05-58-28-526Z_Outstanding_report_15-9-26.xlsx"), "2026-09-15");
  assert.equal(parseOutstandingReportDate("2026-10-31T14-13-21-861Z_31-10-2026.xlsx"), "2026-10-31");
  assert.equal(parseOutstandingReportDate("30.9.26.xlsx"), "2026-09-30");
  assert.equal(parseOutstandingReportDate("27-12-2026.xlsx"), "2026-12-27");
});

test("month-end aging prefers the exact Tally file, then the nearest earlier file", () => {
  const files = [
    { fileName: "15-9-26.xlsx", reportDate: "2026-09-15", uploadedAt: "2026-09-16T05:58:28.000Z" },
    { fileName: "30.9.26.xlsx", reportDate: "2026-09-30", uploadedAt: "2026-09-30T13:38:02.000Z" },
    { fileName: "31-10-2026.xlsx", reportDate: "2026-10-31", uploadedAt: "2026-10-31T14:13:23.000Z" },
  ];
  assert.equal(pickOutstandingFileForDate(files, "2026-09-30").fileName, "30.9.26.xlsx");
  assert.equal(pickOutstandingFileForDate(files, "2026-08-31").fileName, "15-9-26.xlsx");
  assert.equal(pickOutstandingFileForDate(files, "2026-10-15").fileName, "30.9.26.xlsx");
});

test("invoice age uses invoice date against the as-of date", () => {
  assert.equal(invoiceAgeDays({ invoice_date: "2026-08-01" }, "2026-12-28", "2026-12-21"), 149);
  assert.equal(invoiceAgeDays({ invoice_date: "2026-12-30" }, "2026-12-28", "2026-12-30"), null);
});

test("funnel keeps cosmetics customers and drops building-material books", () => {
  const salesRows = [];
  for (let index = 1; index <= 16; index += 1) {
    salesRows.push(sale({ item_code: `A0000${String(index).padStart(2, "0")}` }));
  }
  salesRows.push(sale({
    customer_code: "1093",
    customer_name: "BM Shop",
    salesman_code: "ZIA",
    salesman_name: "ZIA",
    item_code: "BM1",
    category: "Building Material",
  }));

  const receiptRows = [
    receipt({ vch_no: "1" }),
    receipt({ vch_no: "2", receipt_date: "2026-12-12" }),
    receipt({ vch_no: "3", receipt_date: "2026-12-13" }),
    receipt({ vch_no: "4", receipt_date: "2026-12-14" }),
  ];

  const clean = buildSkuPaidCleanMonth({
    asOfDate: "2026-12-28",
    salesRows,
    receiptRows,
    customers: [
      { customer_code: "1100", customer_name: "Alpha", current_salesman_code: "SM001" },
      { customer_code: "1093", customer_name: "BM Shop", current_salesman_code: "ZIA" },
    ],
    invoices: [],
  });
  assert.equal(clean.live, 1);
  assert.equal(clean.sku, 1);
  assert.equal(clean.paid2, 1);
  assert.equal(clean.clean2, 1);
  assert.equal(clean.clean3, 1);

  const blocked = buildSkuPaidCleanMonth({
    asOfDate: "2026-12-28",
    salesRows,
    receiptRows,
    customers: [
      { customer_code: "1100", customer_name: "Alpha", current_salesman_code: "SM001" },
    ],
    invoices: [{
      customer_code: "1100",
      invoice_date: "2026-07-01",
      pending_amount: 100,
    }],
    outstandingFileDate: "2026-12-21",
  });
  assert.equal(blocked.clean2, 0);
  assert.equal(blocked.clean3, 0);
  assert.equal(blocked.paid2, 1);
});

test("Zia and Asrar salesman names count as building-material books", () => {
  assert.equal(isBuildingMaterialBookSalesman("ZIA", "ZIA"), true);
  assert.equal(isBuildingMaterialBookSalesman("ASRAR AHMED", "ASRAR AHMED"), true);
  assert.equal(isBuildingMaterialBookSalesman("SM001", "Ali"), false);
});

test("monthwise report rebuilds each as-of date from the same ledgers", () => {
  const salesRows = [];
  for (let index = 1; index <= 16; index += 1) {
    salesRows.push(sale({
      transaction_date: index <= 10 ? "2026-07-10" : "2026-12-10",
      item_code: `A0000${String(index).padStart(2, "0")}`,
    }));
  }
  const report = buildSkuPaidCleanReport({
    asOfDate: "2026-12-28",
    salesRows,
    receiptRows: [
      receipt({ receipt_date: "2026-07-11", vch_no: "1" }),
      receipt({ receipt_date: "2026-07-12", vch_no: "2" }),
      receipt({ receipt_date: "2026-07-13", vch_no: "3" }),
    ],
    customers: [{ customer_code: "1100", customer_name: "Alpha", current_salesman_code: "SM001" }],
    outstandingByDate: {
      "2026-07-31": { invoices: [], fileDate: "2026-07-31" },
      "2026-08-31": { invoices: [], fileDate: "2026-08-31" },
      "2026-09-30": { invoices: [], fileDate: "2026-09-30" },
      "2026-10-31": { invoices: [], fileDate: "2026-10-31" },
      "2026-11-30": { invoices: [], fileDate: "2026-11-30" },
      "2026-12-28": { invoices: [], fileDate: "2026-12-27" },
    },
  });
  assert.equal(report.months[0].sku, 0);
  assert.equal(report.months[0].live, 1);
  assert.equal(report.latest.sku, 1);
  assert.equal(report.latest.clean2, 1);
  assert.equal(report.months[5].outstandingAged, true);
});
