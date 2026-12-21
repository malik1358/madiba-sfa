import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOrderInvoiceBoard,
  collectOrderInvoiceBoardRefs,
  formatBoardDuration,
  isOrderInvoiceBoardPending,
  orderPostedMs,
} from "../app/lib/orderInvoiceBoard.js";
import { resolveInvoiceUploadTimingWindow } from "../app/lib/invoiceUploadTiming.js";

const NOW = new Date("2026-12-18T08:51:00.000Z");

function windowForNow() {
  return resolveInvoiceUploadTimingWindow({ date: "2026-12-18", now: NOW });
}

function order(id, overrides = {}) {
  return {
    id,
    order_number: overrides.order_number || `O${id}`,
    customer_code: overrides.customer_code || "1001",
    customer_name: overrides.customer_name || "Customer",
    salesman_code: overrides.salesman_code || "SM",
    salesman_name: overrides.salesman_name || "Salesman",
    status: overrides.status || "SUBMITTED",
    created_at: overrides.created_at,
    submitted_at: overrides.submitted_at || "",
    total_value: overrides.total_value ?? 0,
    total_items: overrides.total_items ?? 0,
  };
}

test("formatBoardDuration uses days then hours, and hours then minutes", () => {
  assert.equal(formatBoardDuration(null), "-");
  assert.equal(formatBoardDuration(90), "1m");
  assert.equal(formatBoardDuration(8 * 3600 + 34 * 60), "8h 34m");
  assert.equal(formatBoardDuration(3 * 86400 + 14 * 3600), "3d 14h");
});

test("posted time prefers submitted_at", () => {
  const posted = orderPostedMs({
    created_at: "2026-12-18T00:00:00.000Z",
    submitted_at: "2026-12-18T05:00:00.000Z",
  });
  assert.equal(posted, Date.parse("2026-12-18T05:00:00.000Z"));
});

