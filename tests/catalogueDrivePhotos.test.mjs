import test from "node:test";
import assert from "node:assert/strict";
import {
  catalogueDriveItemCode,
  driveFileMarker,
  driveFileNeedsDownload,
  folderNeedsDriveCatchUp,
  driveRevisionChanged,
  isRecentDriveLabel,
  orderCatalogueDriveFolders,
  parseDriveFileMarker,
  parseDriveFolderListing,
  parseDriveModifiedLabel,
  parseDriveSyncState,
  shouldOpenDriveFolder,
} from "../app/lib/catalogueDrivePhotos.js";

const now = new Date("2026-10-20T09:07:00.000Z");

const listing = `
<div class="flip-entry" id="entry-1qaz8H9sxMK1WsQ5lYIfQHKKg1-donLYM" role="link">
  <a href="https://drive.google.com/drive/folders/1qaz8H9sxMK1WsQ5lYIfQHKKg1-donLYM">
    <div class="flip-entry-title">A003467 - BABY OIL 200ML</div>
  </a>
  <div class="flip-entry-last-modified"><div>12:53&#8239;am</div></div>
</div>
<div class="flip-entry" id="entry-1Do-YrP8WXSQ0aPbDLtXHdkGF5ROVveWF" role="link">
  <a href="https://drive.google.com/drive/folders/1Do-YrP8WXSQ0aPbDLtXHdkGF5ROVveWF">
    <div class="flip-entry-title">Old</div>
  </a>
  <div class="flip-entry-last-modified"><div>Oct 16</div></div>
</div>
<div class="flip-entry" id="entry-1XOy0246YAumO-WZrdF8aIbh85OQJc20p" role="link">
  <a href="https://drive.google.com/file/d/1XOy0246YAumO-WZrdF8aIbh85OQJc20p/view">
    <div class="flip-entry-title">017A1482.JPG</div>
  </a>
  <div class="flip-entry-last-modified"><div>1:00 am</div></div>
</div>
<div class="flip-entry" id="entry-1mLTxXKPvf2hFEZM4a6TXS2UXu6yIBuKl" role="link">
  <a href="https://drive.google.com/file/d/1mLTxXKPvf2hFEZM4a6TXS2UXu6yIBuKl/view">
    <div class="flip-entry-title">017A1483.JPG</div>
  </a>
  <div class="flip-entry-last-modified"><div>Oct 12</div></div>
</div>
`;

test("reads Drive folder names, ids, and dates", () => {
  const entries = parseDriveFolderListing(listing);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0], {
    id: "1qaz8H9sxMK1WsQ5lYIfQHKKg1-donLYM",
    name: "A003467 - BABY OIL 200ML",
    modified: "12:53 am",
    kind: "folder",
  });
  assert.equal(entries[2].kind, "file");
  assert.equal(catalogueDriveItemCode(entries[0].name), "A003467");
  assert.equal(catalogueDriveItemCode(entries[1].name), "");
});

test("reads LP and slash catalogue codes from Drive folder names", () => {
  assert.equal(catalogueDriveItemCode("LP00688 - Detergent Powder Super hero (Blue) 10kg Bag"), "LP00688");
  assert.equal(catalogueDriveItemCode("LP00656_3PCS PP LUGGAGE BAG"), "LP00656");
  assert.equal(catalogueDriveItemCode("lp00466 PHOTOCOPY PAPER"), "LP00466");
  assert.equal(catalogueDriveItemCode("A005215/1 - Slash SKU"), "A005215/1");
  assert.equal(catalogueDriveItemCode("ITEMCOUNT - sheet total"), "");
  assert.equal(catalogueDriveItemCode("Old"), "");
});

