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

function sameHeaderCells(left, right, cells) {
  return left.length === cells.length
    && left.every((item, index) => item.cell === cells[index] && item.label === cells[index].dataset.columnFilterLabel)
    && right.length === cells.length;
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
  filtersRef.current = filters;
  headerCellsRef.current = headerCells;

  function resolveTable() {
    if (tableProp) return tableProp;
    return tableHostRef?.current?.querySelector("table") || null;
  }

  function applyCurrentFilters(table, columns = headerCellsRef.current) {
    if (!table || !columns.length) {
      setShownCount(null);
      return;
    }
    const values = columns.map((_, index) => filtersRef.current[index] || emptyFilter());
    setShownCount(applyColumnFiltersToTable(table, values));
  }

  useLayoutEffect(() => {
    if (!enabled) return undefined;

    let observer = null;
    let frame = 0;
    let cancelled = false;

    const syncHeaders = () => {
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
      setHeaderCells((current) => {
        if (sameHeaderCells(current, nextHeaders, cells)) return current;
        headerCellsRef.current = nextHeaders;
        return nextHeaders;
      });

      const nextOptions = collectTableColumnFilterOptions(table, cells.length);
      setOptionLists((current) => (sameOptionLists(current, nextOptions) ? current : nextOptions));
      applyCurrentFilters(table, nextHeaders);
    };

    const attach = () => {
      if (cancelled) return;
      const host = tableProp || tableHostRef?.current;
      if (!host) {
        frame = requestAnimationFrame(attach);
        return;
      }
      syncHeaders();
      observer = new MutationObserver(syncHeaders);
      observer.observe(host, { childList: true, subtree: true });
    };

    attach();

    return () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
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
