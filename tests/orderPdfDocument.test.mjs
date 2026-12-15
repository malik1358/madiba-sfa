import test from "node:test";
import assert from "node:assert/strict";

import {
  buildOrderPdfSnapshotFromSavedOrder,
  collectPreviouslySuppliedItemCodes,
  enrichOrderPdfLiveData,
  formatHistoryChange,
  inferPricingFromHistory,
  mapSavedOrderLinesToPdfLines,
  markOrderPdfLinesPreviouslySupplied,
  renderOrderPdfDocument,
  resolveLiveOrderPdfSnapshot,
} from "../app/lib/orderPdfDocument.js";

function createMockDoc() {
  const texts = [];
  const styledTexts = [];
  let fontSize = 10;
  let fontStyle = "normal";
  return {
    texts,
    styledTexts,
    internal: {
      pageSize: {
        getWidth: () => 595.28,
        getHeight: () => 841.89,
      },
    },
    setFillColor() {},
    setDrawColor() {},
    setLineWidth() {},
    setFont(_name, style) { fontStyle = style || "normal"; },
    setFontSize(size) { fontSize = Number(size) || fontSize; },
    getFontSize() { return fontSize; },
    getTextWidth(text) { return String(text ?? "").length * fontSize * 0.5; },
    setTextColor() {},
    setPage() {},
    getNumberOfPages() { return 1; },
    addPage() {},
    rect() {},
    roundedRect() {},
    splitTextToSize(text, maxWidth) {
      const value = String(text ?? "");
      const charWidth = fontSize * 0.5;
      const perLine = Math.max(1, Math.floor(Number(maxWidth || 0) / charWidth) || value.length || 1);
      const lines = [];
      value.split(/\n/).forEach((part) => {
        if (!part) {
          lines.push("");
          return;
        }
        for (let index = 0; index < part.length; index += perLine) {
          lines.push(part.slice(index, index + perLine));
        }
      });
      return lines.length ? lines : [value];
    },
    text(value) {
      const rendered = String(value);
      texts.push(rendered);
      styledTexts.push({ text: rendered, style: fontStyle });
    },
  };
}

test("inferPricingFromHistory uses the latest payment and region", () => {
  const inferred = inferPricingFromHistory([
    { paymentType: "credit", pricingRegion: "riyadh" },
    { paymentType: "cash", pricingRegion: "jeddah" },
  ]);
  assert.equal(inferred.paymentType, "cash");
  assert.equal(inferred.pricingRegion, "jeddah");
});

test("mapSavedOrderLinesToPdfLines keeps stored totals when catalog does not match", () => {
  const [line] = mapSavedOrderLinesToPdfLines([
    { item_code: "A004075", item_name: "THERMAL ROLL", quantity: 20, rate: 72, line_value: 1440 },
  ]);
  assert.equal(line.lineValue, 1440);
  assert.equal(line.vatAmount, 216);
  assert.equal(line.lineTotalInclVat, 1656);
});

test("mapSavedOrderLinesToPdfLines keeps punch order by identity id", () => {
  const mapped = mapSavedOrderLinesToPdfLines([
    { id: 30, item_code: "Z1", item_name: "Zebra", quantity: 1, rate: 5, line_value: 5 },
    { id: 10, item_code: "A1", item_name: "Apple", quantity: 2, rate: 5, line_value: 10 },
    { id: 20, item_code: "M1", item_name: "Mango", quantity: 3, rate: 5, line_value: 15 },
  ]);
  assert.deepEqual(
    mapped.map((line) => line.item_code),
    ["A1", "M1", "Z1"],
  );
});

test("mapSavedOrderLinesToPdfLines applies zero VAT to vinyl gloves", () => {
  const lines = mapSavedOrderLinesToPdfLines([
    {
      item_code: "A006298",
      item_name: "MADIBA VINYL GLOVES SIZE MEDIUM TRANSPARENT CLEAR",
      quantity: 100,
      rate: 48,
      line_value: 4800,
    },
    {
      item_code: "A006300",
      item_name: "MADIBA VINYL GLOVES SIZE XL TRANSPARENT CLEAR",
      quantity: 50,
      rate: 54,
      line_value: 2700,
    },
  ]);
  assert.equal(lines[0].vatAmount, 0);
  assert.equal(lines[0].lineTotalInclVat, 4800);
  assert.equal(lines[1].vatAmount, 0);
  assert.equal(lines[1].lineTotalInclVat, 2700);

  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: { id: 454, status: "SUBMITTED", customer_code: "1001", customer_name: "Gloves Co" },
    lines: [
      {
        item_code: "A006298",
        item_name: "MADIBA VINYL GLOVES SIZE MEDIUM TRANSPARENT CLEAR",
        quantity: 100,
        rate: 48,
        line_value: 4800,
      },
    ],
  });
  assert.equal(snapshot.totals.vatAmount, 0);
  assert.equal(snapshot.totals.amountInclVat, 4800);

  const doc = createMockDoc();
  renderOrderPdfDocument(doc, snapshot);
  assert.ok(doc.texts.includes("VAT 0%"));
  assert.equal(doc.texts.includes("VAT 15%"), false);
});

