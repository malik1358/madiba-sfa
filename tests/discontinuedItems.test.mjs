import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DISCONTINUED_SHEET_SOURCE,
  discontinuedItemCodeSet,
  isDiscontinuedItemCode,
  mergeDiscontinuedItemsFromSheet,
  normalizeDiscontinuedItemsMaster,
  parseDiscontinuedItemsFromItemMasterRows,
  removeDiscontinuedItem,
  upsertDiscontinuedItem,
} from "../app/lib/discontinuedItems.js";
import { parseCsvToRows } from "../app/lib/pricePayload.js";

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

test("item master CSV Discontinue=Yes parses unique article codes", () => {
  const csv = [
    "Main Group,Sub Group,Category,Article No,Article Name,Discontinue",
    "Electronics,Electronics,Chest Freeze,A003281,A003281_MADIBA CHEST FREEZER 198 LTR,Yes",
    "Electronics,Electronics,Chest Freeze,A003281,A003281_MADIBA CHEST FREEZER Do Not Use,Yes",
    "Electronics,Electronics,Chest Freeze,A003291,A003291_MADIBA CHEST FREEZER 98 LTR,Yes",
    "Cosmetic,Body Care,Jelly,A003451,A003451_MADIBA PURE PETROLIUM JELLY,",
  ].join("\n");
  const items = parseDiscontinuedItemsFromItemMasterRows(parseCsvToRows(csv), {
    now: new Date("2026-12-14T20:00:00+03:00"),
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].itemCode, "A003281");
  assert.match(items[0].itemName, /198 LTR/i);
  assert.equal(items[0].discontinuedBy, DISCONTINUED_SHEET_SOURCE);
  assert.equal(items[1].itemCode, "A003291");
});

test("sheet merge keeps manual rows and refreshes sheet Yes set", () => {
  const current = normalizeDiscontinuedItemsMaster({
    items: [
      {
        itemCode: "LP9999",
        itemName: "Manual local",
        reason: "Discontinued from Repeat Order (Local)",
        discontinuedBy: "user-1",
      },
      {
        itemCode: "A003000",
        itemName: "Old sheet item",
        reason: "Item master sheet Discontinue=Yes",
        discontinuedBy: DISCONTINUED_SHEET_SOURCE,
      },
    ],
  });
  const sheetItems = parseDiscontinuedItemsFromItemMasterRows(parseCsvToRows([
    "Article No,Article Name,Discontinue",
    "A003281,Chest Freezer 198,Yes",
    "A003291,Chest Freezer 98,Yes",
  ].join("\n")));
  const merged = mergeDiscontinuedItemsFromSheet(current, sheetItems, {
    now: new Date("2026-12-14T20:00:00+03:00"),
  });
  assert.equal(merged.items.some((row) => row.itemCode === "LP9999"), true);
  assert.equal(merged.items.some((row) => row.itemCode === "A003281"), true);
  assert.equal(merged.items.some((row) => row.itemCode === "A003291"), true);
  assert.equal(merged.items.some((row) => row.itemCode === "A003000"), false);
  assert.equal(merged.summary.sheetYesCount, 2);
  assert.equal(merged.summary.removedSheetCount, 1);
});
