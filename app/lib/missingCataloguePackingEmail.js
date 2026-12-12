import { isLikelyEmail, parseEmailList } from "./mailer.js";

export const DEFAULT_MISSING_CATALOGUE_PACKING_EMAIL_TO = "malik@pinasz.com";
export const MISSING_CATALOGUE_PACKING_EMAIL_KEY_PREFIX = "missing_catalogue_packing_email:";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function missingCataloguePackingEmailRecipients(env = {}) {
  const testTo = String(env.MISSING_CATALOGUE_PACKING_EMAIL_TEST_TO || "").trim();
  const override = String(env.MISSING_CATALOGUE_PACKING_EMAIL_TO || "").trim();
  return [...new Set(parseEmailList(testTo || override || DEFAULT_MISSING_CATALOGUE_PACKING_EMAIL_TO)
    .filter((email) => isLikelyEmail(email)))];
}

function summaryLine(summary = {}) {
  const missing = Number(summary.missing) || 0;
  const withPacking = Number(summary.withPacking) || 0;
  const excludedBuilding = Number(summary.excludedBuilding) || 0;
  return `Priced catalogue items with no packing: ${missing}. Already have packing: ${withPacking}. Building materials excluded: ${excludedBuilding}. Update Unit description (column AM) on the KSA Price Tag Format sheet.`;
}

export function buildMissingCataloguePackingEmail({ date, rows = [], summary = {} } = {}) {
  const missing = Number(summary.missing) || rows.length;
  const headers = ["Code", "Item", "Category", "Tally master unit"];
  const body = rows.map((row, index) => {
    const background = index % 2 ? "#f4fafa" : "#ffffff";
    const tally = row.tallyMasterUnit
      ? `${row.tallyMasterUnit}${row.tallyConv ? ` (×${row.tallyConv})` : ""}`
      : "—";
    const cells = [
      escapeHtml(row.code),
      escapeHtml(row.name),
      escapeHtml(row.category),
      escapeHtml(tally),
    ];
    return `<tr style="background:${background}">${cells.map((cell) => `<td style="padding:8px;border:1px solid #d7e4e8">${cell}</td>`).join("")}</tr>`;
  }).join("");
  const empty = '<tr><td colspan="4" style="padding:12px">Every included priced catalogue item already has packing.</td></tr>';
  const line = summaryLine({ ...summary, missing });
  return {
    subject: `Missing catalogue packing - ${date} (${missing})`,
    html: `<div style="font-family:Arial,sans-serif;color:#14323a">
      <h2 style="margin:0 0 8px">Missing catalogue packing - ${escapeHtml(date)}</h2>
      <p style="margin:0 0 12px">${escapeHtml(line)}</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr style="background:#0f4c5c;color:#ffffff">${headers.map((header) => `<th style="padding:10px;text-align:left">${header}</th>`).join("")}</tr></thead>
        <tbody>${body || empty}</tbody>
        <tfoot><tr style="background:#0f4c5c;color:#ffffff"><th style="padding:10px;text-align:left">Total</th><td style="padding:10px">${missing}</td><td></td><td></td></tr></tfoot>
      </table>
      <p style="margin:12px 0 0;color:#52656c;font-size:12px">Same Packing field as Product Catalogue. Items without a price, non-product codes, building materials, and do-not-use names are excluded. Tally master unit is shown only for reference when Item Master Analysis has a conversion; it is not a substitute for sheet packing.</p>
    </div>`,
    text: [
      `Missing catalogue packing - ${date}: ${missing}`,
      line,
      headers.join(" | "),
      ...rows.map((row) => {
        const tally = row.tallyMasterUnit
          ? `${row.tallyMasterUnit}${row.tallyConv ? ` (x${row.tallyConv})` : ""}`
          : "—";
        return [row.code, row.name, row.category, tally].join(" | ");
      }),
      ...(rows.length ? [] : ["Every included priced catalogue item already has packing."]),
      `Total: ${missing}`,
    ].join("\n"),
  };
}