test("mapSavedOrderLinesToPdfLines applies the A005425 mix scheme to alias paper codes", () => {
  const [line] = mapSavedOrderLinesToPdfLines(
    [
      { item_code: "A003234", item_name: "GOLDEN STAR PAPER", quantity: 40, rate: 53.83, line_value: 2153.2 },
      { item_code: "A004226", item_name: "TRI STAR PEN", quantity: 1, rate: 243, line_value: 243 },
    ],
    {
      paymentType: "credit",
      pricingRegion: "dammam",
      pricingCatalog: {
        priceMap: { A005425: 53.83, A004226: 243 },
        regionPriceMaps: { dammam: { A005425: 53.83, A004226: 243 } },
        cashDiscountMap: { A003234: 0.02 },
        valueDiscountMap: {},
        schemes: [{
          id: "default-a005425-mix-40",
          name: "A005425 + mix 40 CTN",
          active: true,
          rewardItemCode: "A005425",
          rewardEveryQty: 40,
          applyTo: "complete_lots",
          unitDiscountSar: 1.83,
          qualifierItemCodes: ["A004224", "A004225", "A004226", "A004227"],
          qualifierMinQty: 1,
          qualifierMode: "any",
        }],
      },
    }
  );

  assert.equal(Number(line.schemeDiscountAmount.toFixed(2)), 73.2);
  assert.equal(Boolean(line.applied?.scheme), true);
  assert.equal(Number(line.lineValue.toFixed(2)), Number(((53.83 * 40) - 73.2).toFixed(2)));
});

test("mapSavedOrderLinesToPdfLines fills discount columns when catalog reprices to the saved total", () => {
  const [line] = mapSavedOrderLinesToPdfLines(
    [{ item_code: "A1", item_name: "Item", quantity: 10, rate: 90, line_value: 900 }],
    {
      paymentType: "cash",
      pricingRegion: "riyadh",
      pricingCatalog: {
        priceMap: { A1: 100 },
        regionPriceMaps: { riyadh: { A1: 100 } },
        cashDiscountMap: { A1: 0.1 },
        valueDiscountMap: {},
      },
    }
  );
  assert.equal(line.wholesaleRate, 100);
  assert.equal(line.cashApplied, true);
  assert.equal(line.lineValue, 900);
});

test("mapSavedOrderLinesToPdfLines reconstructs order 490 glycerine cash discount from percent strings", () => {
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 490,
      status: "SUBMITTED",
      customer_code: "1565",
      customer_name: "Badr Majid Mohammed Al-Jailan Trading Establishment",
      salesman_code: "MOINUDIN KHAJA",
      updated_at: "2026-09-19T17:12:00.000Z",
    },
    lines: [{
      item_code: "A003606",
      item_name: "MADIBA GLYCERINE OIL- 200 ML 6PCS X 6PACK",
      quantity: 5,
      rate: 93.84,
      line_value: 469.2,
    }],
    history: [{ action: "SUBMITTED_ORDER", paymentType: "cash", pricingRegion: "dammam" }],
    paymentType: "cash",
    pricingRegion: "dammam",
    pricingCatalog: {
      priceMap: { A003606: 97 },
      regionPriceMaps: { dammam: { A003606: 102 } },
      cashDiscountMap: { A003606: "8.00%" },
      valueDiscountMap: {},
    },
  });

  assert.equal(snapshot.lines[0].wholesaleRate, 102);
  assert.equal(snapshot.lines[0].rate, 93.84);
  assert.equal(snapshot.lines[0].cashApplied, true);
  assert.equal(Number(snapshot.lines[0].cashDiscountAmount.toFixed(2)), 40.8);
  assert.equal(Number(snapshot.totals.cashDiscountTotal.toFixed(2)), 40.8);
  assert.equal(Number(snapshot.totals.amountExclVat.toFixed(2)), 469.2);

  const doc = createMockDoc();
  renderOrderPdfDocument(doc, snapshot);
  assert.equal(doc.texts.includes("Cash Disc"), true);
  assert.equal(doc.texts.includes("Cash discount"), true);
});

test("buildOrderPdfSnapshotFromSavedOrder matches the new-order snapshot shape", () => {
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 296,
      status: "SUBMITTED",
      customer_code: "PROSPECT-261",
      customer_name: "INFOGATE TRADING EST",
      salesman_code: "MOINUDIN KHAJA",
      salesman_name: "Moinudin Khaja",
      updated_at: "2026-09-06T16:02:56.000Z",
    },
    lines: [{ item_code: "A004075", item_name: "THERMAL ROLL", quantity: 20, rate: 72, line_value: 1440 }],
    history: [{ action: "SUBMITTED_ORDER", paymentType: "credit", pricingRegion: "riyadh", changedAt: "2026-09-06T16:02:56.000Z" }],
    creditApprovalRemark: "Credit control: Approval not required.",
  });

  assert.equal(snapshot.orderId, 296);
  assert.equal(snapshot.orderNumber, "296");
  assert.equal(snapshot.statusLabel, "SUBMITTED");
  assert.equal(snapshot.salesmanCode, "MOINUDIN KHAJA");
  assert.equal(snapshot.salesmanName, "Moinudin Khaja");
  assert.equal(snapshot.paymentType, "credit");
  assert.equal(snapshot.itemCount, 1);
  assert.equal(snapshot.totalQuantity, 20);
  assert.equal(snapshot.totals.amountExclVat, 1440);
  assert.equal(snapshot.lines[0].item_code, "A004075");
});

