import test from "node:test";
import assert from "node:assert/strict";
import {
  cellMatchesColumnFilter,
  columnFiltersAreActive,
  isSortableHeaderCell,
  rowTextsMatchColumnFilters,
  sortTableRowGroups,
  shouldShowTableRowGroup,
  syncStackedHeaderSticky,
  syncTableFooterTotalsFromVisibleRows,
  tableHasCustomHeaderFilters,
  textMatchesColumnFilter,
} from "../app/lib/tableColumnFilter.js";
import { buildExcelFilterState } from "../app/lib/excelColumnFilter.js";

test("column filters match case-insensitively and ignore extra spaces", () => {
  assert.equal(textMatchesColumnFilter("Parvez Khan", "parvez"), true);
  assert.equal(textMatchesColumnFilter("Daily Visit", "  VISIT "), true);
  assert.equal(textMatchesColumnFilter("Junaid", "parvez"), false);
  assert.equal(textMatchesColumnFilter("Anything", ""), true);
});

test("column filters support ! prefix for does-not-contain", () => {
  assert.equal(textMatchesColumnFilter("1054C Legal", "!Legal"), false);
  assert.equal(textMatchesColumnFilter("1136C", "!Legal"), true);
  assert.equal(textMatchesColumnFilter("1054C Legal", "!  legal "), false);
  assert.equal(textMatchesColumnFilter("Anything", "!"), true);
});

test("row texts honor each column filter independently", () => {
  const row = ["C-100", "Al Madina", "Parvez", "120.50"];
  assert.equal(rowTextsMatchColumnFilters(row, ["c-1", "madina", "", "120"]), true);
  assert.equal(rowTextsMatchColumnFilters(row, ["c-1", "madina", "zia", ""]), false);
  assert.equal(rowTextsMatchColumnFilters(row, ["", "", "", ""]), true);
  assert.equal(columnFiltersAreActive(["", "  "]), false);
});

test("excel multi-select column filters match selected values and exclude-contains", () => {
  const george = buildExcelFilterState({ selected: ["GEORGE", "BELAL"] });
  const excludeLegal = buildExcelFilterState({ excludeContains: "Legal" });
  assert.equal(cellMatchesColumnFilter("GEORGE", george), true);
  assert.equal(cellMatchesColumnFilter("Parvez", george), false);
  assert.equal(cellMatchesColumnFilter("1054C Legal", excludeLegal), false);
  assert.equal(cellMatchesColumnFilter("1136C", excludeLegal), true);
  assert.equal(columnFiltersAreActive([buildExcelFilterState()]), false);
  assert.equal(columnFiltersAreActive([george]), true);
  assert.equal(
    rowTextsMatchColumnFilters(["Adwaa", "GEORGE"], [buildExcelFilterState(), george]),
    true,
  );
});

test("author Excel filters count as custom, injected filter-row Excel filters do not", () => {
  const authorTable = {
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (selector === ":scope > thead .moduleExcelColumnFilter") {
        return [{ closest: () => null }];
      }
      return [];
    },
  };
  const injectedTable = {
    querySelector() { return null; },
    querySelectorAll(selector) {
      if (selector === ":scope > thead .moduleExcelColumnFilter") {
        return [{ closest: (sel) => (String(sel).includes("moduleTableColumnFilterRow") ? {} : null) }];
      }
      if (selector === ":scope > thead input, :scope > thead select") return [];
      return [];
    },
  };
  assert.equal(tableHasCustomHeaderFilters(authorTable), true);
  assert.equal(tableHasCustomHeaderFilters(injectedTable), false);
});

test("stacked header sticky helper ignores tables without two header rows", () => {
  assert.equal(syncStackedHeaderSticky(null), false);
});

function makeHeaderRow({ filterRow = false, height = 41.2 } = {}) {
  return {
    classList: {
      contains(name) {
        return filterRow && name === "moduleTableColumnFilterRow";
      },
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { height };
    },
  };
}

test("stacked header sticky helper records the first header row height", () => {
  const firstRow = makeHeaderRow();
  const secondRow = makeHeaderRow({ height: 30 });
  const table = {
    classList: {
      added: [],
      removed: [],
      add(name) { this.added.push(name); },
      remove(name) { this.removed.push(name); },
    },
    style: {
      values: {},
      setProperty(name, value) { this.values[name] = value; },
      removeProperty(name) { delete this.values[name]; },
    },
    querySelectorAll(selector) {
      if (selector === ":scope > thead > tr") return [firstRow, secondRow];
      return [];
    },
  };

  assert.equal(syncStackedHeaderSticky(table), true);
  assert.deepEqual(table.classList.added, ["moduleStackedHeaderTable"]);
  assert.equal(table.style.values["--module-stacked-header-row1"], "42px");
});

test("stacked header sticky helper treats an injected filter row as the second header", () => {
  const firstRow = makeHeaderRow();
  const filterRow = makeHeaderRow({ filterRow: true, height: 34 });
  const table = {
    classList: {
      added: [],
      removed: [],
      add(name) { this.added.push(name); },
      remove(name) { this.removed.push(name); },
    },
    style: {
      values: {},
      setProperty(name, value) { this.values[name] = value; },
      removeProperty(name) { delete this.values[name]; },
    },
    querySelectorAll(selector) {
      if (selector === ":scope > thead > tr") return [firstRow, filterRow];
      return [];
    },
  };

  assert.equal(syncStackedHeaderSticky(table), true);
  assert.equal(table.style.values["--module-stacked-header-row1"], "42px");
});

