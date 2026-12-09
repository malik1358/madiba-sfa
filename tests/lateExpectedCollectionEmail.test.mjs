import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LATE_EXPECTED_COLLECTION_EMAIL_TO,
  buildLateExpectedCollectionCustomerRows,
  buildLateExpectedCollectionEmail,
  resolveLateExpectedCollectionEmailRecipients,
} from "../app/lib/lateExpectedCollectionEmail.js";

test("resolveLateExpectedCollectionEmailRecipients defaults to Malik, Sohail, and Fazlur", () => {
  const res = resolveLateExpectedCollectionEmailRecipients({});
  assert.equal(res.isTest, false);
  assert.deepEqual(res.to, DEFAULT_LATE_EXPECTED_COLLECTION_EMAIL_TO);
});

test("resolveLateExpectedCollectionEmailRecipients honors test override", () => {
  const res = resolveLateExpectedCollectionEmailRecipients({
    LATE_EXPECTED_COLLECTION_EMAIL_TEST_TO: "test@example.com",
  });
  assert.equal(res.isTest, true);
  assert.deepEqual(res.to, ["test@example.com"]);
});

test("buildLateExpectedCollectionCustomerRows groups by customer, excludes last-8-day payers, and computes oldest invoice days + last visit", () => {
  const lateRows = [
    {
      customerCode: "1487",
      customerName: "Alyah Contracting",
      salesmanName: "Junaid",
      bmValue: 0,
      restValue: 18409.2,
      avgDays: 60,
      invoiceDate: "2026-09-09",
      approxPayDate: "2026-11-08",
      lastReceiptDate: "2026-09-15",
    },
    {
      customerCode: "1487",
      customerName: "Alyah Contracting",
      salesmanName: "Junaid",
      bmValue: 0,
      restValue: 12847.8,
      avgDays: 60,
      invoiceDate: "2026-09-19",
      approxPayDate: "2026-11-18",
      lastReceiptDate: "2026-09-15",
    },
    {
      customerCode: "1171C",
      customerName: "Larsen & Toubro",
      salesmanName: "Asrar Ahmed",
      bmValue: 20732.52,
      restValue: 3416.67,
      avgDays: 90,
      invoiceDate: "2026-07-26",
      approxPayDate: "2026-10-24",
      lastReceiptDate: "2026-12-06", // within 8 days of 2026-12-09 → excluded
    },
  ];

  const lastVisitByCode = new Map([["1487", "2026-11-03"]]);
  const summary = buildLateExpectedCollectionCustomerRows(lateRows, {
    asOf: "2026-12-09",
    paidWithinDays: 8,
    lastVisitByCode,
  });

  assert.equal(summary.customers.length, 1);
  assert.equal(summary.excludedRecentPayersCount, 1);
  assert.equal(summary.excludedRecentPayersSar, 24149.19);
  assert.equal(summary.totalInvoices, 2);
  assert.equal(summary.totalLateSar, 31257);

  const row = summary.customers[0];
  assert.equal(row.customerCode, "1487");
  assert.equal(row.invCount, 2);
  assert.equal(row.oldestInvoiceDate, "2026-09-09");
  assert.equal(row.oldestInvoiceDays, 91);
  assert.equal(row.lastVisitDate, "2026-11-03");
});

test("buildLateExpectedCollectionEmail includes subject, intro, colorful table, and total row", () => {
  const email = buildLateExpectedCollectionEmail({
    reportDate: "2026-12-09",
    customers: [
      {
        customerCode: "1487",
        customerName: "Alyah Contracting",
        salesmanName: "Junaid",
        invCount: 2,
        lateSar: 31257,
        avgDays: 60,
        oldestInvoiceDate: "2026-09-09",
        oldestInvoiceDays: 91,
        earliestExpectedPayDate: "2026-11-08",
        lastPaymentDate: "2026-09-15",
        lastVisitDate: "2026-11-03",
      },
    ],
    excludedRecentPayersCount: 29,
    excludedRecentPayersSar: 155301.42,
    totalInvoices: 2,
    totalLateSar: 31257,
  });

  assert.match(email.subject, /Customers with the most probability of getting the collection/);
  assert.match(email.html, /#0f4c5c/);
  assert.match(email.html, /Alyah Contracting/);
  assert.match(email.html, /2026-11-03/);
  assert.match(email.text, /1487 Alyah Contracting/);
});
