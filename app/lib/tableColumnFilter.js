import { uniqueExcelFilterOptions } from "./biExcelFilters.js";
import { excelFilterStateIsActive, matchesExcelColumnFilter } from "./excelColumnFilter.js";

export function normalizeColumnFilterText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function textMatchesColumnFilter(cellText, filterText) {
  const raw = String(filterText || "").trim();
  if (!raw) return true;
  // Prefix with ! to keep rows that do not contain the rest of the text.
  if (raw.startsWith("!")) {
    const exclude = normalizeColumnFilterText(raw.slice(1));
    if (!exclude) return true;
    return !normalizeColumnFilterText(cellText).includes(exclude);
  }
  const filter = normalizeColumnFilterText(raw);
  if (!filter) return true;
  return normalizeColumnFilterText(cellText).includes(filter);
}

export function cellMatchesColumnFilter(cellText, filter) {
  if (filter == null || filter === "") return true;
  if (typeof filter === "object") {
    return matchesExcelColumnFilter(cellText || "-", filter);
  }
  return textMatchesColumnFilter(cellText, filter);
}

export function columnFiltersAreActive(filterTexts) {
  return (Array.isArray(filterTexts) ? filterTexts : []).some((value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return excelFilterStateIsActive(value);
    }
    if (Array.isArray(value)) return value.length > 0;
    return Boolean(normalizeColumnFilterText(value));
  });
}

export function rowTextsMatchColumnFilters(cellTexts, filterTexts) {
  const filters = Array.isArray(filterTexts) ? filterTexts : [];
  if (!columnFiltersAreActive(filters)) return true;
  const texts = Array.isArray(cellTexts) ? cellTexts : [];
  return filters.every((filter, index) => cellMatchesColumnFilter(texts[index] ?? "", filter));
}

export function shouldShowTableRowGroup({ cellTexts, cellCount, firstColSpan }, filterTexts) {
  const isPlaceholder = Number(cellCount || 0) === 1 && Number(firstColSpan || 1) > 1;
  if (isPlaceholder) return !columnFiltersAreActive(filterTexts);
  return rowTextsMatchColumnFilters(cellTexts, filterTexts);
}

export function isFilteredOutTableRow(row) {
  if (!row) return true;
  if (row.hidden) return true;
  if (typeof row.hasAttribute === "function" && row.hasAttribute("hidden")) return true;
  return Boolean(row.classList?.contains?.("moduleTableRowFilteredOut"));
}

function isInjectedColumnFilterControl(element) {
  return Boolean(
    element?.closest?.("tr.moduleTableColumnFilterRow, .moduleTableColumnFilterExcel")
    || element?.classList?.contains("moduleTableColumnFilterInput")
  );
}

function isCustomHeaderFilterControl(element) {
  return Boolean(
    element?.matches?.("input, select")
    && !isInjectedColumnFilterControl(element)
  );
}

export function isInjectedColumnFilterRow(row) {
  return Boolean(row?.classList?.contains("moduleTableColumnFilterRow"));
}

export function getHeaderLabelRows(table) {
  if (!table) return [];
  return [...table.querySelectorAll(":scope > thead > tr")].filter((row) => {
    if (isInjectedColumnFilterRow(row)) return false;
    return ![...row.querySelectorAll("input, select")].some((element) => isCustomHeaderFilterControl(element));
  });
}

export function tableHasCustomHeaderFilters(table) {
  if (!table) return false;
  const hasAuthorExcelFilter = [...table.querySelectorAll(":scope > thead .moduleExcelColumnFilter")]
    .some((element) => !element.closest("tr.moduleTableColumnFilterRow, .moduleTableColumnFilterExcel"));
  if (hasAuthorExcelFilter) return true;
  return [...table.querySelectorAll(":scope > thead input, :scope > thead select")]
    .some((element) => isCustomHeaderFilterControl(element));
}

export function shouldAutoInjectExcelColumnFilters(table) {
  if (!table) return false;
  if (table.closest("[data-disable-column-filters], .moduleOrderEntry, .moduleOrderReview, .moduleExportableTable")) {
    return false;
  }
  if (!table.matches?.(
    "table.moduleTable, table.auditMatrix, table.auditCategoryMatrixV3, table.auditItemMatrix, table.auditPerformanceMatrix, table.auditQuickOrderTable, table.auditTransactionTable",
  )) {
    return false;
  }
  if (table.querySelector("tbody input, tbody select, tbody textarea")) return false;
  if (tableHasCustomHeaderFilters(table)) return false;
  return getFilterableHeaderCells(table).length > 0;
}