test("buildOrderPdfSnapshotFromSavedOrder uses submitted_at over draft created_at for Date", () => {
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 900,
      order_number: "ABD24",
      status: "SUBMITTED",
      customer_code: "1416",
      customer_name: "Zuhour Al Madina Trading Company",
      salesman_code: "ABDUL REHMAN",
      created_at: "2026-11-10T08:03:00.000Z",
      updated_at: "2026-12-15T07:20:00.000Z",
      submitted_at: "2026-12-15T07:20:00.000Z",
    },
    lines: [{ item_code: "A004424", item_name: "BATTERY", quantity: 25, rate: 137, line_value: 3425 }],
    history: [{ action: "SUBMITTED_ORDER", changedAt: "2026-12-15T07:20:00.000Z" }],
  });

  assert.equal(snapshot.savedAtIso, "2026-12-15T07:20:00.000Z");
});

test("renderOrderPdfDocument shows the order-maker salesman name", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 1140,
    orderNumber: "JU01",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-26T06:46:38.000Z",
    customerCode: "1140",
    customerName: "Hamsat Khayal Trading Company",
    salesmanCode: "JUNAID",
    salesmanName: "Junaid",
    paymentType: "credit",
    pricingRegion: "riyadh",
    itemCount: 0,
    totalQuantity: 0,
    grandTotal: 0,
    totals: {},
    lines: [],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });
  assert.ok(doc.texts.includes("Salesman: Junaid"));
  assert.equal(doc.texts.some((text) => text.includes("Salesman: PARVEZ")), false);
});

test("formatHistoryChange describes added items", () => {
  assert.equal(
    formatHistoryChange({ type: "ADDED", item_code: "A1", item_name: "Roll", after_quantity: 2, after_rate: 10 }),
    "A1 Roll: added 2 qty at 10"
  );
});

test("renderOrderPdfDocument draws the new order layout", () => {
  const doc = createMockDoc();
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 296,
      status: "SUBMITTED",
      customer_code: "PROSPECT-261",
      customer_name: "INFOGATE",
      salesman_code: "MOIN",
      updated_at: "2026-09-06T16:02:56.000Z",
    },
    lines: [{ item_code: "A004075", item_name: "THERMAL ROLL", quantity: 20, rate: 72, line_value: 1440 }],
    outstanding: {
      bucketLabels: ["0-30 days"],
      customer: { buckets: { "0-30 days": 0 }, open_invoices: 0, total_outstanding: 0 },
      customerInvoices: [],
    },
  });

  renderOrderPdfDocument(doc, snapshot);

  assert.ok(doc.texts.includes("Order No. 296"));
  assert.equal(doc.texts.includes("Cash Disc"), false);
  assert.equal(doc.texts.includes("Value Disc"), false);
  assert.equal(doc.texts.includes("Scheme"), false);
  assert.ok(doc.texts.includes("Outstanding Details"));
  assert.ok(doc.texts.includes("Amount after VAT"));
  assert.equal(doc.texts.includes("Item Code"), false);
  assert.equal(doc.texts.includes("Line Total"), false);
  assert.equal(doc.texts.includes("Outstanding Buckets"), false);
  assert.equal(doc.texts.includes("Receipts not yet in Tally"), false);
});

test("quotation PDF omits Change History and Outstanding Details", () => {
  const doc = createMockDoc();
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 296,
      order_number: "MOI01",
      status: "SUBMITTED",
      customer_code: "PROSPECT-261",
      customer_name: "INFOGATE",
      salesman_code: "MOIN",
      updated_at: "2026-09-06T16:02:56.000Z",
    },
    lines: [{ item_code: "A004075", item_name: "THERMAL ROLL", quantity: 20, rate: 72, line_value: 1440 }],
    history: [{
      changedAt: "2026-09-06T16:02:56.000Z",
      action: "UPDATED",
      changes: [{ type: "ADDED", item_code: "A004075", item_name: "THERMAL ROLL", after_quantity: 20, after_rate: 72 }],
    }],
    outstanding: {
      bucketLabels: ["0-30 days"],
      customer: { buckets: { "0-30 days": 100 }, open_invoices: 1, total_outstanding: 100 },
      customerInvoices: [{
        invoice_date: "2026-08-01",
        ref_no: "INV-1",
        pending_amount: 100,
        due_date: "2026-08-31",
        overdue_days: 10,
        invoice_day: 40,
        salesman: "MOIN",
      }],
    },
  });

  renderOrderPdfDocument(doc, {
    ...snapshot,
    documentKind: "quotation",
    quotationValidUntil: "2026-09-09",
    quotationWorkingDays: 3,
  });

  assert.ok(doc.texts.includes("QUOTATION"));
  assert.ok(doc.texts.includes("Quotation No. MOI01"));
  assert.ok(doc.texts.some((text) => String(text).includes("Valid until 2026-09-09")));
  assert.equal(doc.texts.includes("Outstanding Details"), false);
  assert.equal(doc.texts.includes("Outstanding Invoice Rows"), false);
  assert.equal(doc.texts.includes("Change History"), false);
});

