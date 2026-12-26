import test from "node:test";
import assert from "node:assert/strict";
import {
  inStockUnpricedCatalogueReport,
  publishedCataloguePriceCodes,
} from "../app/lib/inStockUnpricedCatalogue.js";
import {
  buildInStockUnpricedCatalogueEmail,
  inStockUnpricedCatalogueEmailRecipients,
} from "../app/lib/inStockUnpricedCatalogueEmail.js";
import { runInStockUnpricedCatalogueEmailCycle } from "../app/lib/inStockUnpricedCatalogueEmailServer.js";

const stock = {
  stockDate: "2026-12-20",
  uploadedAt: "2026-12-20T18:00:00.000Z",
  active: true,
  byCity: {
    riyadh: { A006296: 12, A1001: 4, A2002: 8, LP00030: 3, ITEMCOUNT: 1, A009999: 2 },
    dammam: { A006296: 5, A1001: 1 },
    jeddah: { A006296: 1 },
  },
  units: { A006296: "CTN", A1001: "CTN" },
};

test("published catalogue prices include wholesale and retail city maps", () => {
  const codes = publishedCataloguePriceCodes({
    priceMap: { A1001: 10 },
    regionPriceMaps: { dammam: { A2002: "4.5" } },
    retailRegionPriceMaps: { jeddah: { A3003: 9 } },
  });
  assert.equal(codes.has("A1001"), true);
  assert.equal(codes.has("A2002"), true);
  assert.equal(codes.has("A3003"), true);
  assert.equal(codes.has("A006296"), false);
});

test("in-stock unpriced report lists catalogue items with KSA stock and no published price", () => {
  const report = inStockUnpricedCatalogueReport({
    master: [
      { item_code: "A006296", item_name: "MADIBA SUPER GLUE", category: "Stationery" },
      { item_code: "A1001", item_name: "Has price", category: "Stationery" },
      { item_code: "A2002", item_name: "Building timber", category: "Building Material" },
      { item_code: "LP00030", item_name: "Red Meranti", category: "Sundry" },
      { item_code: "A009999", item_name: "Old soap Do Not Use", category: "Body Care" },
    ],
    sheet: [],
    priceMap: { A1001: 10, A2002: 5 },
    eodStock: stock,
  });
  assert.equal(report.stockReady, true);
  assert.equal(report.summary.missing, 1);
  assert.equal(report.summary.pricedInStock, 1);
  assert.equal(report.summary.excludedBuilding, 2);
  assert.equal(report.summary.excludedNonProduct, 1);
  assert.deepEqual(report.rows, [{
    code: "A006296",
    name: "MADIBA SUPER GLUE",
    category: "Stationery",
    riyadhQty: 12,
    dammamQty: 5,
    jeddahQty: 1,
    countryQty: 18,
    unit: "CTN",
  }]);
});

test("a city-only wholesale or retail rate keeps the item off the unpriced list", () => {
  const report = inStockUnpricedCatalogueReport({
    master: [{ item_code: "A006296", item_name: "Glue", category: "Stationery" }],
    retailRegionPriceMaps: { riyadh: { A006296: 79 } },
    eodStock: {
      ...stock,
      byCity: { riyadh: { A006296: 2 }, dammam: {}, jeddah: {} },
    },
  });
  assert.equal(report.summary.missing, 0);
  assert.equal(report.summary.pricedInStock, 1);
});

test("discontinued in-stock items are excluded", () => {
  const report = inStockUnpricedCatalogueReport({
    master: [{ item_code: "A006296", item_name: "Glue", category: "Stationery" }],
    discontinuedCodes: ["A006296"],
    priceMap: { A1001: 10 },
    eodStock: {
      ...stock,
      byCity: { riyadh: { A006296: 2 }, dammam: {}, jeddah: {} },
    },
  });
  assert.equal(report.summary.missing, 0);
  assert.equal(report.summary.excludedDiscontinued, 1);
});

test("inactive EOD stock does not invent an unpriced list", () => {
  const report = inStockUnpricedCatalogueReport({
    master: [{ item_code: "A006296", item_name: "Glue", category: "Stationery" }],
    eodStock: { active: false },
  });
  assert.equal(report.stockReady, false);
  assert.deepEqual(report.rows, []);
});

