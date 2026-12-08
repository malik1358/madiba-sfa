export function excelFileStamp(date = new Date()) {
  return date.toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

export function normalizeExcelFilename(filename, stamp = excelFileStamp()) {
  const raw = String(filename || "export").trim() || "export";
  const base = raw.replace(/\.xlsx$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "export";
  return `${base}-${stamp}.xlsx`;
}

export function uniqueExcelHeader(header, used) {
  const base = String(header || "").trim() || "Column";
  let next = base;
  let suffix = 2;
  while (used.has(next)) {
    next = `${base} ${suffix}`;
    suffix += 1;
  }
  used.add(next);
  return next;
}

export function rowsFromTableMatrix(headers, bodyRows) {
  const used = new Set();
  const columns = (headers || []).map((header) => uniqueExcelHeader(header, used));

  return (bodyRows || [])
    .filter((cells) => Array.isArray(cells) && cells.length > 0)
    .filter((cells) => !(cells.length === 1 && String(cells[0] || "").trim() === ""))
    .map((cells) => {
      const row = {};
      columns.forEach((column, index) => {
        row[column] = cells[index] ?? "";
      });
      return row;
    });
}

export function cellTextFromNode(node) {
  return String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim();
}

function isHiddenExportCell(cell) {
  if (!cell) return false;
  if (cell.classList?.contains?.("moduleTableColHidden")) return true;
  if (typeof cell.getAttribute === "function" && cell.getAttribute("aria-hidden") === "true") return true;
  if (cell.style?.display === "none") return true;
  return false;
}

function isGenericColumnFilterInput(element) {
  return Boolean(element?.classList?.contains?.("moduleTableColumnFilterInput"));
}

export function isExcelFilterHeaderRow(row) {
  if (!row) return false;
  if (row.classList?.contains?.("moduleCollectorFilterRow")) return true;
  if (row.classList?.contains?.("moduleTableColumnFilterRow")) return true;

  const cells = typeof row.querySelectorAll === "function"
    ? [...row.querySelectorAll(":scope > th, :scope > td")]
    : [];
  if (cells.some((cell) => String(cell?.dataset?.columnFilterLabel || "").trim())) {
    return false;
  }

  const controls = typeof row.querySelectorAll === "function"
    ? [...row.querySelectorAll("input, select")]
    : [];
  return controls.some((element) => !isGenericColumnFilterInput(element));
}

function excelHeaderTextFromCell(cell, index) {
  const labeled = String(cell?.dataset?.columnFilterLabel || "").trim();
  if (labeled) return labeled;

  const parts = [...(cell?.childNodes || [])]
    .filter((node) => {
      if (node.nodeType === 3) return true;
      if (node.nodeType !== 1) return false;
      if (node.matches?.("input, select, button, textarea")) return false;
      return !isGenericColumnFilterInput(node)
        && !node.classList?.contains?.("moduleTableColumnFilterExcel")
        && !node.classList?.contains?.("moduleExcelColumnFilter")
        && !node.classList?.contains?.("moduleReportSortButton");
    })
    .map((node) => cellTextFromNode(node))
    .filter(Boolean);

  return parts.join(" ").trim() || cellTextFromNode(cell) || `Column ${index + 1}`;
}

function classListText(cell) {
  if (!cell) return "";
  if (typeof cell.className === "string") return cell.className;
  if (typeof cell.classList?.value === "string") return cell.classList.value;
  if (typeof cell.classList?.contains === "function") {
    return [
      "moduleBiMonthCell--up",
      "moduleBiMonthCell--down",
      "moduleBiMonthCell--current",
      "moduleBiTotalCol",
      "moduleBiTotalRow",
      "modulePendingOrdersTotalRow",
    ].filter((name) => cell.classList.contains(name)).join(" ");
  }
  return "";
}

function rgbChannelsToHex(channels) {
  if (!Array.isArray(channels) || channels.length < 3) return "";
  return channels
    .slice(0, 3)
    .map((value) => Number(value).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export function cssColorToExcelRgb(value) {
  const text = String(value || "").trim();
  if (!text || text === "transparent" || text === "rgba(0, 0, 0, 0)") return "";
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3) {
      return raw.split("").map((ch) => `${ch}${ch}`).join("").toUpperCase();
    }
    return raw.toUpperCase();
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return rgbChannelsToHex([rgb[1], rgb[2], rgb[3]]);
  return "";
}

function solidFill(rgb, fontRgb = "062F3A", bold = false) {
  if (!rgb) return null;
  return {
    fill: { patternType: "solid", fgColor: { rgb } },
    font: { bold: Boolean(bold), color: { rgb: fontRgb }, sz: 11, name: "Calibri" },
    alignment: { vertical: "center", wrapText: true },
  };
}

/** Report palette used when computed styles are unavailable (Node tests / plain objects). */
export const REPORT_EXCEL_STYLE = {
  header: solidFill("0F4C5C", "FFFFFF", true),
  zebra: solidFill("F3FBFB", "062F3A", false),
  up: solidFill("DCFCE7", "166534", true),
  down: solidFill("FEE2E2", "B91C1C", true),
  current: solidFill("DBEAFE", "1D4ED8", false),
  total: solidFill("0F4C5C", "FFFFFF", true),
  totalMuted: solidFill("ECFEFF", "0F4C5C", true),
};

function styleFromClassNames(className, { role = "body", columnIndex = 0, bodyRowIndex = 0 } = {}) {
  const names = String(className || "");
  if (role === "header") return REPORT_EXCEL_STYLE.header;
  if (names.includes("moduleBiMonthCell--up")) return REPORT_EXCEL_STYLE.up;
  if (names.includes("moduleBiMonthCell--down")) return REPORT_EXCEL_STYLE.down;
  if (names.includes("moduleBiMonthCell--current")) return REPORT_EXCEL_STYLE.current;
  if (role === "footer") {
    if (columnIndex === 0 || names.includes("moduleBiTotalCol") || names.includes("modulePendingOrdersTotalRow")) {
      return REPORT_EXCEL_STYLE.total;
    }
    return REPORT_EXCEL_STYLE.totalMuted;
  }
  if (bodyRowIndex % 2 === 1) return REPORT_EXCEL_STYLE.zebra;
  return null;
}

function styleFromComputedCell(cell) {
  if (!cell || typeof globalThis.getComputedStyle !== "function") return null;
  try {
    const computed = globalThis.getComputedStyle(cell);
    const bg = cssColorToExcelRgb(computed.backgroundColor);
    const fg = cssColorToExcelRgb(computed.color) || "062F3A";
    if (!bg || bg === "FFFFFF" || bg === "000000") return null;
    const bold = Number(computed.fontWeight) >= 700 || String(computed.fontWeight).toLowerCase() === "bold";
    return solidFill(bg, fg, bold);
  } catch {
    return null;
  }
}

export function excelStyleForReportCell(cell, options = {}) {
  const classStyle = styleFromClassNames(classListText(cell), options);
  if (options.role === "header") return classStyle || REPORT_EXCEL_STYLE.header;
  if (options.role === "footer" && (options.columnIndex === 0 || classListText(cell).includes("moduleBiTotalCol"))) {
    return classStyle || REPORT_EXCEL_STYLE.total;
  }
  // Prefer live computed colors so exports match what the user sees on screen.
  return styleFromComputedCell(cell) || classStyle;
}

function styledCell(value, style) {
  const text = value == null ? "" : value;
  if (!style) return text;
  return {
    v: text,
    t: typeof text === "number" && Number.isFinite(text) ? "n" : "s",
    s: style,
  };
}

function collectExportHeaderCells(table) {
  const headerRows = [...table.querySelectorAll(":scope > thead > tr")]
    .filter((row) => !isExcelFilterHeaderRow(row));
  const lastHeaderRow = headerRows[headerRows.length - 1];
  const lastHeaderCells = [...(lastHeaderRow?.querySelectorAll(":scope > th, :scope > td") || [])];
  const leadingHeaderCells = headerRows.length > 1
    ? [...headerRows[0].querySelectorAll(":scope > th, :scope > td")]
      .filter((cell) => Number(cell.rowSpan || 1) > 1)
    : [];
  return [...leadingHeaderCells, ...lastHeaderCells];
}

export function rowsFromHtmlTable(table) {
  if (!table) return [];

  const headerCells = collectExportHeaderCells(table);
  const visibleIndexes = headerCells
    .map((cell, index) => (isHiddenExportCell(cell) ? -1 : index))
    .filter((index) => index >= 0);
  const headers = visibleIndexes.map((index) => excelHeaderTextFromCell(headerCells[index], index));
  const bodyRows = [...table.querySelectorAll(":scope > tbody > tr, :scope > tfoot > tr")].map((row) => {
    if (row.hidden || row.classList?.contains?.("moduleTableRowFilteredOut")) return null;
    const cells = [...row.querySelectorAll(":scope > th, :scope > td")];
    if (cells.length === 1 && Number(cells[0].colSpan || 1) > 1) return null;
    if (cells.length === headerCells.length) {
      return visibleIndexes.map((index) => cellTextFromNode(cells[index]));
    }
    return cells.filter((cell) => !isHiddenExportCell(cell)).map((cell) => cellTextFromNode(cell));
  }).filter(Boolean);

  return rowsFromTableMatrix(headers, bodyRows);
}

/** 2D array of styled cell objects matching report header / zebra / up-down / total colors. */
export function styledAoaFromHtmlTable(table) {
  if (!table) return [];

  const headerCells = collectExportHeaderCells(table);
  const visibleIndexes = headerCells
    .map((cell, index) => (isHiddenExportCell(cell) ? -1 : index))
    .filter((index) => index >= 0);
  if (!visibleIndexes.length) return [];

  const headerAoa = [
    visibleIndexes.map((index) => styledCell(
      excelHeaderTextFromCell(headerCells[index], index),
      excelStyleForReportCell(headerCells[index], { role: "header", columnIndex: index }),
    )),
  ];

  let bodyRowIndex = 0;
  const dataAoa = [...table.querySelectorAll(":scope > tbody > tr, :scope > tfoot > tr")].flatMap((row) => {
    if (row.hidden || row.classList?.contains?.("moduleTableRowFilteredOut")) return [];
    const cells = [...row.querySelectorAll(":scope > th, :scope > td")];
    if (cells.length === 1 && Number(cells[0].colSpan || 1) > 1) return [];
    const isFooter = Boolean(row.closest?.("tfoot") || row.classList?.contains?.("moduleBiTotalRow") || row.classList?.contains?.("modulePendingOrdersTotalRow"));
    const role = isFooter ? "footer" : "body";
    const selected = cells.length === headerCells.length
      ? visibleIndexes.map((index) => cells[index])
      : cells.filter((cell) => !isHiddenExportCell(cell));
    const aoaRow = selected.map((cell, columnIndex) => styledCell(
      cellTextFromNode(cell),
      excelStyleForReportCell(cell, { role, columnIndex, bodyRowIndex }),
    ));
    if (!isFooter) bodyRowIndex += 1;
    return [aoaRow];
  });

  return [...headerAoa, ...dataAoa];
}

export function styledAoaFromObjectRows(rows = []) {
  const list = Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
  if (!list.length) return [];
  const headers = Object.keys(list[0]);
  const headerRow = headers.map((header) => styledCell(header, REPORT_EXCEL_STYLE.header));
  const body = list.map((row, bodyRowIndex) => headers.map((header) => styledCell(
    row[header] ?? "",
    bodyRowIndex % 2 === 1 ? REPORT_EXCEL_STYLE.zebra : null,
  )));
  return [headerRow, ...body];
}

function worksheetFromSheetEntry(XLSX, sheet, index) {
  const name = String(sheet?.name || `Sheet${index + 1}`).slice(0, 31) || `Sheet${index + 1}`;
  if (sheet?.table) {
    const aoa = styledAoaFromHtmlTable(sheet.table);
    if (!aoa.length) return null;
    return { name, worksheet: XLSX.utils.aoa_to_sheet(aoa) };
  }
  if (Array.isArray(sheet?.aoa) && sheet.aoa.length) {
    return { name, worksheet: XLSX.utils.aoa_to_sheet(sheet.aoa) };
  }
  const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
  if (!rows.length) return null;
  const aoa = styledAoaFromObjectRows(rows);
  return { name, worksheet: XLSX.utils.aoa_to_sheet(aoa) };
}

export async function downloadExcelWorkbook(sheets, filename) {
  const XLSX = await import("xlsx-js-style");
  const workbook = XLSX.utils.book_new();
  const entries = Array.isArray(sheets) ? sheets : [{ name: "Sheet1", rows: sheets }];
  let added = 0;

  entries.forEach((sheet, index) => {
    const built = worksheetFromSheetEntry(XLSX, sheet, index);
    if (!built) return;
    XLSX.utils.book_append_sheet(workbook, built.worksheet, built.name);
    added += 1;
  });

  if (added === 0) {
    throw new Error("No table rows to export.");
  }

  XLSX.writeFile(workbook, normalizeExcelFilename(filename));
}

export async function downloadExcelFromHtmlTable(table, filename, sheetName = "Sheet1") {
  return downloadExcelWorkbook([{ name: sheetName, table }], filename);
}