test("renderOrderPdfDocument shows recent receipts not yet in Tally below outstanding", () => {
  const doc = createMockDoc();
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 512,
      status: "SUBMITTED",
      customer_code: "1106",
      customer_name: "Acme Trading",
      salesman_code: "MOIN",
      updated_at: "2026-10-28T12:00:00.000Z",
    },
    lines: [{ item_code: "A004075", item_name: "THERMAL ROLL", quantity: 10, rate: 72, line_value: 720 }],
    outstanding: {
      bucketLabels: ["0-30", "91-120"],
      customer: {
        buckets: { "0-30": 0, "91-120": 4278 },
        open_invoices: 1,
        total_outstanding: 4278,
      },
      customerInvoices: [],
    },
    pendingTallyReceipts: [
      {
        visitDate: "2026-10-27",
        receiptMode: "Cash",
        amountReceived: 1500,
      },
      {
        visitDate: "2026-10-28",
        receiptMode: "Bank Transfer",
        amountReceived: 800,
      },
    ],
  });

  renderOrderPdfDocument(doc, snapshot);

  const outstandingIndex = doc.texts.indexOf("Outstanding Details");
  const pendingIndex = doc.texts.indexOf("Receipts not yet in Tally");
  assert.ok(outstandingIndex >= 0);
  assert.ok(pendingIndex > outstandingIndex);
  assert.ok(doc.texts.includes("(last 2 working days)"));
  assert.ok(doc.texts.includes("2026-10-27"));
  assert.ok(doc.texts.includes("Cash"));
  assert.ok(doc.texts.includes("Bank Transfer"));
});

test("renderOrderPdfDocument Outstanding Details uses Machine Open when settlement is present", () => {
  const doc = createMockDoc();
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 555,
      order_number: "MOI555",
      status: "SUBMITTED",
      customer_code: "1438",
      customer_name: "ADHWAN MOHAMMED AL-AHMARI TRADING ESTABLISHMENT",
      salesman_code: "MOIN",
      updated_at: "2026-12-05T09:51:00.000Z",
    },
    lines: [{ item_code: "LP00688", item_name: "Detergent", quantity: 15, rate: 23, line_value: 345 }],
    outstanding: {
      bucketLabels: ["0-30", "31-60", "61-90"],
      customer: {
        customer_code: "1438",
        buckets: { "0-30": 0, "31-60": 523, "61-90": 2515 },
        open_invoices: 2,
        total_outstanding: 3038,
      },
      customerInvoices: [
        { invoice_date: "2026-09-14", ref_no: "NFD/1759", pending_amount: 2515, invoice_day: 80 },
        { invoice_date: "2026-10-24", ref_no: "DNFD/128", pending_amount: 523, invoice_day: 40 },
      ],
    },
  });

  renderOrderPdfDocument(doc, snapshot, {
    analytics: {
      paymentSettlement: {
        invoices: [
          { invoice_date: "2026-09-14", voucher_number: "NFD/1759", remaining: 202.6, open_days: 61, status: "Partial" },
          { invoice_date: "2026-10-07", voucher_number: "DNFD/123", remaining: 1575, open_days: 59, status: "Open" },
          { invoice_date: "2026-10-24", voucher_number: "DNFD/128", remaining: 1260, open_days: 40, status: "Open" },
        ],
      },
      paymentBehavior: {
        outstandingTotal: 3038,
        outstandingOpenInvoices: 2,
        outstandingOldestDays: 80,
        outstandingOverdueCount: 2,
      },
    },
  });

  assert.ok(doc.texts.includes("Outstanding Details"));
  assert.ok(doc.texts.includes("DNFD/123"));
  assert.equal(doc.texts.includes("2,515"), false);
  assert.ok(doc.texts.includes("2,835"));
  assert.ok(doc.texts.includes("203"));
});

test("renderOrderPdfDocument includes the historic Monthly Performance table", () => {
  const doc = createMockDoc();
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 346,
      status: "SUBMITTED",
      customer_code: "1041",
      customer_name: "AL KHAMIS ARABIYA TRADING Co.",
      salesman_code: "ABADALLA ANTHANATH",
      updated_at: "2026-09-08T02:57:00.000Z",
    },
    lines: [{ item_code: "A004379", item_name: "SANDWICH ROLL PAPER", quantity: 20, rate: 49, line_value: 980 }],
    outstanding: {
      bucketLabels: ["0-30 days"],
      customer: { buckets: { "0-30 days": 17164 }, open_invoices: 9, total_outstanding: 30211 },
      customerInvoices: [],
    },
  });

  renderOrderPdfDocument(doc, snapshot, {
    analytics: {
      months: ["2026-01", "2026-03", "2026-08"],
      yearGroups: [{ year: "2026", months: ["2026-01", "2026-03", "2026-08"] }],
      monthlySummary: [
        { month: "2026-01", sales: 12000, skuCount: 4 },
        { month: "2026-03", sales: 8000, skuCount: 3 },
        { month: "2026-08", sales: 15000, skuCount: 7 },
      ],
      itemCount: 14,
    },
  });

  assert.ok(doc.texts.includes("Monthly Performance"));
  assert.ok(doc.texts.includes("Sales"));
  assert.ok(doc.texts.includes("SKUs Sold"));
  assert.ok(doc.texts.includes("JAN"));
  assert.ok(doc.texts.includes("AUG"));
});

test("renderOrderPdfDocument allows queued orders with a provisional Order No. label", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: "pending:8981a846-ca3",
    orderNumber: "pending:8981a846-ca3",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-07T08:30:44.000Z",
    customerCode: "1059",
    customerName: "Test",
    salesmanCode: "ADMIN",
    paymentType: "credit",
    pricingRegion: "riyadh",
    itemCount: 0,
    totalQuantity: 0,
    grandTotal: 0,
    totals: {},
    lines: [],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });
  assert.ok(doc.texts.includes("Order No. Pending sync"));
  assert.equal(doc.texts.some((text) => text.includes("pending:")), false);
});

test("renderOrderPdfDocument marks allotted offline numbers as pending sync", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: "pending:80baeec4399f",
    orderNumber: "O596",
    customerCode: "PROSPECT-OFF-80baeec4399f4d08",
    customerName: "Madarat Al-Ajhiza Trading Company",
    totals: {},
    lines: [],
  });
  assert.ok(doc.texts.includes("Order No. O596 (Pending sync)"));
});

