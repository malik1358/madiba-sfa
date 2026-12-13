import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLocalRepeatOrderReport,
  isLocalRepeatOrderCandidate,
  localRepeatNeedsReorder,
  localRepeatSuggestedQty,
  resolveLocalRepeatAverageMonthly,
} from "../app/lib/localRepeatOrder.js";
import {
  buildLocalRepeatOrderEmail,
  localRepeatOrderEmailCc,
  localRepeatOrderEmailRecipients,
} from "../app/lib/localRepeatOrderEmail.js";

test("local candidates are non-A0 and exclude building material", () => {
  assert.equal(isLocalRepeatOrderCandidate({
    itemCode: "LP1024",
    itemName: "Tissue Soft Pack",
    category: "Tissue",
  }), true);
  assert.equal(isLocalRepeatOrderCandidate({
    itemCode: "A004101",
    itemName: "Import item",
    category: "Fragrance",
  }), false);
  assert.equal(isLocalRepeatOrderCandidate({
    itemCode: "TIMBER-X",
    itemName: "Meranti Board 18mm",
    category: "Building Material",
  }), false);
  assert.equal(isLocalRepeatOrderCandidate({
    itemCode: "NON FOOD DIVISION",
    itemName: "NON FOOD DIVISION",
  }), false);
});

test("average monthly takes the highest of velocity markers and 12m peak", () => {
  const fromVelocity = resolveLocalRepeatAverageMonthly({
    qty7: 48,
    qty15: 90,
    qty30: 160,
    peakMonth12m: 100,
  });
  assert.equal(fromVelocity.marker7, 192);
  assert.equal(fromVelocity.marker15, 180);
  assert.equal(fromVelocity.marker30, 160);
  assert.equal(fromVelocity.averageMonthly, 192);
  assert.equal(fromVelocity.averageSource, "7d_x4");

  const fromPeak = resolveLocalRepeatAverageMonthly({
    qty7: 48,
    qty15: 90,
    qty30: 160,
    peakMonth12m: 210,
  });
  assert.equal(fromPeak.averageMonthly, 210);
  assert.equal(fromPeak.averageSource, "12m_peak_month");
});

test("reorder when stock is below one month of average", () => {
  assert.equal(localRepeatNeedsReorder(95, 210), true);
  assert.equal(localRepeatSuggestedQty(95, 210), 115);
  assert.equal(localRepeatNeedsReorder(110, 95), false);
  assert.equal(localRepeatSuggestedQty(110, 95), 0);
  assert.equal(localRepeatNeedsReorder(0, 0), false);
});

