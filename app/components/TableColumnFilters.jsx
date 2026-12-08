"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ExcelColumnFilter from "./ExcelColumnFilter";
import { translate, useAppLanguage } from "../lib/appLanguage";
import { buildExcelFilterState } from "../lib/excelColumnFilter";
import {
  applyColumnFiltersToTable,
  collectTableColumnFilterOptions,
  columnFiltersAreActive,
  getFilterableHeaderCells,
  getHeaderLabelRows,
  tableHasCustomHeaderFilters,
} from "../lib/tableColumnFilter";

const TEXT = {
  clearFilters: { en: "Clear filters", ar: "مسح التصفية" },
  shown: { en: "shown", ar: "ظاهر" },
  all: { en: "All", ar: "الكل" },
};

function emptyFilter() {
  return buildExcelFilterState();
}

function sameOptionLists(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((list, index) => (
    Array.isArray(list)
    && Array.isArray(right[index])
    && list.length === right[index].length
    && list.every((value, valueIndex) => value === right[index][valueIndex])
  ));
}

function sameHeaderCells(current, cells) {
  return current.length === cells.length
    && current.every((item, index) => (
      item.cell === cells[index]
      && item.label === cells[index].dataset.columnFilterLabel
    ));
}

function isSelfFilterMutation(node) {
  if (!node || node.nodeType !== 1) return false;
  return Boolean(
    node.closest?.("tr.moduleTableColumnFilterRow, .moduleTableColumnFilterExcel, .moduleExcelColumnFilterPanel, .moduleTableColumnFilterStatus")
    || node.matches?.("tr.moduleTableColumnFilterRow, .moduleTableColumnFilterExcel, .moduleExcelColumnFilterPanel, .moduleTableColumnFilterStatus"),
  );
}

function mutationTouchesDataRows(mutations, table) {
  return mutations.some((mutation) => {
    const targets = [mutation.target, ...mutation.addedNodes, ...mutation.removedNodes];
    return targets.some((node) => {
      if (!node || node.nodeType !== 1) return false;
      if (isSelfFilterMutation(node)) return false;
      if (table.contains(node) && node.closest?.("tbody, thead tr:not(.moduleTableColumnFilterRow)")) return true;
      if (node === table || node.contains?.(table?.tBodies?.[0])) return true;
      return false;
    });
  });
}

function renderExcelFilter(column, selected, options, allLabel, onChange) {
  return (
    <div
      key={`${column.index}-${column.label}`}
      className="moduleTableColumnFilterExcel"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ExcelColumnFilter
        label={column.label}
        options={options}
        selected={selected}
        onChange={(next) => onChange(column.index, next)}
        allLabel={allLabel}
      />
    </div>
  );
}