test("renderOrderPdfDocument hides cash and value percents when they are not applied", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 337,
    orderNumber: "337",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-07T14:33:49.000Z",
    customerCode: "1367",
    customerName: "Wubl Al Khaleej Trading Company",
    salesmanCode: "AHMED NABIL",
    paymentType: "credit",
    pricingRegion: "riyadh",
    itemCount: 2,
    totalQuantity: 50,
    grandTotal: 2850,
    totals: {
      wholesaleTotal: 2850,
      cashDiscountTotal: 0,
      valueDiscountTotal: 0,
      schemeDiscountTotal: 0,
      amountExclVat: 2850,
      vatAmount: 427.5,
      amountInclVat: 3277.5,
    },
    lines: [
      {
        item_code: "A004075",
        item_name: "THERMAL POS ROLL",
        quantity: 20,
        wholesaleRate: 69,
        rate: 69,
        cashDiscount: 0.03,
        valueDiscount: 0.02,
        cashApplied: false,
        valueApplied: false,
        schemeDiscountAmount: 0,
        lineValue: 1380,
        vatAmount: 207,
        lineTotalInclVat: 1587,
      },
      {
        item_code: "A004379",
        item_name: "SANDWICH ROLL PAPER",
        quantity: 30,
        wholesaleRate: 49,
        rate: 49,
        cashDiscount: 0.02,
        valueDiscount: 0,
        cashApplied: false,
        valueApplied: false,
        schemeDiscountAmount: 0,
        lineValue: 1470,
        vatAmount: 220.5,
        lineTotalInclVat: 1690.5,
      },
    ],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  assert.equal(doc.texts.includes("3%"), false);
  assert.equal(doc.texts.includes("2%"), false);
  assert.equal(doc.texts.includes("Cash Disc"), false);
  assert.equal(doc.texts.includes("Value Disc"), false);
  assert.equal(doc.texts.includes("Scheme"), false);
  assert.equal(doc.texts.includes("Cash discount"), false);
  assert.equal(doc.texts.includes("Value discount"), false);
  assert.equal(doc.texts.includes("Scheme discount"), false);
  assert.equal(doc.texts.some((text) => text.includes("3% applied")), false);
  assert.equal(doc.texts.some((text) => text.includes("2% applied")), false);
});

test("renderOrderPdfDocument hides catalog cash percent when the line was not reduced", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: "PROSPECT-OFF-2ab058da299843ac",
    orderNumber: "PROSPECT-OFF-2ab058da299843ac",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-09T16:00:00.000Z",
    customerCode: "PROSPECT-OFF-2ab058da299843ac",
    customerName: "Fan Al Ihtiraf Perfume Wholsae",
    salesmanCode: "ADMIN",
    paymentType: "credit",
    pricingRegion: "riyadh",
    itemCount: 3,
    totalQuantity: 3,
    grandTotal: 240,
    totals: {
      wholesaleTotal: 240,
      cashDiscountTotal: 0,
      valueDiscountTotal: 0,
      schemeDiscountTotal: 0,
      amountExclVat: 240,
      vatAmount: 36,
      amountInclVat: 276,
    },
    lines: [
      {
        item_code: "A004210",
        item_name: "A004210_MADIBA FOR MEN NO GAS FRAGRANCE BODY SPRAY 120ML X 24 - DYNAMIC",
        quantity: 1,
        wholesaleRate: 80,
        rate: 80,
        cashDiscount: 0.08,
        valueDiscount: 0,
        cashApplied: true,
        valueApplied: false,
        cashDiscountAmount: 0,
        valueDiscountAmount: 0,
        schemeDiscountAmount: 0,
        lineValue: 80,
        vatAmount: 12,
        lineTotalInclVat: 92,
      },
      {
        item_code: "A004211",
        item_name: "A004211_MADIBA FOR MEN NO GAS FRAGRANCE BODY SPRAY 120ML X 24 - BRONZE",
        quantity: 1,
        wholesaleRate: 80,
        rate: 80,
        cashDiscount: 0.08,
        valueDiscount: 0,
        cashApplied: false,
        valueApplied: false,
        cashDiscountAmount: 0,
        schemeDiscountAmount: 0,
        lineValue: 80,
        vatAmount: 12,
        lineTotalInclVat: 92,
      },
    ],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  assert.equal(doc.texts.includes("Cash Disc"), false);
  assert.equal(doc.texts.includes("Value Disc"), false);
  assert.equal(doc.texts.includes("Scheme"), false);
  assert.equal(doc.texts.includes("8%"), false);
  assert.equal(doc.texts.includes("Cash discount"), false);
});