test("placeholder detail rows hide only while a column filter is active", () => {
  const placeholder = { cellTexts: ["No entries"], cellCount: 1, firstColSpan: 8 };
  assert.equal(shouldShowTableRowGroup(placeholder, [""]), true);
  assert.equal(shouldShowTableRowGroup(placeholder, ["parvez"]), false);
  assert.equal(shouldShowTableRowGroup({ cellTexts: ["Parvez"], cellCount: 4, firstColSpan: 1 }, ["parvez"]), true);
});

function sortGroup(value, isTotal = false, details = []) {
  const primary = { classList: { contains: (name) => name === "moduleBiTotalRow" && isTotal } };
  return { primary, primaryCells: [{ innerText: value }], rows: [primary, ...details] };
}

test("sorting numeric rows is stable and keeps blank values last in either direction", () => {
  const ten = sortGroup("10");
  const two = sortGroup("2");
  const tiedTwo = sortGroup("2");
  const blank = sortGroup("");
  assert.deepEqual(sortTableRowGroups([ten, two, blank, tiedTwo]), [two, tiedTwo, ten, blank]);
  assert.deepEqual(sortTableRowGroups([ten, two, blank, tiedTwo], 0, "desc"), [ten, two, tiedTwo, blank]);
});

test("sorting preserves grouped detail rows and pins totals last", () => {
  const detail = { id: "detail" };
  const ten = sortGroup("10", false, [detail]);
  const two = sortGroup("2");
  const total = sortGroup("Total", true);
  assert.deepEqual(sortTableRowGroups([ten, total, two]), [two, ten, total]);
  assert.deepEqual(ten.rows, [ten.primary, detail]);
});

test("sorting recognizes currency values and chronological ISO dates", () => {
  const high = sortGroup("﷼1,250.50");
  const low = sortGroup("﷼90.25");
  assert.deepEqual(sortTableRowGroups([high, low]), [low, high]);
  const october = sortGroup("2026-10-02");
  const september = sortGroup("2026-09-30");
  assert.deepEqual(sortTableRowGroups([october, september]), [september, october]);
  const octoberDisplay = sortGroup("02 Oct 2026");
  const septemberDisplay = sortGroup("30 Sep 2026");
  assert.deepEqual(sortTableRowGroups([octoberDisplay, septemberDisplay]), [septemberDisplay, octoberDisplay]);
});

test("Total / avg-days columns stay numeric when some cells are dashes", () => {
  const high = sortGroup("1,506,234");
  const mid = sortGroup("993");
  const low = sortGroup("990");
  const blank = sortGroup("—");
  assert.deepEqual(
    sortTableRowGroups([mid, high, blank, low], 0, "desc"),
    [high, mid, low, blank],
  );
  assert.deepEqual(
    sortTableRowGroups([mid, high, blank, low], 0, "asc"),
    [low, mid, high, blank],
  );
});

test("amount-plus-delta cells sort by the amount, not the percent text", () => {
  const down = sortGroup("516,958 -48%");
  const up = sortGroup("898,690 +18384%");
  const plain = sortGroup("1,506,234");
  assert.deepEqual(
    sortTableRowGroups([up, plain, down], 0, "desc"),
    [plain, up, down],
  );
});

test("footer totals follow visible body rows after column filters", () => {
  const visible = {
    hidden: false,
    classList: { contains: () => false },
    querySelectorAll: () => [
      { innerText: "Cust", dataset: {} },
      { innerText: "1,000.5", dataset: { sortValue: "1000.5" } },
    ],
  };
  const hidden = {
    hidden: true,
    classList: { contains: (name) => name === "moduleTableRowFilteredOut" },
    querySelectorAll: () => [
      { innerText: "Hidden", dataset: {} },
      { innerText: "9,000", dataset: { sortValue: "9000" } },
    ],
  };
  const strong = { textContent: "0" };
  const count = { textContent: "2" };
  const footerRow = {
    cells: [
      { colSpan: 1, classList: { contains: () => false }, querySelector: (sel) => (sel === ".moduleCode" ? count : null) },
      {
        colSpan: 1,
        classList: { contains: (name) => name === "moduleBiTotalCol" },
        querySelector: (sel) => (sel === "strong" ? strong : null),
      },
    ],
  };
  const table = {
    querySelector(selector) {
      if (selector === ":scope > tfoot tr.moduleBiTotalRow" || selector === ":scope > tfoot tr") return footerRow;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ":scope > tbody > tr") return [visible, hidden];
      return [];
    },
  };

  assert.equal(syncTableFooterTotalsFromVisibleRows(table), true);
  assert.equal(strong.textContent, "1,000.5");
  assert.equal(count.textContent, "1");
});

test("empty expand/action headers are not sortable", () => {
  const empty = {
    childNodes: [],
    dataset: { columnFilterLabel: "Column 1" },
    hasAttribute: () => false,
  };
  const labeled = {
    childNodes: [{ nodeType: 3, textContent: "DATE" }],
    dataset: {},
    hasAttribute: () => false,
  };
  const disabled = {
    childNodes: [{ nodeType: 3, textContent: "Actions" }],
    dataset: { disableColumnSort: "" },
    hasAttribute: (name) => name === "data-disable-column-sort",
  };
  assert.equal(isSortableHeaderCell(empty), false);
  assert.equal(isSortableHeaderCell(labeled), true);
  assert.equal(isSortableHeaderCell(disabled), false);
});