test("buildOrderInvoiceBoard matches the daily order-to-invoice board", () => {
  const window = windowForNow();
  const orders = [
    order("1", {
      order_number: "BE35",
      customer_code: "1635",
      customer_name: "Al Watan Home Company",
      salesman_name: "Mr Belal",
      created_at: "2026-12-18T00:17:00.000Z",
      total_value: 100,
      total_items: 3,
    }),
    order("2", {
      order_number: "BA35",
      customer_code: "1840",
      customer_name: "Qawasim Al Khair",
      salesman_name: "Basheer",
      created_at: "2026-12-18T07:00:00.000Z",
      total_value: 10,
    }),
    order("3", {
      order_number: "J106",
      customer_code: "1575",
      customer_name: "White Crystal",
      salesman_name: "Junaid",
      created_at: "2026-12-14T18:32:00.000Z",
      total_value: 50,
    }),
    order("4", {
      order_number: "SM10",
      customer_name: "Invoiced Today",
      salesman_name: "Osamah",
      created_at: "2026-12-18T05:00:00.000Z",
      total_value: 150,
      total_items: 4,
    }),
    order("5", {
      order_number: "SM11",
      customer_name: "Earlier Order",
      salesman_name: "Parvez",
      created_at: "2026-12-17T06:00:00.000Z",
      total_value: 80,
      total_items: 2,
    }),
    order("6", {
      order_number: "REJ",
      salesman_name: "Osamah",
      created_at: "2026-12-18T04:00:00.000Z",
      total_value: 9,
    }),
    order("7", {
      order_number: "CAN",
      status: "CANCELLED",
      created_at: "2026-12-18T04:00:00.000Z",
      total_value: 999,
    }),
    order("8", {
      order_number: "DRAFT",
      status: "DRAFT",
      created_at: "2026-12-18T04:00:00.000Z",
      total_value: 999,
    }),
  ];

  const metaByOrderId = {
    2: { status: "Pending for invoice creation" },
    3: {
      status: "Pending for approval",
      statusHistory: [{ at: "2026-12-17T14:24:00.000Z", note: "Clear outstanding above 60 days" }],
    },
    4: {
      status: "Invoice made",
      invoiceFilePath: "1432/1253/file.pdf",
      invoiceUploadedAt: "2026-12-18T07:00:00.000Z",
      invoiceUploadedBy: "s1",
      approvedAt: "2026-12-18T06:00:00.000Z",
      invoiceAmountExclVat: 200,
      originalFileName: "DC-0087.pdf",
    },
    5: {
      status: "Invoice made",
      invoiceFilePath: "1432/1253/other.pdf",
      invoiceUploadedAt: "2026-12-18T08:00:00.000Z",
      invoiceUploadedBy: "j1",
      invoiceAmountExclVat: 80,
      originalFileName: "JNFD-12.pdf",
    },
    6: {
      status: "Rejected by management",
      statusUpdatedAt: "2026-12-18T05:00:00.000Z",
      rejectionReason: "Credit limit",
    },
  };

  const pricingByOrderId = {
    1: { pricingRegion: "riyadh" },
    2: { pricingRegion: "jeddah" },
    3: { pricingRegion: "dammam" },
    4: { pricingRegion: "riyadh" },
    5: { pricingRegion: "jeddah" },
    6: { pricingRegion: "riyadh" },
  };

  const profiles = [
    { id: "s1", salesman_name: "Shreyansh", email: "shreyansh.sharma@noorshukran.com", is_active: true },
    { id: "j1", salesman_name: "Jenil Modi", email: "jenil.modi@noorshukran.com", is_active: true },
  ];

  const report = buildOrderInvoiceBoard({
    orders,
    metaByOrderId,
    pricingByOrderId,
    profiles,
    window,
    now: NOW,
  });

  assert.equal(report.summary.ordersTodayCount, 4);
  assert.equal(report.summary.invoicedCount, 2);
  assert.equal(report.summary.invoicedValue, 280);
  assert.equal(report.summary.pendingCount, 3);
  assert.equal(report.summary.pendingValue, 160);
  assert.equal(report.summary.lateCount, 2);
  assert.equal(report.summary.lateFromEarlierDays, 1);
  assert.equal(report.summary.approvalCount, 1);
  assert.equal(report.summary.avgCreatedLabel, "14h 0m");

  assert.deepEqual(report.divisions.map((row) => row.division), ["Riyadh", "Dammam", "Jeddah"]);
  const riyadh = report.divisions[0];
  assert.equal(riyadh.ordersToday, 3);
  assert.equal(riyadh.invoices, 1);
  assert.equal(riyadh.sales, 200);
  assert.equal(riyadh.shareLabel, "71.4%");
  assert.equal(riyadh.pending, 1);
  assert.equal(riyadh.pendingValue, 100);
  assert.equal(report.divisions[1].pending, 1);
  assert.equal(report.divisions[1].ordersToday, 0);
  assert.equal(report.divisions[2].invoices, 1);
  assert.equal(report.divisions[2].shareLabel, "28.6%");

  assert.deepEqual(report.invoicers.map((person) => person.name), ["Shreyansh", "Jenil Modi"]);
  assert.equal(report.invoicers[0].invoiceCount, 1);
  assert.equal(report.invoicers[0].salesValue, 200);
  assert.equal(report.invoicers[1].salesValue, 80);
  assert.equal(report.invoicers[0].avgCreatedLabel, "2h 0m");
  assert.equal(report.invoicers[1].avgCreatedLabel, "1d 2h");

  const byKey = Object.fromEntries(report.measures.map((measure) => [measure.key, measure]));
  assert.equal(byKey.invoices.leaderLabel, "-");
  assert.equal(byKey.sales.leaderLabel, "Shreyansh");
  assert.equal(byKey.sales.cells.s1.leads, true);
  assert.equal(byKey.sales.cells.j1.leads, false);
  assert.equal(byKey.avgWork.cells.s1.text, "1h 0m");
  assert.equal(byKey.avgPosted.cells.s1.text, "2h 0m");
  assert.equal(byKey.avgCreated.cells.s1.text, "2h 0m");
  assert.equal(byKey.avgCreated.cells.j1.text, "1d 2h");
  assert.equal(byKey.avgCreated.leaderLabel, "Shreyansh");
  assert.equal(byKey.avgWork.leaderLabel, "Shreyansh");
  assert.equal(byKey.fastest.leaderLabel, "Shreyansh");
  assert.equal(byKey.within4h.cells.s1.text, "1");
  assert.equal(byKey.within4h.cells.j1.text, "0");
  assert.equal(byKey.items.cells.s1.text, "4");
  assert.equal(byKey.itemsPerInvoice.cells.j1.text, "2.00");

  assert.deepEqual(report.invoiced.map((row) => row.orderNumber), ["SM10", "SM11"]);
  assert.equal(report.invoiced[0].invoiceFileNumber, "DC-0087");
  assert.equal(report.invoiced[0].by, "Shreyansh");
  assert.equal(report.invoiced[0].createdLabel, "2h 0m");
  assert.equal(report.invoiced[1].createdLabel, "1d 2h");
  assert.equal(report.invoiced[0].timeLabel, "10:00");
  assert.equal(report.invoiced[1].by, "Jenil Modi");

  assert.deepEqual(report.pending.map((row) => row.orderNumber), ["J106", "BE35", "BA35"]);
  assert.equal(report.pending[0].over4h, true);
  assert.equal(report.pending[0].fromEarlierDay, true);
  assert.equal(report.pending[0].status, "Credit approval");
  assert.equal(report.pending[0].divisionSalesman, "Dammam · Junaid");
  assert.equal(report.pending[0].waitingLabel, "3d 14h");
  assert.equal(report.pending[1].waitingLabel, "8h 34m");
  assert.equal(report.pending[1].over4h, true);
  assert.equal(report.pending[1].status, "Waiting");
  assert.equal(report.pending[2].over4h, false);
  assert.equal(report.pending[2].status, "Waiting");
  assert.equal(report.pending[1].customerLabel, "Al Watan Home Company (1635)");

  assert.equal(report.approvals.length, 1);
  assert.equal(report.approvals[0].orderNumber, "J106");
  assert.equal(report.approvals[0].why, "Clear outstanding above 60 days");

  const refs = collectOrderInvoiceBoardRefs({ orders, metaByOrderId, window, now: NOW });
  assert.ok(refs.orderIds.includes("1"));
  assert.ok(refs.orderIds.includes("4"));
  assert.equal(refs.orderIds.includes("7"), false);
  assert.deepEqual(refs.uploaderIds.sort(), ["j1", "s1"]);
});

