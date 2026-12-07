import test from "node:test";
import assert from "node:assert/strict";

import {
  filterMultiSelectOptions,
  isMultiSelectActive,
  multiSelectButtonLabel,
  multiSelectMatches,
  normalizeMultiSelectOptions,
  normalizeMultiSelectValues,
  parseMultiSelectParam,
  serializeMultiSelectParam,
  toggleMultiSelectValue,
  toggleVisibleMultiSelectValues,
} from "../app/lib/multiSelect.js";

test("normalizeMultiSelectValues drops blanks, ALL sentinels and duplicates", () => {
  assert.deepEqual(normalizeMultiSelectValues(["A", " B ", "", "ALL", "all", "A"]), ["A", "B"]);
  assert.deepEqual(normalizeMultiSelectValues("ALL"), []);
  assert.deepEqual(normalizeMultiSelectValues("S01"), ["S01"]);
  assert.deepEqual(normalizeMultiSelectValues(null), []);
  assert.equal(isMultiSelectActive([]), false);
  assert.equal(isMultiSelectActive(["X"]), true);
});

test("multiSelectMatches treats empty selection as all", () => {
  assert.equal(multiSelectMatches([], "anything"), true);
  assert.equal(multiSelectMatches(["A", "B"], "B"), true);
  assert.equal(multiSelectMatches(["A", "B"], "C"), false);
  assert.equal(multiSelectMatches(["s01"], "S01"), false);
  assert.equal(multiSelectMatches(["s01"], "S01", { caseInsensitive: true }), true);
});

test("toggle helpers add and remove values", () => {
  assert.deepEqual(toggleMultiSelectValue([], "A"), ["A"]);
  assert.deepEqual(toggleMultiSelectValue(["A", "B"], "A"), ["B"]);
  assert.deepEqual(toggleVisibleMultiSelectValues(["A"], ["B", "C"]), ["A", "B", "C"]);
  assert.deepEqual(toggleVisibleMultiSelectValues(["A", "B", "C"], ["B", "C"]), ["A"]);
});

test("options normalize strings and objects, and search by label or value", () => {
  const options = normalizeMultiSelectOptions(["Riyadh", { value: "S01", label: "Parvez" }, "Riyadh", ""]);
  assert.deepEqual(options, [
    { value: "Riyadh", label: "Riyadh" },
    { value: "S01", label: "Parvez" },
  ]);
  assert.deepEqual(filterMultiSelectOptions(options, "parv").map((option) => option.value), ["S01"]);
  assert.deepEqual(filterMultiSelectOptions(options, "s01").map((option) => option.value), ["S01"]);
});

test("button label shows All, the single label, or a count", () => {
  const options = [{ value: "S01", label: "Parvez" }, { value: "S02", label: "Junaid" }];
  assert.equal(multiSelectButtonLabel([], options, { allLabel: "All salesmen" }), "All salesmen");
  assert.equal(multiSelectButtonLabel(["S02"], options), "Junaid");
  assert.equal(multiSelectButtonLabel(["S01", "S02"], options), "2 selected");
});

test("query param round trip", () => {
  assert.equal(serializeMultiSelectParam(["A", "B"]), "A,B");
  assert.equal(serializeMultiSelectParam([]), "");
  assert.deepEqual(parseMultiSelectParam("A,B"), ["A", "B"]);
  assert.deepEqual(parseMultiSelectParam(""), []);
  assert.deepEqual(parseMultiSelectParam(null), []);
  assert.deepEqual(parseMultiSelectParam(["A,B", "C"]), ["A", "B", "C"]);
});
