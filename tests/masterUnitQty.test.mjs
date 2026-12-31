import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMasterUnitConvMap,
  buildOrderUnitOptions,
  catalogueBaseUnitRate,
  catalogueOrderUnitOptions,
  cataloguePackingUnits,
  formatItemQtyMasterDisplay,
  formatMasterStockQty,
  isRetiredTallyItemName,
  itemQtyMasterNumber,
  mergePackingMasterUnitConvMap,
  orderQtyInUnit,
  orderQtyToMaster,
  orderBaseUnitRate,
  orderRateInUnit,
  parsePackingMasterConv,
  pickOrderUnit,
  stepOrderQtyInUnit,
  canonicalizeMasterUnitOrientation,
  toMasterStockQty,
  unitsMatch,
} from "../app/lib/masterUnitQty.js";
import {
  buildEodStockAvailability,
  countryEodStockDisplayQty,
  formatEodStockAvailableLabel,
} from "../app/lib/eodStock.js";

test("unitsMatch treats carton aliases as equal", () => {
  assert.equal(unitsMatch("Ctn", "CTN"), true);
  assert.equal(unitsMatch("Ctn", "carton"), true);
  assert.equal(unitsMatch("RM", "Ctn"), false);
});

test("canonicalizeMasterUnitOrientation flips inverted RIM/Ctn pairs", () => {
  assert.deepEqual(
    canonicalizeMasterUnitOrientation({ masterUom: "RIM", baseUom: "Ctn", conv: 5 }),
    { masterUom: "Ctn", baseUom: "RIM", conv: 5 },
  );
  assert.deepEqual(
    canonicalizeMasterUnitOrientation({ masterUom: "Ctn", baseUom: "RM", conv: 5 }),
    { masterUom: "Ctn", baseUom: "RM", conv: 5 },
  );
});

test("toMasterStockQty converts base stock to master with 0 decimals", () => {
  const result = toMasterStockQty(1000, {
    stockUnit: "RM",
    baseUom: "RM",
    masterUom: "Ctn",
    conv: 5,
  });
  assert.equal(result.qty, 200);
  assert.equal(result.unit, "Ctn");
  assert.equal(result.converted, true);
  assert.equal(formatMasterStockQty(result.qty, result.unit), "200 Ctn");
});

test("toMasterStockQty does not divide when stock unit is already master", () => {
  const result = toMasterStockQty(40, {
    stockUnit: "CTN",
    baseUom: "RM",
    masterUom: "Ctn",
    conv: 5,
  });
  assert.equal(result.qty, 40);
  assert.equal(result.converted, false);
});

test("buildMasterUnitConvMap prefers multi-unit conversion rows", () => {
  const map = buildMasterUnitConvMap([
    {
      tally_item_code: "A000057",
      tally_base_uom: "Ctn",
      tally_alt_uom: null,
      tally_master_unit_conv: 1,
    },
    {
      tally_item_code: "A000057",
      google_article_no: "A000057",
      tally_base_uom: "RM",
      tally_alt_uom: "Ctn",
      tally_master_unit_conv: 5,
    },
  ]);
  assert.equal(map.A000057.conv, 5);
  assert.equal(map.A000057.masterUom, "Ctn");
});

test("buildMasterUnitConvMap canonicalizes inverted paper RIM/Ctn rows", () => {
  const map = buildMasterUnitConvMap([
    {
      tally_item_code: "A003234",
      tally_alt_uom: "RIM",
      tally_base_uom: "Ctn",
      tally_master_unit_conv: 5,
    },
  ]);
  assert.equal(map.A003234.masterUom, "Ctn");
  assert.equal(map.A003234.baseUom, "RIM");
  assert.equal(map.A003234.conv, 5);
});

test("isRetiredTallyItemName catches Do Not Use variants and backtick prefixes", () => {
  assert.equal(isRetiredTallyItemName("A004416_WET BABY WIPES, FRAGRANCE: JOHNSON, 60 PIECES / PACKET X Do Not Usee"), true);
  assert.equal(isRetiredTallyItemName("A004090_MADIBA A5 SC NOTE BOOK 80SHEET 4do Not Ise"), true);
  assert.equal(isRetiredTallyItemName("`A003600_MADIBA BEAUTY CREAM ALOEVERA"), true);
  assert.equal(isRetiredTallyItemName("A004416_WET BABY WIPES FRAGRANCED 60 PIECES / PACKET X 24 PACKET / WHITE CARTON (BW-60-MD)"), false);
});