test("in-stock unpriced email goes to Vinit, Swami, and Malik by default", () => {
  assert.deepEqual(inStockUnpricedCatalogueEmailRecipients({}), [
    "vinit.kulkarni@noorshukran.com",
    "swami@pinasz.com",
    "malik@pinasz.com",
  ]);
  assert.deepEqual(
    inStockUnpricedCatalogueEmailRecipients({ IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TO: "ops@example.com" }),
    ["ops@example.com"],
  );
});

test("in-stock unpriced email lists items and escapes names", () => {
  const email = buildInStockUnpricedCatalogueEmail({
    date: "2026-12-21",
    rows: [{
      code: "A006296",
      name: "Glue <3g>",
      category: "Stationery",
      riyadhQty: 12,
      dammamQty: 5,
      jeddahQty: 1,
      countryQty: 18,
      unit: "CTN",
    }],
    summary: { missing: 1, pricedInStock: 10, excludedBuilding: 2, excludedDiscontinued: 1, stockDate: "2026-12-20" },
  });
  assert.match(email.subject, /In-stock items without catalogue price - 2026-12-21 \(1\)/);
  assert.match(email.html, /#0f4c5c/);
  assert.match(email.html, /Glue &lt;3g&gt;/);
  assert.match(email.html, /18 CTN/);
  assert.match(email.html, />Total</);
  assert.match(email.text, /A006296 \| Glue <3g> \| Stationery \| 12 CTN \| 5 CTN \| 1 CTN \| 18 CTN/);
});

test("daily in-stock unpriced email sends once and skips a second claim", async () => {
  const env = { SMTP_HOST: "test.invalid", SMTP_FROM: "reports@example.com" };
  const report = {
    stockReady: true,
    priceReady: true,
    rows: [{
      code: "A006296",
      name: "Glue",
      category: "Stationery",
      riyadhQty: 12,
      dammamQty: 0,
      jeddahQty: 0,
      countryQty: 12,
      unit: "CTN",
    }],
    summary: { missing: 1, pricedInStock: 0, excludedBuilding: 0, excludedDiscontinued: 0, stockDate: "2026-12-20" },
    warnings: [],
  };
  const messages = [];
  const result = await runInStockUnpricedCatalogueEmailCycle({}, {
    now: new Date("2026-12-21T06:00:00Z"),
    env,
    claimSend: async () => ({ settingKey: "test", claim: "test" }),
    finishSend: async () => {},
    releaseSend: async () => {},
    loadReport: async () => report,
    send: async (message) => messages.push(message),
  });
  assert.equal(result.date, "2026-12-21");
  assert.equal(result.sentCount, 1);
  assert.equal(result.missing, 1);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].to, [
    "vinit.kulkarni@noorshukran.com",
    "swami@pinasz.com",
    "malik@pinasz.com",
  ]);

  const skipped = await runInStockUnpricedCatalogueEmailCycle({}, {
    now: new Date("2026-12-21T06:00:00Z"),
    env,
    claimSend: async () => null,
    loadReport: async () => report,
    send: async (message) => messages.push(message),
  });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, "already_claimed_or_sent");
  assert.equal(messages.length, 1);
});

test("daily in-stock unpriced email skips when EOD stock is not loaded", async () => {
  const released = [];
  const result = await runInStockUnpricedCatalogueEmailCycle({}, {
    now: new Date("2026-12-21T06:00:00Z"),
    env: { SMTP_HOST: "test.invalid", SMTP_FROM: "reports@example.com" },
    claimSend: async () => ({ settingKey: "test", claim: "test" }),
    finishSend: async () => {},
    releaseSend: async (_admin, claim) => released.push(claim),
    loadReport: async () => ({ stockReady: false, priceReady: true, rows: [], summary: { missing: 0 }, warnings: [] }),
    send: async () => {
      throw new Error("should not send");
    },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "eod_stock_not_ready");
  assert.equal(released.length, 1);
});