test("an invoice uploaded after the report time is still pending", () => {
  const window = windowForNow();
  const orders = [
    order("9", {
      created_at: "2026-12-18T04:00:00.000Z",
      total_value: 5,
    }),
  ];
  const metaByOrderId = {
    9: {
      status: "Invoice made",
      invoiceFilePath: "late.pdf",
      invoiceUploadedAt: "2026-12-18T20:00:00.000Z",
      invoiceUploadedBy: "s1",
    },
  };
  const report = buildOrderInvoiceBoard({
    orders,
    metaByOrderId,
    pricingByOrderId: { 9: { pricingRegion: "riyadh" } },
    profiles: [],
    window,
    now: NOW,
  });
  assert.equal(report.summary.invoicedCount, 0);
  assert.equal(report.summary.pendingCount, 1);
  assert.equal(isOrderInvoiceBoardPending(orders[0], metaByOrderId[9], NOW.getTime()), true);
});

test("a desk invoicer is matched by name when the email differs", () => {
  const window = windowForNow();
  const orders = [
    order("4", {
      order_number: "SM10",
      created_at: "2026-12-18T05:00:00.000Z",
      total_value: 10,
      total_items: 1,
    }),
  ];
  const report = buildOrderInvoiceBoard({
    orders,
    metaByOrderId: {
      4: {
        status: "Invoice made",
        invoiceFilePath: "file.pdf",
        invoiceUploadedAt: "2026-12-18T06:00:00.000Z",
        invoiceUploadedBy: "s1",
      },
    },
    profiles: [
      { id: "s1", salesman_name: "Shreyansh", email: "shreyansh@pinasz.com", is_active: true },
      { id: "j1", salesman_name: "Jenil Modi", email: "jenil.modi@noorshukran.com", is_active: true },
    ],
    window,
    now: NOW,
  });
  assert.equal(report.invoicers.length, 2);
  assert.equal(report.invoicers[0].invoiceCount, 1);
  assert.equal(report.invoicers[0].name, "Shreyansh");
  assert.equal(report.invoicers[1].invoiceCount, 0);
});

test("desk invoicers stay on the board when nobody has invoiced", () => {
  const report = buildOrderInvoiceBoard({
    orders: [],
    profiles: [],
    window: windowForNow(),
    now: NOW,
  });
  assert.deepEqual(report.invoicers.map((person) => person.name), ["Shreyansh Sharma", "Jenil Modi"]);
  assert.equal(report.measures.find((measure) => measure.key === "invoices").leaderLabel, "-");
  assert.equal(report.measures.find((measure) => measure.key === "items").cells[report.invoicers[0].userId].text, "-");
});