test("buildMasterUnitConvMap ignores retired Do Not Use / backtick rows when an active row exists", () => {
  const map = buildMasterUnitConvMap([
    {
      tally_item_code: "A004416",
      google_article_no: "A004416",
      tally_item_name: "A004416_WET BABY WIPES, FRAGRANCE: JOHNSON, 60 PIECES / PACKET X Do Not Usee",
      tally_base_uom: "Pcs",
      tally_alt_uom: "Ctn",
      tally_master_unit_conv: 1440,
    },
    {
      tally_item_code: "A004416",
      google_article_no: "A004416",
      tally_item_name: "A004416_WET BABY WIPES FRAGRANCED 60 PIECES / PACKET X 24 PACKET / WHITE CARTON (BW-60-MD)",
      tally_base_uom: "PKT",
      tally_alt_uom: "Ctn",
      tally_master_unit_conv: 24,
    },
    {
      tally_item_code: "A003600",
      tally_item_name: "`A003600_MADIBA BEAUTY CREAM ALOEVERA - Do Not Use",
      tally_base_uom: "Ctn",
      tally_alt_uom: "Pckt of 6 Pcs",
      tally_master_unit_conv: 288,
    },
    {
      tally_item_code: "A003600",
      tally_item_name: "A003600_MADIBA BEAUTY CREAM ALOEVERA - 200 ML 6PCS X 8PACK",
      tally_base_uom: "PC",
      tally_alt_uom: "Ctn of 8 PACK",
      tally_master_unit_conv: 48,
    },
    {
      tally_item_code: "A009999",
      tally_item_name: "A009999_SINGLE UNIT ACTIVE ITEM",
      tally_base_uom: "Ctn",
      tally_alt_uom: null,
      tally_master_unit_conv: 1,
    },
    {
      tally_item_code: "A009999",
      tally_item_name: "A009999_OLD DUPLICATE DO NOT USE",
      tally_base_uom: "Pcs",
      tally_alt_uom: "Ctn",
      tally_master_unit_conv: 24,
    },
    {
      tally_item_code: "A009998",
      tally_item_name: "A009998_ONLY RETIRED ROW DO NOT USE",
      tally_base_uom: "Pcs",
      tally_alt_uom: "Ctn",
      tally_master_unit_conv: 12,
    },
  ]);

  assert.equal(map.A004416.conv, 24);
  assert.equal(map.A004416.masterUom, "Ctn");
  assert.equal(map.A004416.baseUom, "PKT");
  assert.equal(map.A003600.conv, 48);
  assert.equal(map.A003600.masterUom, "Ctn of 8 PACK");
  assert.equal(map.A009999, undefined);
  assert.equal(map.A009998.conv, 12);

  const availability = buildEodStockAvailability({
    stockDate: "2026-12-31",
    uploadedAt: "2026-12-31T09:00:00.000Z",
    rows: [{
      itemCode: "A004416",
      itemName: "WET BABY WIPES",
      unit: "",
      cities: {
        riyadh: { qty: 19903, value: 0 },
        store: { qty: 40, value: 0 },
        dammam: { qty: 0, value: 0 },
        jeddah: { qty: 0, value: 0 },
      },
    }],
  }, { masterUnits: map });

  assert.equal(countryEodStockDisplayQty(availability, "A004416"), 831);
  assert.equal(
    formatEodStockAvailableLabel(19943, "en", null, availability, "A004416", Date.parse("2026-12-31T10:00:00.000Z")),
    "Available: 831 Ctn · R:831 D:0 J:0",
  );
});

