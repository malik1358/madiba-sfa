import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { localRepeatAverageSourceLabel } from "./localRepeatOrder.js";

export const DEFAULT_LOCAL_REPEAT_ORDER_EMAIL_TO = [
  "malik@pinasz.com",
].join(",");

export const DEFAULT_LOCAL_REPEAT_ORDER_EMAIL_CC = [
  "fazlur.rahiman@noorshukran.com",
  "vinit.kulkarni@noorshukran.com",
];

export const LOCAL_REPEAT_ORDER_EMAIL_KEY_PREFIX = "local_repeat_order_email:";

const HEADER_BG = "#0f4c5c";
const ZEBRA = "#f4f8f9";
const MAX_ROWS = 200;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatQty(value) {
  if (value == null || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return amount.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function formatCover(value) {
  if (value == null || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function localRepeatOrderEmailRecipients(env = {}) {
  const override = String(env.LOCAL_REPEAT_ORDER_EMAIL_TO || "").trim();
  const testTo = String(env.LOCAL_REPEAT_ORDER_EMAIL_TEST_TO || "").trim();
  const base = testTo || override || DEFAULT_LOCAL_REPEAT_ORDER_EMAIL_TO;
  return [...new Set(parseEmailList(base).filter((email) => isLikelyEmail(email)))];
}

export function localRepeatOrderEmailCc(env = {}, to = []) {
  if (String(env.LOCAL_REPEAT_ORDER_EMAIL_TEST_TO || "").trim()) return [];
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  const list = [
    ...DEFAULT_LOCAL_REPEAT_ORDER_EMAIL_CC,
    ...parseEmailList(env.LOCAL_REPEAT_ORDER_EMAIL_CC),
  ].filter((email) => isLikelyEmail(email) && !recipients.has(email.toLowerCase()));
  return [...new Set(list)];
}

export function buildLocalRepeatOrderEmail({
  date = "",
  stockDate = "",
  rows = [],
  summary = {},
  reportUrl = "",
} = {}) {
  const reorderRows = (rows || []).filter((row) => row?.needsReorder !== false);
  const listed = reorderRows.slice(0, MAX_ROWS);
  const itemCount = Number(summary?.reorderCount ?? reorderRows.length) || listed.length;
  const suggestedTotal = Number(summary?.suggestedQtyTotal);
  const suggestedLabel = Number.isFinite(suggestedTotal)
    ? formatQty(suggestedTotal)
    : formatQty(listed.reduce((sum, row) => sum + Number(row?.suggestedQty || 0), 0));

  const headers = [
    "Item code",
    "Item",
    "Category",
    "Avg monthly",
    "Source",
    "Stock",
    "Cover mo",
    "Suggest qty",
  ];

  const body = listed.map((row, index) => {
    const background = index % 2 ? ZEBRA : "#ffffff";
    const cells = [
      escapeHtml(row.itemCode),
      escapeHtml(row.itemName),
      escapeHtml(row.category || ""),
      escapeHtml(formatQty(row.averageMonthly)),
      escapeHtml(row.averageSourceLabel || localRepeatAverageSourceLabel(row.averageSource)),
      escapeHtml(formatQty(row.stockQty)),
      escapeHtml(formatCover(row.coverMonths)),
      escapeHtml(formatQty(row.suggestedQty)),
    ];
    return `<tr style="background:${background}">${cells.map((cell) => `<td style="padding:8px;border:1px solid #d7e4e8">${cell}</td>`).join("")}</tr>`;
  }).join("");

  const stockNote = stockDate ? ` EOD stock date ${stockDate}.` : "";
  const moreNote = reorderRows.length > MAX_ROWS
    ? ` Showing first ${MAX_ROWS} of ${reorderRows.length} lines.`
    : "";
  const link = String(reportUrl || "").trim()
    ? `<p style="margin:12px 0 0"><a href="${escapeHtml(reportUrl)}">Open Repeat Order screen</a></p>`
    : "";

  const summaryText = `Local items (non-A0, excluding building material) below one month of average sales: ${itemCount}. Suggested reorder qty total: ${suggestedTotal}.`;

  return {
    subject: `Local repeat order - ${date} (${itemCount})`,
    html: `<div style="font-family:Arial,sans-serif;color:#14323a">
      <h2 style="margin:0 0 8px">Local repeat order - ${escapeHtml(date)}</h2>
      <p style="margin:0 0 12px">${escapeHtml(summaryText)}${escapeHtml(stockNote)}${escapeHtml(moreNote)}</p>
      <p style="margin:0 0 12px;color:#52656c;font-size:12px">Average = max(7d×4, 15d×2, 30d, highest month in last 12 months). Target cover = 1 month of that average.</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr style="background:${HEADER_BG};color:#ffffff">${headers.map((header) => `<th style="padding:10px;text-align:left">${header}</th>`).join("")}</tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr style="background:${HEADER_BG};color:#ffffff">
          <th style="padding:10px;text-align:left" colspan="7">Total suggested qty</th>
          <td style="padding:10px">${escapeHtml(suggestedLabel)}</td>
        </tr></tfoot>
      </table>
      ${link}
    </div>`,
    text: [
      `Local repeat order - ${date}: ${itemCount}`,
      summaryText + stockNote + moreNote,
      "Average = max(7d×4, 15d×2, 30d, highest month in last 12 months). Target = 1 month.",
      headers.join(" | "),
      ...listed.map((row) => [
        row.itemCode,
        row.itemName,
        row.category || "",
        formatQty(row.averageMonthly),
        row.averageSourceLabel || localRepeatAverageSourceLabel(row.averageSource),
        formatQty(row.stockQty),
        formatCover(row.coverMonths),
        formatQty(row.suggestedQty),
      ].join(" | ")),
      `Total suggested qty: ${suggestedLabel}`,
      reportUrl || "",
    ].filter(Boolean).join("\n"),
  };
}
