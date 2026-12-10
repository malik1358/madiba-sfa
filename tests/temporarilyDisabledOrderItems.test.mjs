import test from "node:test";
import assert from "node:assert/strict";
import {
  TEMPORARILY_DISABLED_ORDER_ITEMS,
  isTemporarilyDisabledOrderItem,
  getTemporarilyDisabledOrderItemRule,
  filterOutTemporarilyDisabledOrderItems,
} from "../app/lib/temporarilyDisabledOrderItems.js";
import { isVisibleCatalogueItem } from "../app/lib/productCatalogue.js";

const TARGET_CODES = ["A003468", "A003470", "A006736", "A006709", "A006839", "A006735"];

test("all 6 out-of-stock items are disabled from 2026-12-10 through 2027-01-10 (KSA)", () => {
  assert.equal(TEMPORARILY_DISABLED_ORDER_ITEMS.length, 6);

  for (const code of TARGET_CODES) {
    assert.equal(isTemporarilyDisabledOrderItem(code, "2026-12-09"), false, `${code} before start`);
    assert.equal(isTemporarilyDisabledOrderItem(code, "2026-12-10"), true, `${code} on start date`);
    assert.equal(isTemporarilyDisabledOrderItem(`  ${code.toLowerCase()} `, "2026-12-25"), true, `${code} mid-window lowercase`);
    assert.equal(isTemporarilyDisabledOrderItem(code, "2027-01-10"), true, `${code} on end date`);
    assert.equal(isTemporarilyDisabledOrderItem(code, "2027-01-11"), false, `${code} after end date`);

    const rule = getTemporarilyDisabledOrderItemRule(code, "2026-12-10");
    assert.ok(rule);
    assert.equal(rule.itemCode, code);
  }

  assert.equal(isTemporarilyDisabledOrderItem("A003944", "2026-12-10"), false);
});

test("filterOutTemporarilyDisabledOrderItems removes only disabled items during window", () => {
  const items = [
    { item_code: "A003468", item_name: "Item 1" },
    { item_code: "A003944", item_name: "Normal Item" },
    { item_code: "A006735", item_name: "Item 6" },
  ];

  const during = filterOutTemporarilyDisabledOrderItems(items, "2026-12-15");
  assert.deepEqual(during.map((i) => i.item_code), ["A003944"]);

  const after = filterOutTemporarilyDisabledOrderItems(items, "2027-01-11");
  assert.deepEqual(after.map((i) => i.item_code), ["A003468", "A003944", "A006735"]);
});

test("isVisibleCatalogueItem hides temporarily disabled items during window and restores after", () => {
  assert.equal(isVisibleCatalogueItem({ item_code: "A003468" }, 25, "2026-12-10"), false);
  assert.equal(isVisibleCatalogueItem({ item_code: "A006839" }, 40, "2027-01-10"), false);
  assert.equal(isVisibleCatalogueItem({ item_code: "A003468" }, 25, "2027-01-11"), true);
  assert.equal(isVisibleCatalogueItem({ item_code: "A003944" }, 25, "2026-12-10"), true);
});
