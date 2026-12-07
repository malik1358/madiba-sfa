import test from "node:test";
import assert from "node:assert/strict";

import {
  claimUnsavedEntry,
  createEntryEditTracker,
  fieldIsDirty,
  hasOpenUnsavedEntry,
  isEditableControl,
  resetUnsavedEntryClaimsForTests,
} from "../app/lib/unsavedEntryGuard.js";

test("editable controls include text fields and skip submit buttons", () => {
  assert.equal(isEditableControl({ tagName: "INPUT", type: "text" }), true);
  assert.equal(isEditableControl({ tagName: "INPUT", type: "number" }), true);
  assert.equal(isEditableControl({ tagName: "TEXTAREA" }), true);
  assert.equal(isEditableControl({ tagName: "SELECT" }), true);
  assert.equal(isEditableControl({ tagName: "INPUT", type: "submit" }), false);
  assert.equal(isEditableControl({ tagName: "BUTTON" }), false);
});

test("fieldIsDirty compares current values to the original defaults", () => {
  assert.equal(fieldIsDirty({ type: "text", value: "Ahmad", defaultValue: "" }), true);
  assert.equal(fieldIsDirty({ type: "text", value: "", defaultValue: "" }), false);
  assert.equal(fieldIsDirty({ type: "checkbox", checked: true, defaultChecked: false }), true);
  assert.equal(fieldIsDirty({ type: "file", files: { length: 1 } }), true);
  assert.equal(fieldIsDirty({ type: "hidden", value: "x", defaultValue: "" }), false);
});

test("claimed entry work blocks a build reload until it is released", () => {
  resetUnsavedEntryClaimsForTests();
  assert.equal(hasOpenUnsavedEntry(null), false);

  const release = claimUnsavedEntry();
  assert.equal(hasOpenUnsavedEntry(null), true);

  release();
  assert.equal(hasOpenUnsavedEntry(null), false);
});

test("an open entry marker defers reload even without typed values", () => {
  resetUnsavedEntryClaimsForTests();
  const root = {
    querySelector(selector) {
      return selector === '[data-entry-form="open"]' ? {} : null;
    },
    querySelectorAll() {
      return [];
    },
    activeElement: null,
  };
  assert.equal(hasOpenUnsavedEntry(root), true);
});

function fakeControl({ value = "", inEntryForm = true, filter = false } = {}) {
  return {
    tagName: "INPUT",
    type: "text",
    value,
    defaultValue: value,
    isConnected: true,
    closest(selector) {
      if (selector.includes(".moduleExcelColumnFilter")) return filter ? {} : null;
      return inEntryForm ? {} : null;
    },
  };
}

test("typed entry-form values defer reload until saved (reset) or closed", () => {
  resetUnsavedEntryClaimsForTests();
  const tracker = createEntryEditTracker();
  const field = fakeControl();

  tracker.noteFocus(field);
  field.value = "Customer note";
  tracker.noteEdit(field);
  assert.equal(hasOpenUnsavedEntry(null, tracker), true);

  field.value = "";
  assert.equal(hasOpenUnsavedEntry(null, tracker), false, "form reset after save");

  field.value = "again";
  tracker.noteEdit(field);
  assert.equal(hasOpenUnsavedEntry(null, tracker), true);
  field.isConnected = false;
  assert.equal(hasOpenUnsavedEntry(null, tracker), false, "form closed");
});

test("filters and controls outside entry forms do not block reload", () => {
  resetUnsavedEntryClaimsForTests();
  const tracker = createEntryEditTracker();
  const search = fakeControl({ inEntryForm: false });
  const columnFilter = fakeControl({ filter: true });

  for (const field of [search, columnFilter]) {
    tracker.noteFocus(field);
    field.value = "abc";
    tracker.noteEdit(field);
  }
  assert.equal(hasOpenUnsavedEntry(null, tracker), false);
});

test("no open form allows an immediate reload", () => {
  resetUnsavedEntryClaimsForTests();
  const root = {
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    activeElement: { tagName: "BODY" },
  };
  assert.equal(hasOpenUnsavedEntry(root), false);
});