test("opens folders with no catalogue photo and recent Drive changes", () => {
  const babyOil = { id: "baby", itemCode: "A003467", modified: "12:53 am" };
  const older = { id: "old-item", itemCode: "A003453", modified: "Oct 16" };
  assert.equal(shouldOpenDriveFolder(babyOil, { photoCount: 0, now }), true);
  assert.equal(shouldOpenDriveFolder(older, { photoCount: 4, now }), false);
  assert.equal(shouldOpenDriveFolder(older, { photoCount: 4, savedLabel: "Oct 16", now }), false);
  assert.equal(shouldOpenDriveFolder(older, { photoCount: 4, savedLabel: "Oct 15", now }), true);
  assert.equal(shouldOpenDriveFolder({ itemCode: "", modified: "Oct 20" }, { photoCount: 0, now }), false);
  assert.equal(shouldOpenDriveFolder(older, { photoCount: 1, resume: true, now }), true);
});

test("imports folders with no photo before folders that already have one", () => {
  const folders = [
    { id: "old-full", itemCode: "A003100", modified: "Oct 16" },
    { id: "new-empty", itemCode: "A006284", modified: "5:19 am" },
    { id: "old-empty", itemCode: "A004100", modified: "Oct 12" },
    { id: "stopped", itemCode: "A005968", modified: "Nov 4" },
  ];
  const counts = { "old-full": 2, "new-empty": 0, "old-empty": 0, stopped: 1 };
  const ordered = orderCatalogueDriveFolders(folders, {
    now,
    pendingIds: new Set(["stopped"]),
    photoCountFor: (folder) => counts[folder.id],
  });
  assert.deepEqual(ordered.map((folder) => folder.id), ["stopped", "new-empty", "old-empty", "old-full"]);
});

test("keeps an unfinished folder id for the next Drive check", () => {
  const state = parseDriveSyncState(JSON.stringify({
    importGeneration: 3,
    pendingFolderIds: ["folder-1", "folder-1", ""],
    folders: { "folder-2": "Nov 4" },
  }));
  assert.equal(state.importGeneration, 3);
  assert.deepEqual(state.pendingFolderIds, ["folder-1"]);
  assert.equal(state.folders["folder-2"], "Nov 4");
});

test("downloads a new photo and skips an unchanged Drive file", () => {
  const fresh = { id: "file-new", name: "017A1482.JPG", modified: "1:00 am", kind: "file", stored: null };
  const old = { id: "file-old", name: "017A1483.JPG", modified: "Oct 12", kind: "file", stored: null };
  assert.equal(driveFileNeedsDownload(fresh, { photoCount: 0, now }), true);
  assert.equal(driveFileNeedsDownload(old, { photoCount: 3, now }), false);
  assert.equal(driveFileNeedsDownload(fresh, { photoCount: 3, now }), true);
  const marker = driveFileMarker("file-new", "1:00 am", parseDriveModifiedLabel("1:00 am", now).toISOString());
  const stored = parseDriveFileMarker(marker);
  assert.equal(driveFileNeedsDownload({ ...fresh, stored, modified: "1:00 am" }, { photoCount: 3, now }), false);
  assert.equal(driveRevisionChanged(stored, "Oct 20", now), false);
  assert.equal(driveRevisionChanged(stored, "11:00 am", now), true);
  assert.equal(isRecentDriveLabel("Oct 16", now), false);
});

test("an empty item keeps importing every older Drive image", () => {
  const older = { id: "old-file", name: "017A1483.JPG", modified: "Oct 12", kind: "file", stored: null };
  assert.equal(driveFileNeedsDownload(older, { photoCount: 0, now }), true);
  assert.equal(driveFileNeedsDownload(older, { photoCount: 1, now }), false);
  assert.equal(driveFileNeedsDownload(older, { photoCount: 1, fillMissing: true, now }), true);
  const stored = parseDriveFileMarker(driveFileMarker("old-file", "Oct 12", "2026-10-12T00:00:00.000Z"));
  assert.equal(driveFileNeedsDownload({ ...older, stored, modified: "Oct 12" }, { photoCount: 1, fillMissing: true, now }), false);
  assert.equal(folderNeedsDriveCatchUp([]), false);
  assert.equal(folderNeedsDriveCatchUp([{ original_file_name: "A003467.jpg" }]), false);
  assert.equal(folderNeedsDriveCatchUp([{ original_file_name: driveFileMarker("file-1", "Oct 12", "2026-10-12T00:00:00.000Z") }]), true);
});
