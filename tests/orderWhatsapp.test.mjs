import test from "node:test";
import assert from "node:assert/strict";

import { buildOrderWhatsappSummary } from "../app/lib/orderWhatsapp.js";

test("buildOrderWhatsappSummary includes order totals and pdf note", () => {
  const summary = buildOrderWhatsappSummary({
    orderId: 210,
    statusLabel: "Submitted",
    customerCode: "1542",
    customerName: "Sultan Salem Ahmed Al-Shehri Accessories Establishment",
    salesmanCode: "ABD01",
    salesmanName: "Abdul",
    itemCount: 3,
    totalQuantity: 12,
    grandTotal: 1000,
    paymentType: "cash",
    pricingRegion: "dammam",
  }, "en");

  assert.match(summary, /Sales order/);
  assert.match(summary, /Order #: 210/);
  assert.match(summary, /Salesman: Abdul/);
  assert.match(summary, /Amount without VAT: 1,000/);
  assert.match(summary, /VAT 15%: 150/);
  assert.match(summary, /Amount after VAT: 1,150/);
  assert.match(summary, /PDF attached\.\n\nDistance from customer: -/);
  assert.match(summary, /Distance from customer: -/);
  assert.match(summary, /Est. waiting: -\n\nTime on field: -/);
  assert.ok(summary.trimEnd().endsWith("GPS: -"));
  assert.match(summary, /Payment: CASH/);
  assert.match(summary, /Region: dammam/);
});

test("buildOrderWhatsappSummary includes working hours till the order", () => {
  const summary = buildOrderWhatsappSummary({
    orderId: 210,
    statusLabel: "Submitted",
    customerCode: "1542",
    customerName: "Sultan",
    salesmanCode: "ABD01",
    salesmanName: "Abdul",
    itemCount: 1,
    totalQuantity: 1,
    grandTotal: 100,
    paymentType: "cash",
    pricingRegion: "dammam",
    workingHours: { known: true, value: "2h 5m", minutes: 125 },
  }, "en");

  assert.match(summary, /Est\. waiting: -\n\nTime on field: 2h 5m/);
  assert.ok(summary.trimEnd().endsWith("GPS: -"));
});

test("buildOrderWhatsappSummary keeps gloves VAT at zero", () => {
  const summary = buildOrderWhatsappSummary({
    orderId: 454,
    statusLabel: "Submitted",
    customerCode: "1001",
    customerName: "ABRAJ AL RISALA INTERNATIONAL TRADING Co.",
    salesmanCode: "ABAD01",
    itemCount: 3,
    totalQuantity: 250,
    grandTotal: 12300,
    paymentType: "credit",
    pricingRegion: "riyadh",
    totals: {
      amountExclVat: 12300,
      vatAmount: 0,
      amountInclVat: 12300,
    },
  }, "en");

  assert.match(summary, /VAT 0%: 0/);
  assert.match(summary, /Amount after VAT: 12,300/);
  assert.doesNotMatch(summary, /VAT 15%/);
});

test("buildOrderWhatsappSummary includes avg days to pay with blank lines around it", () => {
  const summary = buildOrderWhatsappSummary({
    orderId: 470,
    statusLabel: "Submitted",
    customerCode: "1417",
    customerName: "Adwaa Al-Khaleej Markets Company Ltd.",
    salesmanCode: "OSAMA",
    itemCount: 3,
    totalQuantity: 320,
    grandTotal: 16934.4,
    paymentType: "credit",
    pricingRegion: "riyadh",
  }, "en", {
    analytics: { paymentBehavior: { avgDaysToPay: 80 } },
  });

  assert.match(summary, /PDF attached\.\n\nAvg days to pay: 80\n\nDistance from customer:/);
});