test("renderOrderPdfDocument wraps applied cash and value discounts onto two lines", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 349,
    orderNumber: "349",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-08T07:23:15.000Z",
    customerCode: "PROSPECT-308",
    customerName: "AL NOOR STATIONERY",
    salesmanCode: "ADMIN",
    paymentType: "cash",
    pricingRegion: "riyadh",
    itemCount: 1,
    totalQuantity: 20,
    grandTotal: 1341.6,
    totals: {
      wholesaleTotal: 1380,
      cashDiscountTotal: 41.4,
      valueDiscountTotal: 0,
      schemeDiscountTotal: 0,
      amountExclVat: 1338.6,
      vatAmount: 200.79,
      amountInclVat: 1539.39,
    },
    lines: [{
      item_code: "A004075",
      item_name: "THERMAL POS ROLL 5 ROLLS X 10 Shrink",
      quantity: 20,
      wholesaleRate: 69,
      rate: 66.93,
      cashDiscount: 0.03,
      valueDiscount: 0.02,
      cashApplied: true,
      valueApplied: false,
      cashDiscountAmount: 41.4,
      valueDiscountAmount: 0,
      schemeDiscountAmount: 0,
      lineValue: 1338.6,
      vatAmount: 200.79,
      lineTotalInclVat: 1539.39,
    }],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  assert.ok(doc.texts.includes("PROSPECT-308 - AL NOOR STATIONERY"));
  assert.ok(doc.texts.includes("Cash Disc"));
  assert.ok(doc.texts.includes("Cash discount"));
  assert.equal(doc.texts.includes("Value Disc"), false);
  assert.equal(doc.texts.includes("Scheme"), false);
  assert.ok(doc.texts.includes("3%"));
  assert.ok(doc.texts.includes("41.40"));
  assert.equal(doc.texts.some((text) => /\d+% applied/.test(text)), false);
});

test("renderOrderPdfDocument keeps cash discount and long item names inside their cells", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 370,
    orderNumber: "370",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-09T06:10:00.000Z",
    customerCode: "PROSPECT-OFF-928e50006f234652",
    customerName: "ARKAN AL AJHIZAH TRADING CO",
    salesmanCode: "SM002",
    paymentType: "cash",
    pricingRegion: "riyadh",
    itemCount: 1,
    totalQuantity: 200,
    grandTotal: 167972,
    totals: {
      wholesaleTotal: 171400,
      cashDiscountTotal: 3428,
      valueDiscountTotal: 0,
      schemeDiscountTotal: 0,
      amountExclVat: 167972,
      vatAmount: 25195.8,
      amountInclVat: 193167.8,
    },
    lines: [{
      item_code: "A005355",
      item_name: "A005355_Westpoint Window AC 18K COOL ONLY",
      quantity: 200,
      wholesaleRate: 857,
      rate: 839.86,
      cashDiscount: 0.02,
      valueDiscount: 0,
      cashApplied: true,
      valueApplied: false,
      cashDiscountAmount: 3428,
      valueDiscountAmount: 0,
      schemeDiscountAmount: 0,
      lineValue: 167972,
      vatAmount: 25195.8,
      lineTotalInclVat: 193167.8,
    }],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  assert.ok(doc.texts.includes("2%"));
  assert.ok(doc.texts.includes("3,428.00"));
  assert.equal(doc.texts.some((text) => text.includes("2% applied")), false);
  assert.equal(doc.texts.some((text) => text.includes("Westp") && !text.includes("Westpoint")), false);
  assert.ok(doc.texts.some((text) => text.includes("Westpoint")));
  assert.ok(doc.texts.some((text) => text.includes("Window")));
  assert.ok(doc.texts.some((text) => text.includes("COOL")));
});

test("renderOrderPdfDocument shows scheme discount on the item row", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 325,
    orderNumber: "325",
    statusLabel: "Submitted",
    savedAtIso: "2026-09-07T08:30:44.000Z",
    customerCode: "PROSPECT-OFF",
    customerName: "test",
    salesmanCode: "ADMIN",
    paymentType: "credit",
    pricingRegion: "dammam",
    itemCount: 1,
    totalQuantity: 40,
    grandTotal: 2080,
    totals: {
      wholesaleTotal: 2153.2,
      cashDiscountTotal: 0,
      valueDiscountTotal: 0,
      schemeDiscountTotal: 73.2,
      amountExclVat: 2080,
      vatAmount: 312,
      amountInclVat: 2392,
    },
    lines: [{
      item_code: "A005425",
      item_name: "GOLDEN STAR PAPER",
      quantity: 40,
      wholesaleRate: 53.83,
      rate: 52,
      cashDiscount: 0.02,
      valueDiscount: 0,
      cashApplied: false,
      valueApplied: false,
      schemeDiscountAmount: 73.2,
      lineValue: 2080,
      vatAmount: 312,
      lineTotalInclVat: 2392,
    }],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  assert.ok(doc.texts.includes("Scheme"));
  assert.ok(doc.texts.includes("Scheme discount"));
  assert.equal(doc.texts.includes("Cash Disc"), false);
  assert.equal(doc.texts.includes("Value Disc"), false);
  assert.ok(doc.texts.filter((text) => text === "73.20").length >= 2);
});