export default function TableColumnFilters({ tableHostRef, table: tableProp = null, enabled = true }) {
  const { language } = useAppLanguage();
  const t = translate(language, TEXT);
  const [headerCells, setHeaderCells] = useState([]);
  const [filters, setFilters] = useState([]);
  const [optionLists, setOptionLists] = useState([]);
  const [shownCount, setShownCount] = useState(null);
  const [hasCustomFilters, setHasCustomFilters] = useState(false);
  const [useFilterRow, setUseFilterRow] = useState(false);
  const filtersRef = useRef(filters);
  const headerCellsRef = useRef(headerCells);
  const optionListsRef = useRef(optionLists);
  const syncingRef = useRef(false);
  const debounceRef = useRef(0);
  filtersRef.current = filters;
  headerCellsRef.current = headerCells;
  optionListsRef.current = optionLists;

  function resolveTable() {
    if (tableProp) return tableProp;
    return tableHostRef?.current?.querySelector("table") || null;
  }

  function applyCurrentFilters(table, columns = headerCellsRef.current) {
    if (!table || !columns.length) {
      setShownCount(null);
      return;
    }
    syncingRef.current = true;
    try {
      const values = columns.map((_, index) => filtersRef.current[index] || emptyFilter());
      setShownCount(applyColumnFiltersToTable(table, values));
    } finally {
      // Allow the browser to flush attribute/text mutations before we listen again.
      requestAnimationFrame(() => {
        syncingRef.current = false;
      });
    }
  }

  useLayoutEffect(() => {
    if (!enabled) return undefined;

    let observer = null;
    let frame = 0;
    let cancelled = false;

    const syncHeaders = ({ refreshOptions = true, applyFilters = false } = {}) => {
      if (cancelled || syncingRef.current) return;
      const table = resolveTable();
      if (!table || tableHasCustomHeaderFilters(table)) {
        setHasCustomFilters(Boolean(table && tableHasCustomHeaderFilters(table)));
        setHeaderCells([]);
        setOptionLists([]);
        setUseFilterRow(false);
        return;
      }

      setHasCustomFilters(false);
      const cells = getFilterableHeaderCells(table);
      const labelRows = getHeaderLabelRows(table);
      setUseFilterRow(labelRows.length === 1);

      const nextHeaders = cells.map((cell, index) => ({
        index,
        label: cell.dataset.columnFilterLabel || `Column ${index + 1}`,
        cell,
      }));
      const headersChanged = !sameHeaderCells(headerCellsRef.current, cells);
      if (headersChanged) {
        headerCellsRef.current = nextHeaders;
        setHeaderCells(nextHeaders);
      }

      if (refreshOptions) {
        const nextOptions = collectTableColumnFilterOptions(table, cells.length);
        if (!sameOptionLists(optionListsRef.current, nextOptions)) {
          optionListsRef.current = nextOptions;
          setOptionLists(nextOptions);
        }
      }

      if (applyFilters || headersChanged) {
        applyCurrentFilters(table, nextHeaders);
      }
    };

    const scheduleSync = (options) => {
      if (cancelled || syncingRef.current) return;
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = 0;
        syncHeaders(options);
      }, 80);
    };

    const attach = () => {
      if (cancelled) return;
      const host = tableProp || tableHostRef?.current;
      if (!host) {
        frame = requestAnimationFrame(attach);
        return;
      }
      syncHeaders({ refreshOptions: true, applyFilters: true });
      observer = new MutationObserver((mutations) => {
        if (syncingRef.current) return;
        if (mutations.every((mutation) => {
          const nodes = [mutation.target, ...mutation.addedNodes, ...mutation.removedNodes];
          return nodes.every((node) => node.nodeType !== 1 || isSelfFilterMutation(node));
        })) {
          return;
        }
        const table = resolveTable();
        const dataChanged = mutationTouchesDataRows(mutations, table);
        scheduleSync({
          refreshOptions: dataChanged,
          applyFilters: dataChanged && columnFiltersAreActive(filtersRef.current),
        });
      });
      observer.observe(host, { childList: true, subtree: true });
    };

    attach();

    return () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      observer?.disconnect();
    };
  }, [enabled, tableHostRef, tableProp]);

  useLayoutEffect(() => {
    if (!enabled || hasCustomFilters) return;
    applyCurrentFilters(resolveTable());
  }, [enabled, filters, hasCustomFilters, headerCells, tableHostRef, tableProp]);

  const active = columnFiltersAreActive(filters);

  const filterValues = useMemo(
    () => headerCells.map((_, index) => filters[index] || emptyFilter()),
    [filters, headerCells],
  );

  function updateFilter(index, value) {
    setFilters((current) => {
      const next = headerCells.map((_, columnIndex) => current[columnIndex] || emptyFilter());
      next[index] = value;
      return next;
    });
  }

  if (!enabled || hasCustomFilters || headerCells.length === 0) return null;

  const table = resolveTable();
  const thead = table?.querySelector(":scope > thead");

  return (
    <>
      <div className="moduleTableColumnFilterStatus">
        {active ? (
          <>
            <span>{shownCount ?? 0} {t("shown")}</span>
            <button
              type="button"
              className="moduleInlineButton"
              onClick={() => setFilters([])}
            >
              {t("clearFilters")}
            </button>
          </>
        ) : null}
      </div>
      {useFilterRow && thead
        ? createPortal(
          <tr className="moduleTableColumnFilterRow">
            {headerCells.map((column) => (
              <th key={`${column.index}-${column.label}`} data-column-filter-label={column.label}>
                {renderExcelFilter(
                  column,
                  filterValues[column.index],
                  optionLists[column.index] || [],
                  t("all"),
                  updateFilter,
                )}
              </th>
            ))}
          </tr>,
          thead,
        )
        : headerCells.map((column) => (
          column.cell
            ? createPortal(
              renderExcelFilter(
                column,
                filterValues[column.index],
                optionLists[column.index] || [],
                t("all"),
                updateFilter,
              ),
              column.cell,
            )
            : null
        ))}
    </>
  );
}
