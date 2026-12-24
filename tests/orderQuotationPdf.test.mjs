import test from "node:test";
import assert from "node:assert/strict";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { buildOrderPdfSnapshotFromSavedOrder, createOrderPdfDocument } from "../app/lib/orderPdfDocument.js";

async function pdfText(doc) {
  const data = new Uint8Array(doc.output("arraybuffer"));
  const pdf = await getDocument({ data, disableWorker: true, isEvalSupported: false }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(" "));
  }
  return pages.join(" ").normalize("NFKC").replace(/\s+/g, " ").trim();
}

test("quotation PDF uses the official Noor Shukran letterhead in English and Arabic", async () => {
  const snapshot = buildOrderPdfSnapshotFromSavedOrder({
    order: {
      id: 2079,
      order_number: "BE50",
      status: "SUBMITTED",
      customer_code: "PROSPECT-2079",
      customer_name: "Uncle Asami Trading Company",
      salesman_code: "BELAL",
      salesman_name: "BELAL",
      updated_at: "2026-12-23T15:04:00.000Z",
    },
    lines: [{
      item_code: "A004555",
      item_name: "PHOTOCOPY PAPER OMNIA A4 80GSM 500SHEE/PCK , 5PCK/BOX",
      quantity: 100,
      rate: 62.3,
      line_value: 5793.9,
    }],
    history: [{
      action: "SUBMITTED_ORDER",
      paymentType: "cash",
      pricingRegion: "riyadh",
      pricingType: "wholesale",
      changedAt: "2026-12-23T15:04:00.000Z",
    }],
    creditApprovalRemark: "Credit control: Approval not required.",
  });

  const doc = await createOrderPdfDocument({
    ...snapshot,
    documentKind: "quotation",
    quotationValidUntil: "2026-12-27",
    quotationWorkingDays: 3,
    paymentType: "cash",
    pricingRegion: "riyadh",
    pricingType: "wholesale",
  });
  const text = await pdfText(doc);

  assert.match(text, /Noor Shukran Trading Company/);
  assert.equal(text.includes("شركة نور شكران للتجارة"), true);
  assert.match(text, /ABU AMROU AL AWZAI/);
  assert.match(text, /VAT No\. : 312618815600003/);
  assert.equal(text.includes("الرقم الضريبي"), true);
  assert.match(text, /QUOTATION/);
  assert.equal(text.includes("عرض سعر"), true);
  assert.match(text, /Quotation No\. BE50/);
  assert.equal(text.includes("رقم العرض"), true);
  assert.match(text, /Uncle Asami Trading Company/);
  assert.match(text, /A004555/);
  assert.equal(text.includes("MADIBA SFA"), false);
  assert.equal(text.includes("Build:"), false);
  assert.equal(text.includes("Outstanding Details"), false);
  assert.match(text, /Note: Item rates are exclusive of VAT/);
  assert.equal(text.includes("ملاحظة"), true);
});