test("enrichOrderPdfLiveData replaces a pending queue id with the live order number", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/sales-orders")) {
      return {
        ok: true,
        json: async () => ({ success: true, found: true, orderId: 4451, orderNumber: "4451" }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await enrichOrderPdfLiveData({
      orderId: "pending:8981a846-ca3",
      customerCode: "1059",
      customerName: "Test Customer",
      lines: [],
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token" });

    assert.equal(snapshot.orderNumber, "4451");
    assert.equal(snapshot.orderId, 4451);
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData does not overwrite an allotted pending order number via latest=1", async () => {
  const originalFetch = global.fetch;
  let salesOrderFetched = false;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/sales-orders")) {
      salesOrderFetched = true;
      return {
        ok: true,
        json: async () => ({ success: true, found: true, orderId: 1431, orderNumber: "PA175" }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await enrichOrderPdfLiveData({
      orderId: "pending:second-order-for-same-customer",
      orderNumber: "PA176",
      customerCode: "1652",
      customerName: "Test Customer",
      lines: [],
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token", skipOutstanding: true, skipHistory: true, skipPricing: true, skipPendingTallyReceipts: true });

    assert.equal(salesOrderFetched, false);
    assert.equal(snapshot.orderNumber, "PA176");
    assert.equal(snapshot.orderId, "pending:second-order-for-same-customer");
  } finally {
    global.fetch = originalFetch;
  }
});

test("resolveLiveOrderPdfSnapshot retries until the live order number is available", async () => {
  const originalFetch = global.fetch;
  let salesOrderCalls = 0;
  let outstandingCalls = 0;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/sales-orders")) {
      salesOrderCalls += 1;
      if (salesOrderCalls < 3) {
        return { ok: true, json: async () => ({ success: true, found: false }) };
      }
      return {
        ok: true,
        json: async () => ({ success: true, found: true, orderId: 325, orderNumber: "325" }),
      };
    }
    if (href.includes("/api/outstanding")) {
      outstandingCalls += 1;
      return { ok: false, json: async () => ({}) };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await resolveLiveOrderPdfSnapshot({
      orderId: "pending:ccc3f31333cd",
      customerCode: "PROSPECT-OFF-ccc3f31333cd4cfe",
      lines: [],
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token" }, { delayMs: 0 });

    assert.equal(snapshot.orderNumber, "325");
    assert.equal(salesOrderCalls, 3);
    assert.equal(outstandingCalls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData replaces offline prospect codes with the live PROSPECT id", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/sales-orders")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          orderId: 325,
          orderNumber: "325",
          customerCode: "PROSPECT-OFF-ccc3f31333cd4cfe",
        }),
      };
    }
    if (href.includes("/api/prospects")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          customerCode: "PROSPECT-412",
          customerName: "test",
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await enrichOrderPdfLiveData({
      orderId: 325,
      customerCode: "PROSPECT-OFF-ccc3f31333cd4cfe",
      customerName: "test",
      lines: [],
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token" });

    assert.equal(snapshot.orderNumber, "325");
    assert.equal(snapshot.customerCode, "PROSPECT-412");
    assert.equal(snapshot.customerName, "test");
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData fills the shop name for a live PROSPECT id", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/sales-orders")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          orderId: 349,
          orderNumber: "349",
          customerCode: "PROSPECT-308",
          customerName: "",
        }),
      };
    }
    if (href.includes("/api/prospects?id=308")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          customerCode: "PROSPECT-308",
          customerName: "AL NOOR STATIONERY",
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await enrichOrderPdfLiveData({
      orderId: 349,
      customerCode: "PROSPECT-308",
      customerName: "",
      lines: [],
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token" });

    assert.equal(snapshot.customerCode, "PROSPECT-308");
    assert.equal(snapshot.customerName, "AL NOOR STATIONERY");
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData fast-share skips keep pending Tally receipts", async () => {
  const originalFetch = global.fetch;
  const fetched = [];
  global.fetch = async (url) => {
    const href = String(url);
    fetched.push(href);
    if (href.includes("/api/customer-pending-tally-receipts")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          pendingTallyReceipts: [
            {
              visitDate: "2026-11-08",
              receiptMode: "CASH",
              amountReceived: 685,
            },
          ],
        }),
      };
    }
    if (href.includes("/api/outstanding") || href.includes("/api/customer-history") || href.includes("/api/pricing/cache")) {
      assert.fail(`unexpected live lookup during fast share: ${href}`);
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const { snapshot } = await enrichOrderPdfLiveData({
      orderId: "ABA119",
      customerCode: "1005",
      customerName: "Abdullah bin mousa al kabbi",
      lines: [{ item_code: "A1", quantity: 1, rate: 10, lineValue: 10 }],
      outstanding: {
        bucketLabels: [">120"],
        customer: { total_outstanding: 685 },
        customerInvoices: [],
      },
      pendingTallyReceipts: [],
    }, {
      accessToken: "token",
      skipOutstanding: true,
      skipHistory: true,
      skipPricing: true,
      skipPendingTallyReceipts: false,
    });

    assert.equal(snapshot.pendingTallyReceipts.length, 1);
    assert.equal(snapshot.pendingTallyReceipts[0].amountReceived, 685);
    assert.ok(fetched.some((url) => url.includes("/api/customer-pending-tally-receipts")));
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData with skipPricing refreshes outstanding and keeps saved item qty price", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/outstanding")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          uploadedAt: "2026-09-17T00:00:00.000Z",
          bucketLabels: ["0-30"],
          customer: { customer_code: "1059", total: 1200 },
          customerInvoices: [{ invoice_no: "INV-1", outstanding: 1200 }],
        }),
      };
    }
    if (href.includes("/api/customer-history")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          receipts: [{ receipt_date: "2026-09-10", amount: 500 }],
          transactions: [],
          lifetimeSales: 0,
          lifetimeSkuCount: 0,
        }),
      };
    }
    if (href.includes("/api/pricing/cache")) {
      assert.fail("pricing cache must not load when skipPricing is true");
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const savedLines = [{
      item_code: "A005425",
      item_name: "GOLDEN STAR PAPER",
      quantity: 40,
      rate: 52,
      lineValue: 2080,
    }];
    const { snapshot, analytics } = await enrichOrderPdfLiveData({
      orderId: 4401,
      customerCode: "1059",
      customerName: "Test Customer",
      lines: savedLines,
      totals: { amountExclVat: 2080 },
      grandTotal: 2080,
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token", skipPricing: true });

    assert.equal(snapshot.lines[0].item_code, "A005425");
    assert.equal(snapshot.lines[0].quantity, 40);
    assert.equal(snapshot.lines[0].rate, 52);
    assert.equal(snapshot.grandTotal, 2080);
    assert.equal(snapshot.outstanding.customer?.total, 1200);
    assert.equal(snapshot.outstanding.customerInvoices.length, 1);
    assert.ok(analytics == null || typeof analytics === "object");
  } finally {
    global.fetch = originalFetch;
  }
});

