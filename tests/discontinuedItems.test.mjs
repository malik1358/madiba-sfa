import assert from "node:assert/strict";
import { test } from "node:test";
import {
  discontinuedItemCodeSet,
  isDiscontinuedItemCode,
  normalizeDiscontinuedItemsMaster,
  removeDiscontinuedItem,
  upsertDiscontinuedItem,
} from "../app/lib/discontinuedItems.js";

test("normalize keeps active unique codes only", () => {
  const master = normalizeDiscontinuedItemsMaster({
    items: [
      { itemCode: "lp00688", itemName: "Super Hero Blue", reason: "EOL" },
      { item_code: "LP00688", item_name: "Duplicate", active: true },
      { itemCode: "B8841", itemName: "Kitchen", active: false },
      { itemCode: "", itemName: "blank" },
    ],
  });
  assert.equal(master.items.length, 1);
  assert.equal(master.items[0].itemCode, "LP00688");
  assert.equal(master.items[0].itemName, "Duplicate");
  assert.equal(master.items[0].reason, "");
});

test("upsert and remove maintain the master", () => {
  let master = upsertDiscontinuedItem({}, {
    itemCode: "LP00689",
    itemName: "Super Hero Green",
    reason: "No longer continued",
  }, { now: new Date("2026-12-14T10:00:00+03:00") });
  assert.equal(master.items.length, 1);
  assert.equal(master.items[0].itemCode, "LP00689");
  assert.equal(master.items[0].reason, "No longer continued");
  assert.ok(master.items[0].discontinuedAt);

  master = upsertDiscontinuedItem(master, {
    itemCode: "LP00688",
    itemName: "Super Hero Blue",
  }, { now: new Date("2026-12-14T11:00:00+03:00") });
  assert.equal(master.items.length, 2);

  const codes = discontinuedItemCodeSet(master);
  assert.equal(codes.has("LP00688"), true);
  assert.equal(isDiscontinuedItemCode("lp00689", codes), true);

  master = removeDiscontinuedItem(master, "LP00689");
  assert.equal(master.items.length, 1);
  assert.equal(master.items[0].itemCode, "LP00688");
  assert.equal(isDiscontinuedItemCode("LP00689", master), false);
});
