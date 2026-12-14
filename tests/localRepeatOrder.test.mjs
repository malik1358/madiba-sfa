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
  assert.equal(isLocalRepeatOrderCandidate({
    itemCode: "LP00688",
    itemName: "Super Hero",
    category: "Detergent",
    discontinuedCodes: new Set(["LP00688"]),
  }), false);
});

test("discontinued codes are excluded from the city-wise report", () => {
  const base = {
    now: new Date("2026-12-13T10:00:00+03:00"),
    stockRows: [{
      itemCode: "LP00688",
      itemName: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
      category: "Detergent",
      cities: { riyadh: { qty: 0 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 0 } },
    }],
    saleRows: Array.from({ length: 40 }, () => ({
      item_code: "LP00688",
      item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
      category: "Detergent",
      quantity: 1,
      sales_amount: 40,
      transaction_date: "2026-12-10",
      voucher_type: "RIYADH CASH SALES",
    })),
  };
  const open = buildLocalRepeatOrderReport(base);
  assert.ok(open.rows.some((row) => row.itemCode === "LP00688"));

  const closed = buildLocalRepeatOrderReport({
    ...base,
    discontinuedCodes: new Set(["LP00688"]),
  });
  assert.equal(closed.rows.some((row) => row.itemCode === "LP00688"), false);
  assert.equal(closed.summary.reorderCount, 0);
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

test("city-wise report: Dammam stock does not hide a Riyadh shortfall", () => {
  const report = buildLocalRepeatOrderReport({
    now: new Date("2026-12-13T10:00:00+03:00"),
    stockDate: "2026-12-12",
    stockRows: [
      {
        itemCode: "LP00688",
        itemName: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        // Countrywide looks fine because Dammam has 200, but Riyadh warehouse is empty.
        cities: { riyadh: { qty: 0 }, dammam: { qty: 200 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "B8841",
        itemName: "Kitchen Roll Twin",
        category: "Tissue",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 20 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      // Riyadh sales for Super Hero — creates Riyadh average demand.
      ...Array.from({ length: 40 }, () => ({
        item_code: "LP00688",
        item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        quantity: 1,
        sales_amount: 40,
        transaction_date: "2026-12-10",
        voucher_type: "RIYADH CASH SALES",
      })),
      ...Array.from({ length: 120 }, () => ({
        item_code: "LP00688",
        item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        quantity: 1,
        sales_amount: 40,
        transaction_date: "2026-06-15",
        voucher_type: "RIYADH W/S CREDIT",
      })),
      // Dammam also sold, but stock there is high.
      ...Array.from({ length: 20 }, () => ({
        item_code: "LP00688",
        item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        quantity: 1,
        sales_amount: 40,
        transaction_date: "2026-12-08",
        voucher_type: "DAMMAM CASH SALES",
      })),
      // Covered Riyadh item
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

  const riyadhSuper = report.rows.find((row) => row.itemCode === "LP00688" && row.city === "riyadh");
  const dammamSuper = report.rows.find((row) => row.itemCode === "LP00688" && row.city === "dammam");

  assert.ok(riyadhSuper, "Riyadh Super Hero must appear when Riyadh stock is short");
  assert.equal(riyadhSuper.qty7, 40);
  assert.equal(riyadhSuper.marker7, 160);
  assert.equal(riyadhSuper.peakMonth12m, 120);
  assert.equal(riyadhSuper.averageMonthly, 160);
  assert.equal(riyadhSuper.averageSource, "7d_x4");
  assert.equal(riyadhSuper.stockQty, 0);
  assert.equal(riyadhSuper.needsReorder, true);
  assert.equal(riyadhSuper.suggestedQty, 160);

  // Dammam has sales 20 → ×4 = 80, stock 200 → covered → hidden by default
  assert.equal(dammamSuper, undefined);
  assert.equal(report.byCity.riyadh.summary.reorderCount >= 1, true);
  assert.equal(report.summary.byCity.riyadh.reorderCount >= 1, true);

  const withOk = buildLocalRepeatOrderReport({
    now: new Date("2026-12-13T10:00:00+03:00"),
    includeOk: true,
    stockRows: [
      {
        itemCode: "LP00688",
        itemName: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        cities: { riyadh: { qty: 0 }, dammam: { qty: 200 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
      {
        itemCode: "B8841",
        itemName: "Kitchen Roll Twin",
        category: "Tissue",
        cities: { riyadh: { qty: 200 }, dammam: { qty: 20 }, jeddah: { qty: 0 }, store: { qty: 0 } },
      },
    ],
    saleRows: [
      ...Array.from({ length: 40 }, () => ({
        item_code: "LP00688",
        item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        quantity: 1,
        sales_amount: 40,
        transaction_date: "2026-12-10",
        voucher_type: "RIYADH CASH SALES",
      })),
      ...Array.from({ length: 20 }, () => ({
        item_code: "LP00688",
        item_name: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
        category: "Detergent",
        quantity: 1,
        sales_amount: 40,
        transaction_date: "2026-12-08",
        voucher_type: "DAMMAM CASH SALES",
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

  const dammamOk = withOk.rows.find((row) => row.itemCode === "LP00688" && row.city === "dammam");
  assert.ok(dammamOk);
  assert.equal(dammamOk.needsReorder, false);
  assert.equal(dammamOk.stockQty, 200);
  assert.equal(dammamOk.averageMonthly, 80);

  const riyadhKitchen = withOk.rows.find((row) => row.itemCode === "B8841" && row.city === "riyadh");
  assert.ok(riyadhKitchen);
  assert.equal(riyadhKitchen.needsReorder, false);
  assert.equal(riyadhKitchen.stockQty, 200);
});

test("Riyadh stock folds Store/Dukan into the Riyadh city total", () => {
  const report = buildLocalRepeatOrderReport({
    now: new Date("2026-12-13T10:00:00+03:00"),
    includeOk: true,
    stockRows: [{
      itemCode: "LP00689",
      itemName: "DETERGENT POWDER SUPER HERO (GREEN) 10KG BAG",
      category: "Detergent",
      cities: { riyadh: { qty: 10 }, dammam: { qty: 0 }, jeddah: { qty: 0 }, store: { qty: 5 } },
    }],
    saleRows: [{
      item_code: "LP00689",
      item_name: "DETERGENT POWDER SUPER HERO (GREEN) 10KG BAG",
      category: "Detergent",
      quantity: 3,
      sales_amount: 90,
      transaction_date: "2026-12-10",
      voucher_type: "RIYADH CASH",
    }],
  });
  const row = report.rows.find((entry) => entry.itemCode === "LP00689" && entry.city === "riyadh");
  assert.ok(row);
  assert.equal(row.stockQty, 15);
  assert.equal(row.warehouseQty, 10);
  assert.equal(row.storeQty, 5);
});

test("daily email recipients and body include city columns", () => {
  const to = localRepeatOrderEmailRecipients({});
  assert.ok(to.includes("malik@pinasz.com"));
  const cc = localRepeatOrderEmailCc({}, to);
  assert.ok(cc.includes("fazlur.rahiman@noorshukran.com"));
  assert.equal(localRepeatOrderEmailCc({ LOCAL_REPEAT_ORDER_EMAIL_TEST_TO: "me@example.com" }, to).length, 0);

  const message = buildLocalRepeatOrderEmail({
    date: "2026-12-13",
    stockDate: "2026-12-12",
    summary: {
      reorderCount: 1,
      suggestedQtyTotal: 160,
      byCity: { riyadh: { reorderCount: 1 }, dammam: { reorderCount: 0 }, jeddah: { reorderCount: 0 } },
    },
    rows: [{
      city: "riyadh",
      cityLabel: "Riyadh",
      itemCode: "LP00688",
      itemName: "DETERGENT POWDER SUPER HERO (BLUE) 10KG BAG",
      category: "Detergent",
      qty7: 40,
      qty15: 40,
      qty30: 40,
      peakMonth12m: 120,
      averageMonthly: 160,
      averageSource: "7d_x4",
      stockQty: 0,
      coverMonths: 0,
      suggestedQty: 160,
      needsReorder: true,
    }],
    reportUrl: "https://madiba-sfa.vercel.app/management/local-repeat-order",
  });
  assert.match(message.subject, /Local repeat order - 2026-12-13 \(1\)/);
  assert.match(message.html, /Riyadh/);
  assert.match(message.html, /LP00688/);
  assert.match(message.html, /#0f4c5c/);
  assert.match(message.text, /City/);
});
