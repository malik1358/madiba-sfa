import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInvoiceUploadTimingReport,
  formatUploadGapDuration,
  parseInvoiceUploadTimingDate,
  resolveInvoiceUploadTimingWindow,
  summarizeUploadGapMs,
} from "../app/lib/invoiceUploadTiming.js";

test("parseInvoiceUploadTimingDate defaults to KSA today and validates", () => {
  const now = new Date("2026-12-12T10:00:00.000Z");
  assert.equal(parseInvoiceUploadTimingDate("", now), "2026-12-12");
  assert.equal(parseInvoiceUploadTimingDate("2026-11-01", now), "2026-11-01");
  assert.throws(() => parseInvoiceUploadTimingDate("12-12-2026", now), /Invalid report date/);
});

test("resolveInvoiceUploadTimingWindow caps asOf at now for today", () => {
  const now = new Date("2026-12-12T12:30:00.000Z");
  const window = resolveInvoiceUploadTimingWindow({ date: "2026-12-12", now });
  assert.equal(window.ksaDate, "2026-12-12");
  assert.equal(window.asOfMs, now.getTime());
  assert.ok(window.sinceMs < window.asOfMs);
});

test("formatUploadGapDuration and summarizeUploadGapMs", () => {
  assert.equal(formatUploadGapDuration(90_000), "1m 30s");
  assert.equal(formatUploadGapDuration(null), "-");
  const summary = summarizeUploadGapMs([60_000, 120_000, 180_000]);
  assert.equal(summary.gapCount, 3);
  assert.equal(summary.avgGap, "2m 0s");
  assert.equal(summary.medianGap, "2m 0s");
  assert.equal(summary.minGap, "1m 0s");
  assert.equal(summary.maxGap, "3m 0s");
});

test("buildInvoiceUploadTimingReport groups uploads by user with gaps", () => {
  const window = resolveInvoiceUploadTimingWindow({
    date: "2026-12-12",
    now: new Date("2026-12-12T20:00:00.000Z"),
  });

  const uploads = [
    {
      orderId: "101",
      uploadedBy: "u-jenil",
      uploadedAtIso: "2026-12-12T06:00:00.000Z",
      uploadedMs: Date.parse("2026-12-12T06:00:00.000Z"),
      meta: {
        invoiceUploadedAt: "2026-12-12T06:00:00.000Z",
        invoiceUploadedBy: "u-jenil",
        invoiceBuildSeconds: 3600,
        invoiceFilePath: "101/x-DC-0001.pdf",
        originalFileName: "DC-0001.pdf",
        invoiceAmountExclVat: 120.5,
      },
    },
    {
      orderId: "102",
      uploadedBy: "u-jenil",
      uploadedAtIso: "2026-12-12T06:05:00.000Z",
      uploadedMs: Date.parse("2026-12-12T06:05:00.000Z"),
      meta: {
        invoiceUploadedAt: "2026-12-12T06:05:00.000Z",
        invoiceUploadedBy: "u-jenil",
        invoiceBuildSeconds: 900,
        invoiceFilePath: "102/x-DC-0002.pdf",
        originalFileName: "DC-0002.pdf",
        invoiceAmountExclVat: 50,
      },
    },
    {
      orderId: "201",
      uploadedBy: "u-shreyans",
      uploadedAtIso: "2026-12-12T07:00:00.000Z",
      uploadedMs: Date.parse("2026-12-12T07:00:00.000Z"),
      meta: {
        invoiceUploadedAt: "2026-12-12T07:00:00.000Z",
        invoiceUploadedBy: "u-shreyans",
        invoiceBuildSeconds: 120,
        invoiceFilePath: "201/x-DC-0099.pdf",
        originalFileName: "DC-0099.pdf",
      },
    },
  ];

  const report = buildInvoiceUploadTimingReport({
    uploads,
    window,
    profilesById: new Map([
      ["u-jenil", { id: "u-jenil", salesman_name: "Jenil", salesman_code: "IV001", role: "invoice-maker" }],
      ["u-shreyans", { id: "u-shreyans", salesman_name: "Shreyans", salesman_code: "IV002", role: "invoice-maker" }],
    ]),
    ordersById: new Map([
      ["101", { id: "101", order_number: "MOI01", customer_code: "1001", customer_name: "Alpha", salesman_name: "Ali", created_at: "2026-12-12T05:00:00.000Z" }],
      ["102", { id: "102", order_number: "MOI02", customer_code: "1002", customer_name: "Beta", salesman_name: "Sara", created_at: "2026-12-12T05:50:00.000Z" }],
      ["201", { id: "201", order_number: "MOI03", customer_code: "1003", customer_name: "Gamma", salesman_name: "Omar", created_at: "2026-12-12T06:58:00.000Z" }],
    ]),
  });

  assert.equal(report.summary.uploadCount, 3);
  assert.equal(report.summary.uploaderCount, 2);
  assert.equal(report.people.length, 2);

  const jenil = report.people.find((person) => person.uploaderName === "Jenil");
  assert.equal(jenil.uploadCount, 2);
  assert.equal(jenil.gapCount, 1);
  assert.equal(jenil.avgGap, "5m 0s");
  assert.equal(jenil.avgTimeToMake, "37m 30s");

  const jenilRows = report.rows.filter((row) => row.uploaderName === "Jenil");
  assert.equal(jenilRows[0].gapFromPrevious, "-");
  assert.equal(jenilRows[1].gapFromPrevious, "5m 0s");
  assert.equal(jenilRows[0].invoiceFileNumber, "DC-0001");
  assert.equal(jenilRows[0].orderNumber, "MOI01");
  assert.equal(jenilRows[0].timeToMake, "1h 0m 0s");
});

test("buildInvoiceUploadTimingReport ignores uploads outside the KSA day window", () => {
  const window = resolveInvoiceUploadTimingWindow({
    date: "2026-12-12",
    now: new Date("2026-12-12T20:00:00.000Z"),
  });
  const report = buildInvoiceUploadTimingReport({
    uploads: [{
      orderId: "999",
      uploadedBy: "u1",
      uploadedAtIso: "2026-12-11T20:00:00.000Z",
      uploadedMs: Date.parse("2026-12-11T20:00:00.000Z"),
      meta: { invoiceUploadedAt: "2026-12-11T20:00:00.000Z", invoiceUploadedBy: "u1", invoiceFilePath: "x.pdf" },
    }],
    window,
    profilesById: new Map([["u1", { id: "u1", salesman_name: "User" }]]),
    ordersById: new Map([["999", { id: "999", order_number: "X1" }]]),
  });
  assert.equal(report.summary.uploadCount, 0);
  assert.equal(report.rows.length, 0);
});
