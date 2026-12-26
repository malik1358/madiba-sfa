import { isLikelyEmail, parseEmailList } from "./mailer.js";

export const DEFAULT_IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TO = [
  "vinit.kulkarni@noorshukran.com",
  "swami@pinasz.com",
  "malik@pinasz.com",
].join(",");
export const IN_STOCK_UNPRICED_CATALOGUE_EMAIL_KEY_PREFIX = "in_stock_unpriced_catalogue_email:";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function formatQty(value) {
  const qty = Number(value);
  if (!Number.isFinite(qty)) return "0";
  return qty.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

export function inStockUnpricedCatalogueEmailRecipients(env = {}) {
  const testTo = String(env.IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TEST_TO || "").trim();
  const override = String(env.IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TO || "").trim();
  return [...new Set(parseEmailList(testTo || override || DEFAULT_IN_STOCK_UNPRICED_CATALOGUE_EMAIL_TO)
    .filter((email) => isLikelyEmail(email)))];
}

function summaryLine(summary = {}) {
  const missing = Number(summary.missing) || 0;
  const pricedInStock = Number(summary.pricedInStock) || 0;
  const excludedBuilding = Number(summary.excludedBuilding) || 0;
  const excludedDiscontinued = Number(summary.excludedDiscontinued) || 0;
  const stockDate = String(summary.stockDate || "").trim() || "unknown";
  return `In-stock catalogue items with no published price: ${missing}. Already priced and in stock: ${pricedInStock}. Building materials excluded: ${excludedBuilding}. Discontinued excluded: ${excludedDiscontinued}. EOD stock date: ${stockDate}. Add a rate on the KSA Price Tag Format / costing sheet, then run price sync.`;
}

function qtyCell(row, key) {
  const unit = row.unit ? ` ${row.unit}` : "";
  return `${formatQty(row[key])}${unit}`;
}

export function buildInStockUnpricedCatalogueEmail({ date, rows = [], summary = {} } = {}) {
  const missing = Number(summary.missing) || rows.length;
  const headers = ["Code", "Item", "Category", "Riyadh", "Dammam", "Jeddah", "KSA total"];
  const body = rows.map((row, index) => {
    const background = index % 2 ? "#f4fafa" : "#ffffff";
    const cells = [
      escapeHtml(row.code),
      escapeHtml(row.name),
      escapeHtml(row.category),
      escapeHtml(qtyCell(row, "riyadhQty")),
      escapeHtml(qtyCell(row, "dammamQty")),
      escapeHtml(qtyCell(row, "jeddahQty")),
      escapeHtml(qtyCell(row, "countryQty")),
    ];
    return `<tr style="background:${background}">${cells.map((cell) => `<td style="padding:8px;border:1px solid #d7e4e8">${cell}</td>`).join("")}</tr>`;
  }).join("");
  const empty = '<tr><td colspan="7" style="padding:12px">Every in-stock catalogue item already has a published price.</td></tr>';
  const line = summaryLine({ ...summary, missing });
  const totalQty = rows.reduce((sum, row) => sum + (Number(row.countryQty) || 0), 0);
  return {
    subject: `In-stock items without catalogue price - ${date} (${missing})`,
    html: `<div style="font-family:Arial,sans-serif;color:#14323a">
      <h2 style="margin:0 0 8px">In-stock items without catalogue price - ${escapeHtml(date)}</h2>
      <p style="margin:0 0 12px">${escapeHtml(line)}</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr style="background:#0f4c5c;color:#ffffff">${headers.map((header) => `<th style="padding:10px;text-align:left">${header}</th>`).join("")}</tr></thead>
        <tbody>${body || empty}</tbody>
        <tfoot><tr style="background:#0f4c5c;color:#ffffff"><th style="padding:10px;text-align:left">Total</th><td style="padding:10px">${missing}</td><td></td><td></td><td></td><td></td><td style="padding:10px">${escapeHtml(formatQty(totalQty))}</td></tr></tfoot>
      </table>
      <p style="margin:12px 0 0;color:#52656c;font-size:12px">Same stock rule as Product Catalogue: positive countrywide EOD qty (Riyadh + Dammam + Jeddah). Riyadh includes Store/Dukan. A price counts when any published wholesale or retail city map has a positive rate. Non-product codes, building materials, do-not-use names, and discontinued items are excluded. Alias sibling rates are not treated as a catalogue price.</p>
    </div>`,
    text: [
      `In-stock items without catalogue price - ${date}: ${missing}`,
      line,
      headers.join(" | "),
      ...rows.map((row) => [
        row.code,
        row.name,
        row.category,
        qtyCell(row, "riyadhQty"),
        qtyCell(row, "dammamQty"),
        qtyCell(row, "jeddahQty"),
        qtyCell(row, "countryQty"),
      ].join(" | ")),
      ...(rows.length ? [] : ["Every in-stock catalogue item already has a published price."]),
      `Total: ${missing}`,
    ].join("\n"),
  };
}
