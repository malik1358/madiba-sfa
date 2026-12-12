import test from "node:test";
import assert from "node:assert/strict";
import {
  missingCataloguePackingReport,
  resolveCataloguePackingText,
} from "../app/lib/missingCataloguePacking.js";
import {
  buildMissingCataloguePackingEmail,
  missingCataloguePackingEmailRecipients,
} from "../app/lib/missingCataloguePackingEmail.js";
import { runMissingCataloguePackingEmailCycle } from "../app/lib/missingCataloguePackingEmailServer.js";

test("resolveCataloguePackingText prefers sheet AM then stock-take sizes", () => {
  assert.equal(
    resolveCataloguePackingText({
      itemCode: "A1",
      packingByCode: { A1: "CTN OF 12 PACK OF 6 PC" },
      stockTakeByCode: { A1: { master_uom: "CTN", base_uom: "PCS", base_uom_pack_size: 24 } },
    }),
    "CTN OF 12 PACK OF 6 PC",
  );
  assert.equal(
    resolveCataloguePackingText({
      itemCode: "a1",
      packingByCode: {},
      stockTakeByCode: { A1: { master_uom: "CTN", base_uom: "PCS", base_uom_pack_size: 24 } },
    }),
    "24 PCS / CTN",
  );
  assert.equal(resolveCataloguePackingText({ itemCode: "A1" }), "");
});

test("missing packing report lists priced catalogue items without packing", () => {
  const report = missingCataloguePackingReport({
    master: [
      { item_code: "A006296", item_name: "MADIBA SUPER GLUE", category: "Stationery" },
      { item_code: "A1001", item_name: "Has packing", category: "Stationery" },
      { item_code: "A2002", item_name: "Building timber", category: "Building Material" },
      { item_code: "ITEMCOUNT", item_name: "Total", category: "Stationery" },
    ],
    sheet: [],
    priceMap: { A006296: 79, A1001: 10, A2002: 5, ITEMCOUNT: 1 },
    packingByCode: { A1001: "CTN OF 24 PCS" },
    masterUnits: { A006296: { masterUom: "Ctn of 48 PACK", baseUom: "PC", conv: 1152 } },
  });
  assert.equal(report.summary.missing, 1);
  assert.equal(report.summary.withPacking, 1);
  assert.equal(report.summary.excludedBuilding, 1);
  assert.deepEqual(report.rows, [{
    code: "A006296",
    name: "MADIBA SUPER GLUE",
    category: "Stationery",
    tallyMasterUnit: "Ctn of 48 PACK",
    tallyConv: 1152,
  }]);
});

test("missing packing email goes to Malik by default", () => {
  assert.deepEqual(missingCataloguePackingEmailRecipients({}), ["malik@pinasz.com"]);
  assert.deepEqual(
    missingCataloguePackingEmailRecipients({ MISSING_CATALOGUE_PACKING_EMAIL_TO: "ops@example.com" }),
    ["ops@example.com"],
  );
});

test("missing packing email lists items and escapes names", () => {
  const email = buildMissingCataloguePackingEmail({
    date: "2026-12-12",
    rows: [{
      code: "A006296",
      name: "Glue <3g>",
      category: "Stationery",
      tallyMasterUnit: "Ctn of 48 PACK",
      tallyConv: 1152,
    }],
    summary: { missing: 1, withPacking: 10, excludedBuilding: 2 },
  });
  assert.match(email.subject, /Missing catalogue packing - 2026-12-12 \(1\)/);
  assert.match(email.html, /#0f4c5c/);
  assert.match(email.html, /Glue &lt;3g&gt;/);
  assert.match(email.html, /Ctn of 48 PACK \(×1152\)/);
  assert.match(email.html, />Total</);
  assert.match(email.text, /A006296 \| Glue <3g> \| Stationery \| Ctn of 48 PACK \(x1152\)/);
});

test("daily missing packing email sends once and skips a second claim", async () => {
  const env = { SMTP_HOST: "test.invalid", SMTP_FROM: "reports@example.com" };
  const report = {
    rows: [{ code: "A006296", name: "Glue", category: "Stationery", tallyMasterUnit: "", tallyConv: null }],
    summary: { missing: 1, withPacking: 0, excludedBuilding: 0 },
    warnings: [],
  };
  const messages = [];
  const result = await runMissingCataloguePackingEmailCycle({}, {
    now: new Date("2026-12-12T06:00:00Z"),
    env,
    claimSend: async () => ({ settingKey: "test", claim: "test" }),
    finishSend: async () => {},
    releaseSend: async () => {},
    loadReport: async () => report,
    send: async (message) => messages.push(message),
  });
  assert.equal(result.date, "2026-12-12");
  assert.equal(result.sentCount, 1);
  assert.equal(result.missing, 1);
  assert.equal(messages.length, 1);

  const skipped = await runMissingCataloguePackingEmailCycle({}, {
    now: new Date("2026-12-12T06:00:00Z"),
    env,
    claimSend: async () => null,
    loadReport: async () => report,
    send: async (message) => messages.push(message),
  });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, "already_claimed_or_sent");
  assert.equal(messages.length, 1);
});