test("parsePackingMasterConv reads CTN OF N Pack OF M PC", () => {
  assert.deepEqual(parsePackingMasterConv("CTN OF 12 Pack OF 6 PC"), {
    masterUom: "Ctn",
    baseUom: "Pcs",
    conv: 72,
  });
  assert.deepEqual(parsePackingMasterConv("CTN OF 3 PACK OF 24 BAG"), {
    masterUom: "Ctn",
    baseUom: "Bag",
    conv: 72,
  });
  assert.deepEqual(parsePackingMasterConv("CTN OF 40 BOX"), { masterUom: "Ctn", baseUom: "Box", conv: 40 });
  assert.deepEqual(parsePackingMasterConv("CTN OF 24 PCS"), { masterUom: "Ctn", baseUom: "Pcs", conv: 24 });
  assert.deepEqual(parsePackingMasterConv("CTN OF 12"), { masterUom: "Ctn", baseUom: "", conv: 12 });
  const boxRate = orderBaseUnitRate(257, { A005202: parsePackingMasterConv("CTN OF 40 BOX") }, "A005202");
  assert.equal(boxRate.label, "Box");
  assert.equal(Math.round(boxRate.rate * 100) / 100, 6.43);
  const merged = mergePackingMasterUnitConvMap(
    { A000057: { masterUom: "Ctn", baseUom: "RM", conv: 5 } },
    { A006789: "CTN OF 12 Pack OF 6 PC" },
  );
  assert.equal(merged.A000057.conv, 5);
  assert.equal(merged.A006789.conv, 72);
  assert.equal(merged.A006789.masterUom, "Ctn");
  const promoted = mergePackingMasterUnitConvMap(
    { A003601: { masterUom: "Pckt of 6 Pcs", baseUom: "Pcs", conv: 6 } },
    { A003601: "CTN OF 8 PACK OF 6 PC" },
  );
  assert.equal(promoted.A003601.masterUom, "Ctn");
  assert.equal(promoted.A003601.conv, 48);
});

test("formatItemQtyMasterDisplay converts sales qty and keeps sign", () => {
  const map = { A006789: { masterUom: "Ctn", baseUom: "Pcs", conv: 72 } };
  assert.equal(formatItemQtyMasterDisplay(3672, "A006789", map), "51 Ctn");
  assert.equal(formatItemQtyMasterDisplay(-144, "A006789", map), "-2 Ctn");
  assert.equal(itemQtyMasterNumber(3672, "A006789", map), 51);
  assert.equal(formatItemQtyMasterDisplay(10, "MISSING", map), "10");
});

test("applyMasterUnitQtyFields converts named qty columns", async () => {
  const { applyMasterUnitQtyFields } = await import("../app/lib/masterUnitQty.js");
  const map = { A006789: { masterUom: "Ctn", baseUom: "Pcs", conv: 72 } };
  const row = applyMasterUnitQtyFields(
    { itemCode: "A006789", quantity: 720, expectedQty: 144 },
    map,
    { fields: ["quantity", "expectedQty"] },
  );
  assert.equal(row.quantity, 10);
  assert.equal(row.expectedQty, 2);
  assert.equal(row.qtyUnit, "Ctn");
});

test("Available label shows master unit when conversion map is present", () => {
  const availability = buildEodStockAvailability({
    stockDate: "2026-11-13",
    uploadedAt: "2026-11-13T10:00:00.000Z",
    rows: [{
      itemCode: "A000057",
      itemName: "PAPERLINE",
      unit: "RM",
      cities: {
        riyadh: { qty: 800, value: 0 },
        dammam: { qty: 200, value: 0 },
        jeddah: { qty: 0, value: 0 },
      },
    }],
  }, {
    masterUnits: {
      A000057: { masterUom: "Ctn", baseUom: "RM", conv: 5 },
    },
  });

  assert.equal(countryEodStockDisplayQty(availability, "A000057"), 200);
  assert.equal(
    formatEodStockAvailableLabel(1000, "en", null, availability, "A000057", Date.parse("2026-11-13T12:00:00.000Z")),
    "Available: 200 Ctn · R:160 D:40 J:0",
  );
});

test("buildOrderUnitOptions lists master unit first, base unit second", () => {
  const units = { A000057: { masterUom: "Ctn", baseUom: "Pcs", conv: 12 } };
  const options = buildOrderUnitOptions(units, "a000057");
  assert.deepEqual(options, [
    { key: "master", label: "Ctn", perMaster: 1 },
    { key: "base", label: "Pcs", perMaster: 12 },
  ]);
  assert.deepEqual(buildOrderUnitOptions(units, "ZZ999"), []);
  assert.deepEqual(buildOrderUnitOptions({ X: { masterUom: "Ctn", baseUom: "Pcs", conv: 1 } }, "X"), []);
});

