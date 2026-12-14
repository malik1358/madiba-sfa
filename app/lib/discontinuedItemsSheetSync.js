import { parseCsvToRows } from "./pricePayload.js";
import {
  DISCONTINUED_SHEET_SOURCE,
  ITEM_MASTER_DISCONTINUE_SHEET_GID,
  ITEM_MASTER_DISCONTINUE_SHEET_ID,
  mergeDiscontinuedItemsFromSheet,
  parseDiscontinuedItemsFromItemMasterRows,
} from "./discontinuedItems.js";
import {
  loadDiscontinuedItemsMaster,
  saveDiscontinuedItemsMaster,
} from "./discontinuedItemsServer.js";

export function itemMasterDiscontinueSheetExportUrl({
  sheetId = ITEM_MASTER_DISCONTINUE_SHEET_ID,
  sheetGid = ITEM_MASTER_DISCONTINUE_SHEET_GID,
} = {}) {
  const id = String(sheetId || "").trim();
  const gid = String(sheetGid || "0").trim() || "0";
  if (!id) return "";
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}

export async function fetchItemMasterDiscontinueCsv({
  sheetId = ITEM_MASTER_DISCONTINUE_SHEET_ID,
  sheetGid = ITEM_MASTER_DISCONTINUE_SHEET_GID,
  fetchImpl = fetch,
} = {}) {
  const exportUrl = itemMasterDiscontinueSheetExportUrl({ sheetId, sheetGid });
  if (!exportUrl) throw new Error("Item master discontinue sheet id is missing.");

  const response = await fetchImpl(exportUrl, { cache: "no-store", redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Item master discontinue sheet request failed (${response.status}).`);
  }
  const text = await response.text();
  if (!text || /<!DOCTYPE html|<html/i.test(text.slice(0, 200))) {
    throw new Error("Item master discontinue sheet returned no CSV data.");
  }
  return text;
}

export async function syncDiscontinuedItemsFromItemMasterSheet(admin, {
  now = new Date(),
  sheetId = ITEM_MASTER_DISCONTINUE_SHEET_ID,
  sheetGid = ITEM_MASTER_DISCONTINUE_SHEET_GID,
  fetchImpl = fetch,
} = {}) {
  const csvText = await fetchItemMasterDiscontinueCsv({ sheetId, sheetGid, fetchImpl });
  const rows = parseCsvToRows(csvText);
  const sheetItems = parseDiscontinuedItemsFromItemMasterRows(rows, {
    now,
    source: DISCONTINUED_SHEET_SOURCE,
  });
  const current = await loadDiscontinuedItemsMaster(admin);
  const merged = mergeDiscontinuedItemsFromSheet(current.master, sheetItems, {
    now,
    source: DISCONTINUED_SHEET_SOURCE,
  });
  const saved = await saveDiscontinuedItemsMaster(admin, {
    version: merged.version,
    items: merged.items,
  });
  return {
    ...saved,
    summary: merged.summary,
    sheetId: String(sheetId || "").trim(),
    sheetGid: String(sheetGid || "").trim(),
    source: DISCONTINUED_SHEET_SOURCE,
  };
}