test("enrichOrderPdfLiveData requests fullHistory for avg-days settlement ledger", async () => {
  const originalFetch = global.fetch;
  const historyUrls = [];
  global.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/api/outstanding")) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          bucketLabels: ["0-30"],
          customer: { customer_code: "1009", total_outstanding: 100 },
          customerInvoices: [],
        }),
      };
    }
    if (href.includes("/api/customer-history")) {
      historyUrls.push(href);
      return {
        ok: true,
        json: async () => ({
          success: true,
          fullHistory: true,
          receipts: [{ receipt_date: "2026-03-01", amount: 1150 }],
          transactions: [
            { transaction_date: "2026-01-01", voucher_number: "OLD", sales_amount: 1000, category: "Paper" },
          ],
        }),
      };
    }
    if (href.includes("/api/pricing/cache")) {
      return { ok: true, json: async () => ({ success: true, items: [] }) };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    await enrichOrderPdfLiveData({
      orderId: 454,
      customerCode: "1009",
      customerName: "ABRAJ",
      lines: [],
      totals: { amountExclVat: 0 },
      grandTotal: 0,
      outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
    }, { accessToken: "token", skipPricing: true });

    assert.equal(historyUrls.length, 1);
    assert.match(historyUrls[0], /fullHistory=1/);
    assert.match(historyUrls[0], /scope=settlement/);
    assert.match(historyUrls[0], /waitReceipts=1/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("collectPreviouslySuppliedItemCodes keeps only positive prior sales before the order date", () => {
  const codes = collectPreviouslySuppliedItemCodes([
    { item_code: "a003615", sales_amount: 97.75, transaction_date: "2026-10-01" },
    { item_code: "A007084", sales_amount: -25.3, transaction_date: "2026-10-02" },
    { item_code: "A004416", quantity: 2, sales_amount: 50, transaction_date: "2026-11-10" },
    { item_code: "A003612", sales_amount: 109.25, transaction_date: "2026-11-09" },
  ], { beforeDate: "2026-11-10" });

  assert.equal(codes.has("A003615"), true);
  assert.equal(codes.has("A003612"), true);
  assert.equal(codes.has("A007084"), false);
  assert.equal(codes.has("A004416"), false);
});

test("markOrderPdfLinesPreviouslySupplied flags related alias codes as repeats", () => {
  const [repeatLine, newLine] = markOrderPdfLinesPreviouslySupplied(
    [
      { item_code: "A004555", item_name: "PAPER ALIAS" },
      { item_code: "A009999", item_name: "NEW ITEM" },
    ],
    collectPreviouslySuppliedItemCodes([
      { item_code: "A005425", sales_amount: 100, transaction_date: "2026-09-01" },
    ])
  );

  assert.equal(repeatLine.previouslySupplied, true);
  assert.equal(newLine.previouslySupplied, false);
});

test("renderOrderPdfDocument draws previously supplied item rows in bold", () => {
  const doc = createMockDoc();
  renderOrderPdfDocument(doc, {
    orderId: 9001,
    orderNumber: "9001",
    statusLabel: "Submitted",
    savedAtIso: "2026-11-10T08:00:00.000Z",
    customerCode: "1114C",
    customerName: "Repeat Customer",
    salesmanCode: "MOIN",
    paymentType: "credit",
    pricingRegion: "riyadh",
    itemCount: 2,
    totalQuantity: 2,
    grandTotal: 180,
    totals: {
      amountExclVat: 180,
      vatAmount: 27,
      amountInclVat: 207,
    },
    lines: [
      {
        item_code: "A003615",
        item_name: "MADIBA TALC POWDER ( PRICKLY HEAT) - 150 GM 6PCS X 8PACK",
        quantity: 1,
        wholesaleRate: 85,
        rate: 85,
        lineValue: 85,
        vatAmount: 12.75,
        lineTotalInclVat: 97.75,
        previouslySupplied: true,
      },
      {
        item_code: "A009001",
        item_name: "BRAND NEW ITEM NEVER SUPPLIED",
        quantity: 1,
        wholesaleRate: 95,
        rate: 95,
        lineValue: 95,
        vatAmount: 14.25,
        lineTotalInclVat: 109.25,
        previouslySupplied: false,
      },
    ],
    history: [],
    outstanding: { bucketLabels: [], customer: null, customerInvoices: [] },
  });

  const boldCodes = doc.styledTexts.filter((entry) => entry.style === "bold").map((entry) => entry.text);
  const normalCodes = doc.styledTexts.filter((entry) => entry.style === "normal").map((entry) => entry.text);

  assert.ok(boldCodes.includes("A003615"));
  assert.ok(boldCodes.some((text) => text.includes("MADIBA TALC POWDER")));
  assert.ok(normalCodes.includes("A009001"));
  assert.equal(boldCodes.includes("A009001"), false);
  assert.ok(doc.texts.includes("Bold item rows were supplied to this customer before."));
});