test("pickOrderUnit defaults to master and honours the chosen key", () => {
  const options = buildOrderUnitOptions({ A1: { masterUom: "Ctn", baseUom: "Pcs", conv: 12 } }, "A1");
  assert.equal(pickOrderUnit(options).key, "master");
  assert.equal(pickOrderUnit(options, "base").key, "base");
  assert.equal(pickOrderUnit(options, "bogus").key, "master");
  assert.equal(pickOrderUnit([], "base"), null);
});

test("pcs entry round-trips through master-unit storage and keeps pricing exact", () => {
  const stored = orderQtyToMaster(5, 12);
  assert.equal(orderQtyInUnit(stored, 12), 5);
  assert.equal(Math.round(stored * 60 * 100) / 100, 25);
  assert.equal(orderRateInUnit(60, 12), 5);
  assert.equal(orderRateInUnit(60, 1), 60);
  assert.equal(orderQtyToMaster("", 12), 0);
  assert.equal(orderQtyToMaster(-3, 12), 0);
});

test("orderBaseUnitRate divides the carton rate by pieces per master", () => {
  const units = { A1: { masterUom: "Ctn", baseUom: "Pcs", conv: 10 } };
  assert.deepEqual(orderBaseUnitRate(100, units, "A1"), {
    rate: 10,
    label: "Pcs",
    perMaster: 10,
  });
  assert.equal(orderBaseUnitRate(100, units, "MISSING"), null);
  assert.equal(orderBaseUnitRate(100, { A1: { masterUom: "Ctn", baseUom: "Pcs", conv: 1 } }, "A1"), null);
  assert.equal(orderBaseUnitRate(Number.NaN, units, "A1"), null);
});

test("catalogue piece rate and unit selector require packing text", () => {
  const units = { A006296: { masterUom: "Ctn of 48 PACK", baseUom: "PC", conv: 1152 } };
  assert.equal(catalogueBaseUnitRate(79, units, "A006296", ""), null);
  assert.equal(catalogueBaseUnitRate(79, units, "A006296", "   "), null);
  assert.deepEqual(catalogueOrderUnitOptions(units, "A006296", ""), []);
  const withPacking = catalogueBaseUnitRate(79, units, "A006296", "CTN OF 48 PACK OF 24 PC");
  assert.equal(withPacking.label, "Pcs");
  assert.equal(Math.round(withPacking.rate * 100) / 100, 0.07);
  assert.equal(catalogueOrderUnitOptions(units, "A006296", "CTN OF 48 PACK OF 24 PC").length, 2);
});

test("catalogue unit price follows packing when Tally conversion disagrees", () => {
  const units = { A005968: { masterUom: "BOX of 12 Pcs", baseUom: "Ctn", conv: 864 } };
  const packing = "CTN OF 6 PACK OF 12 PC";
  assert.deepEqual(cataloguePackingUnits(packing), {
    masterUom: "Ctn",
    baseUom: "Pcs",
    conv: 72,
  });
  const piece = catalogueBaseUnitRate(341, units, "A005968", packing);
  assert.equal(piece.label, "Pcs");
  assert.equal(Math.round(piece.rate * 100) / 100, 4.74);
  assert.deepEqual(catalogueOrderUnitOptions(units, "A005968", packing), [
    { key: "master", label: "Ctn", perMaster: 1 },
    { key: "base", label: "Pcs", perMaster: 72 },
  ]);
  const packet = catalogueBaseUnitRate(47, { A004417: { masterUom: "Ctn", baseUom: "Pcs", conv: 2880 } }, "A004417", "CTN OF 24 PKT");
  assert.equal(packet.label, "Pack");
  assert.equal(Math.round(packet.rate * 100) / 100, 1.96);
});

test("stepOrderQtyInUnit steps by one selected unit and floors at zero", () => {
  const onePc = stepOrderQtyInUnit(0, 12, 1);
  assert.equal(orderQtyInUnit(onePc, 12), 1);
  assert.equal(stepOrderQtyInUnit(onePc, 12, -1), 0);
  assert.equal(stepOrderQtyInUnit(0, 12, -1), 0);
  assert.equal(stepOrderQtyInUnit(2, 1, 1), 3);
  assert.equal(stepOrderQtyInUnit(2, 1, -1), 1);
});
