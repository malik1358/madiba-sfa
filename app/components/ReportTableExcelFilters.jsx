"use client";

import { useLayoutEffect, useState } from "react";
import TableColumnFilters from "./TableColumnFilters";
import { shouldAutoInjectExcelColumnFilters } from "../lib/tableColumnFilter";

const TABLE_SELECTOR = [
  "table.moduleTable",
  "table.auditMatrix",
  "table.auditCategoryMatrixV3",
  "table.auditItemMatrix",
  "table.auditPerformanceMatrix",
  "table.auditQuickOrderTable",
  "table.auditTransactionTable",
].join(", ");

function ensureTableFilterId(table) {
  if (!table.dataset.excelFilterId) {
    table.dataset.excelFilterId = `excel-filter-${Math.random().toString(36).slice(2, 10)}`;
  }
  return table.dataset.excelFilterId;
}

/**
 * Injects Excel multi-select column filters into report tables that are not
 * already wrapped by ExportableTable / BiExcelHead custom filters.
 */
export default function ReportTableExcelFilters() {
  const [tables, setTables] = useState([]);

  useLayoutEffect(() => {
    const sync = () => {
      const found = [...document.querySelectorAll(TABLE_SELECTOR)]
        .filter((table) => shouldAutoInjectExcelColumnFilters(table));
      found.forEach(ensureTableFilterId);
      setTables((current) => {
        if (
          current.length === found.length
          && current.every((table, index) => table === found[index])
        ) {
          return current;
        }
        return found;
      });
    };

    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (tables.length === 0) return null;

  return (
    <>
      {tables.map((table) => (
        <TableColumnFilters
          key={table.dataset.excelFilterId}
          table={table}
          enabled
        />
      ))}
    </>
  );
}