function primaryCellFilterText(cell) {
  return String(cell?.innerText || cell?.textContent || "").replace(/\s+/g, " ").trim() || "-";
}

function isPinnedFilterRow(group) {
  const firstCell = String(group?.primaryCells?.[0]?.innerText || group?.primaryCells?.[0]?.textContent || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return group?.primary?.classList?.contains?.("moduleBiTotalRow")
    || /^(grand\s+)?total\b/.test(firstCell)
    || /^subtotal\b/.test(firstCell);
}

/** Distinct checkbox values per column from the full unfiltered body (hidden rows still count). */
export function collectTableColumnFilterOptions(table, columnCount) {
  const count = Math.max(0, Number(columnCount) || 0);
  const buckets = Array.from({ length: count }, () => []);
  if (!table || count === 0) return buckets.map(() => []);

  groupTableBodyRows(table).forEach((group) => {
    if (group.primaryCells.length === 1 && Number(group.primaryCells[0]?.colSpan || 1) > 1) return;
    if (isPinnedFilterRow(group)) return;
    for (let index = 0; index < count; index += 1) {
      buckets[index].push(primaryCellFilterText(group.primaryCells[index]));
    }
  });

  return buckets.map((values) => uniqueExcelFilterOptions(values));
}

function headerCellVisibleText(cell) {
  if (!cell) return "";
  const parts = [...(cell.childNodes || [])]
    .filter((node) => {
      if (node.nodeType === 3) return true;
      if (node.nodeType !== 1) return false;
      return !node.classList?.contains("moduleTableColumnFilterInput")
        && !node.classList?.contains("moduleTableColumnFilterExcel")
        && !node.classList?.contains("moduleReportSortButton")
        && !node.classList?.contains("moduleExcelColumnFilter");
    })
    .map((node) => String(node.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return parts.join(" ").trim();
}

export function headerCellLabel(cell) {
  if (!cell) return "";
  if (cell.dataset?.columnFilterLabel) return cell.dataset.columnFilterLabel;
  return headerCellVisibleText(cell);
}

/** Empty action / expand columns stay in the header list for index alignment, but must not get a sort button. */
export function isSortableHeaderCell(cell) {
  if (!cell) return false;
  if (typeof cell.hasAttribute === "function" && cell.hasAttribute("data-disable-column-sort")) return false;
  if (cell.dataset?.disableColumnSort != null && cell.dataset.disableColumnSort !== "false") return false;
  return Boolean(headerCellVisibleText(cell));
}

export function getFilterableHeaderCells(table) {
  if (!table) return [];
  const labelRows = getHeaderLabelRows(table);
  if (labelRows.length === 0) return [];

  if (labelRows.length === 1) {
    const cells = [...labelRows[0].querySelectorAll(":scope > th, :scope > td")]
      .filter((cell) => Number(cell.colSpan || 1) <= 1);
    cells.forEach((cell, index) => {
      if (!cell.dataset.columnFilterLabel) {
        cell.dataset.columnFilterLabel = headerCellLabel(cell) || `Column ${index + 1}`;
      }
    });
    return cells;
  }

  const firstCells = [...labelRows[0].querySelectorAll(":scope > th, :scope > td")];
  const lastCells = [...labelRows[labelRows.length - 1].querySelectorAll(":scope > th, :scope > td")]
    .filter((cell) => Number(cell.colSpan || 1) <= 1);
  const leadingCells = [];
  const trailingCells = [];
  let seenGroupHeader = false;
  firstCells.forEach((cell) => {
    const colSpan = Number(cell.colSpan || 1);
    const rowSpan = Number(cell.rowSpan || 1);
    if (colSpan > 1) {
      seenGroupHeader = true;
      return;
    }
    if (rowSpan > 1) {
      if (seenGroupHeader) trailingCells.push(cell);
      else leadingCells.push(cell);
    }
  });

  const cells = [...leadingCells, ...lastCells, ...trailingCells];
  cells.forEach((cell, index) => {
    if (!cell.dataset.columnFilterLabel) {
      cell.dataset.columnFilterLabel = headerCellLabel(cell) || `Column ${index + 1}`;
    }
  });
  return cells;
}

export function groupTableBodyRows(table) {
  const rows = [...(table?.querySelectorAll(":scope > tbody > tr") || [])];
  const groups = [];
  let index = 0;

  while (index < rows.length) {
    const row = rows[index];
    const cells = [...row.querySelectorAll(":scope > th, :scope > td")];
    const isDetail = cells.length === 1 && Number(cells[0].colSpan || 1) > 1;

    if (isDetail && groups.length > 0) {
      groups[groups.length - 1].rows.push(row);
      index += 1;
      continue;
    }

    const group = { primary: row, primaryCells: cells, rows: [row] };
    let extra = Math.max(0, ...cells.map((cell) => Number(cell.rowSpan || 1) - 1));
    index += 1;

    while (extra > 0 && index < rows.length) {
      group.rows.push(rows[index]);
      extra -= 1;
      index += 1;
    }

    while (index < rows.length) {
      const nextCells = [...rows[index].querySelectorAll(":scope > th, :scope > td")];
      if (!(nextCells.length === 1 && Number(nextCells[0].colSpan || 1) > 1)) break;
      group.rows.push(rows[index]);
      index += 1;
    }

    groups.push(group);
  }

  return groups;
}

export function isSortPlaceholder(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return !text || text === "-" || text === "—" || text === "–" || text.toLowerCase() === "n/a";
}

/**
 * Primary numeric value for a report cell. BI amount+delta cells look like
 * "516,958 -48%" — sort by the amount, not the glued "516958-48" string.
 */
export function sortableNumber(value) {
  if (isSortPlaceholder(value)) return null;
  let text = String(value ?? "").replace(/\s+/g, " ").trim();
  // Keep ISO / display dates out of numeric mode so chronological sort still runs.
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(text)) return null;
  if (/^\d{1,2}\s+[A-Za-z]{3,}\s+\d{4}$/.test(text)) return null;
  const primary = text.match(/^([^\d+-]*[+-]?\d{1,3}(?:,\d{3})*(?:\.\d+)?|[+-]?\d+(?:\.\d+)?)/);
  if (primary) text = primary[1];
  const normalized = text.replace(/[\s,﷼%]/g, "").replace(/[()]/g, "-");
  if (!normalized || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function sortTableRowGroups(groups = [], columnIndex = 0, direction = "asc") {
  const sign = direction === "desc" ? -1 : 1;
  const sortable = [];
  const pinned = [];
  groups.forEach((group, index) => {
    const firstCell = String(group?.primaryCells?.[0]?.innerText || group?.primaryCells?.[0]?.textContent || "").trim().toLowerCase();
    const isPinned = group?.primary?.classList?.contains?.("moduleBiTotalRow")
      || /^(grand\s+)?total\b/.test(firstCell)
      || /^subtotal\b/.test(firstCell);
    const cell = group?.primaryCells?.[columnIndex];
    const value = String(cell?.dataset?.sortValue ?? cell?.innerText ?? cell?.textContent ?? "").replace(/\s+/g, " ").trim();
    (isPinned ? pinned : sortable).push({ group, index, value });
  });

  const values = sortable.map(({ value }) => value).filter((value) => !isSortPlaceholder(value));
  const numeric = values.length > 0 && values.every((value) => sortableNumber(value) !== null);
  const date = !numeric && values.length > 0 && values.every((value) => (
    /^\d{4}-\d{1,2}-\d{1,2}$/.test(value)
    || /^\d{1,2}\s+[A-Za-z]{3,}\s+\d{4}$/.test(value)
  ));
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const timestamp = (value) => {
    const [year, month, day] = value.split("-").map(Number);
    if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) return Date.UTC(year, month - 1, day);
    return Date.parse(value);
  };

  sortable.sort((left, right) => {
    const leftEmpty = isSortPlaceholder(left.value);
    const rightEmpty = isSortPlaceholder(right.value);
    if (leftEmpty && !rightEmpty) return 1;
    if (!leftEmpty && rightEmpty) return -1;
    if (leftEmpty && rightEmpty) return left.index - right.index;
    const comparison = numeric
      ? sortableNumber(left.value) - sortableNumber(right.value)
      : date ? timestamp(left.value) - timestamp(right.value) : collator.compare(left.value, right.value);
    return comparison === 0 ? left.index - right.index : comparison * sign;
  });

  return [...sortable, ...pinned].map(({ group }) => group);
}

export function isSortableReportTable(table) {
  return Boolean(
    table?.matches?.("table.moduleTable, table.auditMatrix, table.auditCategoryMatrixV3, table.auditItemMatrix, table.auditPerformanceMatrix, table.auditQuickOrderTable, table.auditTransactionTable")
    && !table.closest(".moduleOrderEntry, .moduleOrderReview, [data-disable-report-sort]")
    && !table.querySelector("tbody input, tbody select, tbody textarea"),
  );
}

function setRowFilteredOut(row, hidden) {
  row.hidden = hidden;
  row.classList.toggle("moduleTableRowFilteredOut", hidden);
}

export function syncStackedHeaderSticky(table) {
  if (!table) return false;
  const labelRows = getHeaderLabelRows(table);
  const filterRow = [...(table.querySelectorAll(":scope > thead > tr") || [])]
    .find((row) => isInjectedColumnFilterRow(row));
  const firstRow = labelRows[0] || null;
  const secondRow = labelRows[1] || (labelRows.length === 1 ? filterRow : null);
  if (!firstRow || !secondRow) {
    table.classList.remove("moduleStackedHeaderTable");
    table.style.removeProperty("--module-stacked-header-row1");
    return false;
  }

  table.classList.add("moduleStackedHeaderTable");
  const height = Math.max(1, Math.ceil(firstRow.getBoundingClientRect().height));
  table.style.setProperty("--module-stacked-header-row1", `${height}px`);
  return true;
}

function cellNumericTotalValue(cell) {
  if (!cell) return null;
  if (cell.dataset?.sortValue != null && String(cell.dataset.sortValue).trim() !== "") {
    const fromSort = Number(cell.dataset.sortValue);
    if (Number.isFinite(fromSort)) return fromSort;
  }
  return sortableNumber(cell.innerText || cell.textContent);
}

function formatFooterTotalAmount(value) {
  return Number(value || 0).toLocaleString("en-SA", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

/** Rebuild tfoot Total row amounts/count from rows still visible after column filters. */
export function syncTableFooterTotalsFromVisibleRows(table) {
  if (!table) return false;
  const footerRow = table.querySelector(":scope > tfoot tr.moduleBiTotalRow")
    || table.querySelector(":scope > tfoot tr");
  if (!footerRow) return false;

  const visibleGroups = groupTableBodyRows(table).filter((group) => {
    if (isFilteredOutTableRow(group.primary)) return false;
    if (isPinnedFilterRow(group)) return false;
    if (group.primaryCells.length === 1 && Number(group.primaryCells[0]?.colSpan || 1) > 1) return false;
    return true;
  });

  let columnIndex = 0;
  [...footerRow.cells].forEach((footCell) => {
    const span = Math.max(1, Number(footCell.colSpan || 1));
    if (span === 1 && footCell.classList?.contains?.("moduleBiTotalCol")) {
      let sum = 0;
      let sawNumeric = false;
      visibleGroups.forEach((group) => {
        const value = cellNumericTotalValue(group.primaryCells[columnIndex]);
        if (value == null) return;
        sum += value;
        sawNumeric = true;
      });
      if (sawNumeric) {
        const formatted = formatFooterTotalAmount(sum);
        const strong = footCell.querySelector("strong");
        if (strong) strong.textContent = formatted;
        else footCell.textContent = formatted;
      }
    }
    columnIndex += span;
  });

  const countNode = footerRow.cells[0]?.querySelector?.(".moduleCode");
  if (countNode) countNode.textContent = String(visibleGroups.length);

  return true;
}

export function applyColumnFiltersToTable(table, filterTexts) {
  if (!table) return 0;
  const groups = groupTableBodyRows(table);
  let shown = 0;

  groups.forEach((group) => {
    const cellTexts = group.primaryCells.map((cell) => String(cell.innerText || cell.textContent || "").replace(/\s+/g, " ").trim());
    const match = shouldShowTableRowGroup({
      cellTexts,
      cellCount: group.primaryCells.length,
      firstColSpan: group.primaryCells[0] ? Number(group.primaryCells[0].colSpan || 1) : 1,
    }, filterTexts);

    group.rows.forEach((row) => setRowFilteredOut(row, !match));
    if (match && !(group.primaryCells.length === 1 && Number(group.primaryCells[0]?.colSpan || 1) > 1)) {
      shown += 1;
    }
  });

  syncTableFooterTotalsFromVisibleRows(table);
  return shown;
}