test("report lists only local non-BM items that need reorder by default", () => {
  const report = buildLocalRepeatOrderReport({
    now: new Date("2026-12-13T10:00:00+03:00"),
    stockDate: "2026-12-12",
    stockRows: [
      {
        itemCode: "LP1024",
        itemName: "Tissue Soft Pack 200s",
        category: "Tissue",
        cities: { riyadh: { qty: 50 }, dammam: { qty: 30 }, jeddah: { qty: 15 }, store: { qty: 0 } },
      },
      {
        itemCode: "B8841",
        itemName: "Kitchen Roll Twin",
        category: "Tissue",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 20 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "A004101",
        itemName: "Import SKU",
        category: "Fragrance",
        cities: { riyadh: { qty: 1 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "TIMBER-X",
        itemName: "Meranti Board 18mm",
        category: "Building Material",
        cities: { riyadh: { qty: 2 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      // LP1024: 7d=48 → ×4=192; peak month higher at 210
      ...Array.from({ length: 48 }, () => ({
        item_code: "LP1024",
        item_name: "Tissue Soft Pack 200s",
        category: "Tissue",
        quantity: 1,
        sales_amount: 10,
        transaction_date: "2026-12-10",
        voucher_type: "RIYADH CASH",
      })),
      ...Array.from({ length: 210 }, () => ({
        item_code: "LP1024",
        item_name: "Tissue Soft Pack 200s",
        category: "Tissue",
        quantity: 1,
        sales_amount: 10,
        transaction_date: "2026-06-15",
        voucher_type: "RIYADH CASH",
      })),
      // B8841 covered: 30d=70, stock 110 ≥ max markers
      ...Array.from({ length: 70 }, () => ({
        item_code: "B8841",
        item_name: "Kitchen Roll Twin",
        category: "Tissue",
        quantity: 1,
        sales_amount: 8,
        transaction_date: "2026-12-01",
        voucher_type: "RIYADH CASH",
      })),
      // BM must never appear
      ...Array.from({ length: 80 }, () => ({
        item_code: "TIMBER-X",
        item_name: "Meranti Board 18mm",
        category: "Building Material",
        quantity: 1,
        sales_amount: 50,
        transaction_date: "2026-12-05",
        voucher_type: "RIYADH CASH",
      })),
    ],
  });

  assert.equal(report.summary.reorderCount, 1);
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].itemCode, "LP1024");
  assert.equal(report.rows[0].stockQty, 95);
  assert.equal(report.rows[0].averageMonthly, 210);
  assert.equal(report.rows[0].averageSource, "12m_peak_month");
  assert.equal(report.rows[0].suggestedQty, 115);
  assert.equal(report.rows[0].needsReorder, true);

  const withOk = buildLocalRepeatOrderReport({
    now: new Date("2026-12-13T10:00:00+03:00"),
    includeOk: true,
    stockRows: [
      {
        itemCode: "LP1024",
        itemName: "Tissue Soft Pack 200s",
        category: "Tissue",
        cities: { riyadh: { qty: 50 }, dammam: { qty: 30 }, jeddah: { qty: 15 }, store: { qty: 0 } },
      },
      {
        itemCode: "B8841",
        itemName: "Kitchen Roll Twin",
        category: "Tissue",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 20 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      ...Array.from({ length: 48 }, () => ({
        item_code: "LP1024",
        item_name: "Tissue Soft Pack 200s",
        category: "Tissue",
        quantity: 1,
        sales_amount: 10,
        transaction_date: "2026-12-10",
        voucher_type: "RIYADH CASH",
      })),
      ...Array.from({ length: 210 }, () => ({
        item_code: "LP1024",
        item_name: "Tissue Soft Pack 200s",
        category: "Tissue",
        quantity: 1,
        sales_amount: 10,
        transaction_date: "2026-06-15",
        voucher_type: "RIYADH CASH",
      })),
      ...Array.from({ length: 70 }, () => ({
        item_code: "B8841",
        item_name: "Kitchen Roll Twin",
        category: "Tissue",
        quantity: 1,
        sales_amount: 8,
        transaction_date: "2026-12-01",
        voucher_type: "RIYADH CASH",
      })),
    ],
  });
  const covered = withOk.rows.find((row) => row.itemCode === "B8841");
  assert.ok(covered);
  assert.equal(covered.needsReorder, false);
  assert.equal(covered.stockQty, 220);
});

test("daily email recipients and body only when reorder lines exist", () => {
  const to = localRepeatOrderEmailRecipients({});
  assert.ok(to.includes("malik@pinasz.com"));
  const cc = localRepeatOrderEmailCc({}, to);
  assert.ok(cc.includes("fazlur.rahiman@noorshukran.com"));
  assert.equal(localRepeatOrderEmailCc({ LOCAL_REPEAT_ORDER_EMAIL_TEST_TO: "me@example.com" }, to).length, 0);

  const message = buildLocalRepeatOrderEmail({
    date: "2026-12-13",
    stockDate: "2026-12-12",
    summary: { reorderCount: 1, suggestedQtyTotal: 115 },
    rows: [{
      itemCode: "LP1024",
      itemName: "Tissue Soft Pack 200s",
      category: "Tissue",
      averageMonthly: 210,
      averageSource: "12m_peak_month",
      stockQty: 95,
      coverMonths: 0.45,
      suggestedQty: 115,
      needsReorder: true,
    }],
    reportUrl: "https://madiba-sfa.vercel.app/management/local-repeat-order",
  });
  assert.match(message.subject, /Local repeat order - 2026-12-13 \(1\)/);
  assert.match(message.html, /LP1024/);
  assert.match(message.html, /#0f4c5c/);
  assert.match(message.text, /Suggest qty/);
});
