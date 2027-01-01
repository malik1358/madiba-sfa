import test from "node:test";
import assert from "node:assert/strict";
import {
  cssColorToExcelRgb,
  excelFileStamp,
  excelStyleForReportCell,
  isExcelFilterHeaderRow,
  normalizeExcelFilename,
  REPORT_EXCEL_STYLE,
  rowsFromTableMatrix,
  styledAoaFromHtmlTable,
  styledAoaFromObjectRows,
  uniqueExcelHeader,
} from "../app/lib/excelExport.js";

test("normalizeExcelFilename stamps and sanitizes the download name", () => {
  assert.equal(normalizeExcelFilename("User Activity", "2026-09-04-08-00-00"), "User-Activity-2026-09-04-08-00-00.xlsx");
  assert.equal(excelFileStamp(new Date("2026-09-04T08:00:00.000Z")), "2026-09-04-08-00-00");
});

test("rowsFromTableMatrix uses headers and skips blank placeholder rows", () => {
  const rows = rowsFromTableMatrix(
    ["User", "Visits"],
    [
      ["Parvez", "3"],
      [""],
      ["Junaid", "1"],
    ],
  );

  assert.deepEqual(rows, [
    { User: "Parvez", Visits: "3" },
    { User: "Junaid", Visits: "1" },
  ]);
});

test("uniqueExcelHeader keeps duplicate column titles distinct", () => {
  const used = new Set();
  assert.equal(uniqueExcelHeader("Customer", used), "Customer");
  assert.equal(uniqueExcelHeader("Customer", used), "Customer 2");
});

test("css colors convert to Excel RGB without the hash", () => {
  assert.equal(cssColorToExcelRgb("#0f4c5c"), "0F4C5C");
  assert.equal(cssColorToExcelRgb("rgb(220, 252, 231)"), "DCFCE7");
  assert.equal(cssColorToExcelRgb("transparent"), "");
});

test("report cell styles follow header / up / down / total classes", () => {
  assert.deepEqual(
    excelStyleForReportCell({ className: "anything" }, { role: "header" }),
    REPORT_EXCEL_STYLE.header,
  );
  assert.equal(
    excelStyleForReportCell({ className: "moduleBiMonthCell--up" }, { role: "body", bodyRowIndex: 0 }).fill.fgColor.rgb,
    "DCFCE7",
  );
  assert.equal(
    excelStyleForReportCell({ className: "moduleBiMonthCell--down" }, { role: "body", bodyRowIndex: 0 }).font.color.rgb,
    "B91C1C",
  );
  assert.equal(
    excelStyleForReportCell({ className: "moduleBiTotalCol" }, { role: "footer", columnIndex: 2 }).fill.fgColor.rgb,
    "142016",
  );
});

test("styled AOA from HTML keeps Palm Gold headers and skips filter rows", () => {
  const header = {
    dataset: { columnFilterLabel: "Customer" },
    className: "",
    childNodes: [{ nodeType: 3, textContent: "Customer" }],
    querySelectorAll: () => [],
  };
  const upCell = {
    className: "moduleBiMonthCell--up",
    innerText: "1,200",
    textContent: "1,200",
    childNodes: [],
  };
  const table = {
    querySelectorAll(selector) {
      if (selector === ":scope > thead > tr") {
        return [{
          classList: { contains: (name) => name === "moduleTableColumnFilterRow" },
          querySelectorAll: () => [],
        }, {
          classList: { contains: () => false },
          querySelectorAll: () => [header, { dataset: {}, className: "", childNodes: [{ nodeType: 3, textContent: "Sales" }], querySelectorAll: () => [] }],
        }];
      }
      if (selector === ":scope > tbody > tr, :scope > tfoot > tr") {
        return [{
          hidden: false,
          classList: { contains: () => false },
          closest: () => null,
          querySelectorAll: () => [
            { className: "", innerText: "Adwaa", textContent: "Adwaa", childNodes: [] },
            upCell,
          ],
        }];
      }
      return [];
    },
  };

  const aoa = styledAoaFromHtmlTable(table);
  assert.equal(aoa.length, 2);
  assert.equal(aoa[0][0].v, "Customer");
  assert.equal(aoa[0][0].s.fill.fgColor.rgb, "142016");
  assert.equal(aoa[0][0].s.font.color.rgb, "FFFFFF");
  assert.equal(aoa[1][1].v, "1,200");
  assert.equal(aoa[1][1].s.fill.fgColor.rgb, "DCFCE7");
});

test("object-row exports still get a Palm Gold header row", () => {
  const aoa = styledAoaFromObjectRows([{ Customer: "A", Sales: 10 }]);
  assert.equal(aoa[0][0].s.fill.fgColor.rgb, "142016");
  assert.equal(aoa[1][0], "A");
});

test("isExcelFilterHeaderRow skips collector filter rows and custom header controls", () => {
  assert.equal(isExcelFilterHeaderRow({
    classList: { contains: (name) => name === "moduleTableColumnFilterRow" },
    querySelectorAll: () => [],
  }), true);
  assert.equal(isExcelFilterHeaderRow({
    classList: { contains: () => false },
    querySelectorAll: () => [{ classList: { contains: () => false } }],
  }), true);
  assert.equal(isExcelFilterHeaderRow({
    classList: { contains: () => false },
    querySelectorAll: () => [{ classList: { contains: (name) => name === "moduleTableColumnFilterInput" } }],
  }), false);
  assert.equal(isExcelFilterHeaderRow({
    classList: { contains: () => false },
    querySelectorAll: (selector) => {
      if (selector === ":scope > th, :scope > td") {
        return [{ dataset: { columnFilterLabel: "Customer" } }];
      }
      return [{ classList: { contains: () => false } }];
    },
  }), false);
});
