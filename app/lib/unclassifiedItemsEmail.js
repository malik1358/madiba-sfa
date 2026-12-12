import { UNCLASSIFIED_CATEGORY } from "./categoryIdentity.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";

export const DEFAULT_UNCLASSIFIED_ITEMS_EMAIL_TO = [
  "malik@pinasz.com",
  "vinit.kulkarni@noorshukran.com",
  "jenil.modi@noorshukran.com",
  "shreyansh.sharma@noorshukran.com",
].join(",");
export const DEFAULT_UNCLASSIFIED_ITEMS_EMAIL_CC = [
  "badrish.thapliyal@noorshukran.com",
];
export const UNCLASSIFIED_ITEMS_EMAIL_KEY_PREFIX = "unclassified_items_email:";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function unclassifiedItemsEmailRecipients(env = {}) {
  const override = String(env.UNCLASSIFIED_ITEMS_EMAIL_TO || "").trim();
  const testTo = String(env.UNCLASSIFIED_ITEMS_EMAIL_TEST_TO || "").trim();
  const base = testTo || override || DEFAULT_UNCLASSIFIED_ITEMS_EMAIL_TO;
  return [...new Set(parseEmailList(base).filter((email) => isLikelyEmail(email)))];
}

export function unclassifiedItemsEmailCc(env = {}, to = []) {
  if (String(env.UNCLASSIFIED_ITEMS_EMAIL_TEST_TO || "").trim()) return [];
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  const list = [...DEFAULT_UNCLASSIFIED_ITEMS_EMAIL_CC, ...parseEmailList(env.UNCLASSIFIED_ITEMS_EMAIL_CC)]
    .filter((email) => isLikelyEmail(email) && !recipients.has(email));
  return [...new Set(list)];
}

/** Blank, null, or the literal "Unclassified" (any casing) counts as unclassified. */
export function isUnclassifiedSalesCategory(value) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return !text || text === UNCLASSIFIED_CATEGORY.toLowerCase();
}

/**
 * Aggregates raw `active_sales` rows into one line per item code.
 * `sourceRows` must be ordered newest first (transaction_date desc, id desc).
 * The item name is the newest non-empty raw `item_name` from the unclassified rows.
 */
export function buildUnclassifiedItemRows(sourceRows = []) {
  const byCode = new Map();
  for (const row of sourceRows) {
    const code = String(row?.item_code ?? "").trim().toUpperCase();
    if (!code || !isUnclassifiedSalesCategory(row?.category)) continue;
    const name = String(row?.item_name ?? "").trim().replace(/\s+/g, " ");
    const date = String(row?.transaction_date ?? "").slice(0, 10);
    const existing = byCode.get(code);
    if (!existing) {
      byCode.set(code, { code, name: name || code, lines: 1, lastSaleDate: date });
      continue;
    }
    existing.lines += 1;
    if (!existing.name || existing.name === existing.code) {
      if (name) existing.name = name;
    }
    if (date > existing.lastSaleDate) existing.lastSaleDate = date;
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function buildUnclassifiedItemsEmail({ date, rows = [] } = {}) {
  const items = rows.length;
  const lines = rows.reduce((sum, row) => sum + (Number(row.lines) || 0), 0);
  const headers = ["Item code", "Item name (raw import)", "Sales lines", "Last sale"];
  const body = rows.map((row, index) => {
    const background = index % 2 ? "#f4fafa" : "#ffffff";
    const cells = [
      escapeHtml(row.code),
      escapeHtml(row.name),
      escapeHtml(row.lines),
      escapeHtml(row.lastSaleDate),
    ];
    return `<tr style="background:${background}">${cells.map((cell) => `<td style="padding:8px;border:1px solid #d7e4e8">${cell}</td>`).join("")}</tr>`;
  }).join("");
  const summary = `Items with no category: ${items}. Sales lines without a category: ${lines}. Please assign a category in the item master.`;
  return {
    subject: `Unclassified items - ${date} (${items})`,
    html: `<div style="font-family:Arial,sans-serif;color:#14323a">
      <h2 style="margin:0 0 8px">Unclassified items - ${escapeHtml(date)}</h2>
      <p style="margin:0 0 12px">${escapeHtml(summary)}</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr style="background:#0f4c5c;color:#ffffff">${headers.map((header) => `<th style="padding:10px;text-align:left">${header}</th>`).join("")}</tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr style="background:#0f4c5c;color:#ffffff"><th style="padding:10px;text-align:left">Total items</th><td style="padding:10px">${items}</td><td style="padding:10px">${lines}</td><td></td></tr></tfoot>
      </table>
      <p style="margin:12px 0 0;color:#52656c;font-size:12px">From imported sales (active sales) rows with no category. Names are the raw imported item names.</p>
    </div>`,
    text: [
      `Unclassified items - ${date}: ${items}`,
      summary,
      headers.join(" | "),
      ...rows.map((row) => [row.code, row.name, row.lines, row.lastSaleDate].join(" | ")),
      `Total items: ${items} (sales lines: ${lines})`,
    ].join("\n"),
  };
}
