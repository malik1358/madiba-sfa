import { isLikelyEmail, parseEmailList } from "./mailer.js";
import {
  addKsaCalendarDays,
  getKsaDateString,
  getKsaWeekdayIndexForDateString,
} from "./workdayActivity.js";

export const SKU_PAID_CLEAN_AGING_EMAIL_KEY_PREFIX = "sku_paid_clean_aging_email:";
export const SKU_PAID_CLEAN_AGING_EMAIL_SNAPSHOT_KEY = "sku_paid_clean_aging_email_snapshot_v1";
export const DEFAULT_SKU_PAID_CLEAN_AGING_EMAIL_TO = "malik@pinasz.com";

const HEADER_BG = "#0f4c5c";
const UP_COLOR = "#198754";
const DOWN_COLOR = "#dc3545";
const CURRENT_BG = "#e8f4f6";

const FUNNEL_ROWS = [
  { key: "live", label: "Live sales customers" },
  { key: "sku", label: "Bought more than 15 SKUs" },
  { key: "paid2", label: "…and paid more than 2 times" },
  { key: "clean2", label: "…and no bill above 120 days", emphasize: true },
  { key: "clean3", label: "Same, but paid more than 3 times", emphasize: true },
];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-US");
}

function formatDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text || "-";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

export function skuPaidCleanAgingEmailRecipients(env = {}) {
  const testTo = String(env.SKU_PAID_CLEAN_AGING_EMAIL_TEST_TO || "").trim();
  const override = String(env.SKU_PAID_CLEAN_AGING_EMAIL_TO || "").trim();
  const list = parseEmailList(testTo || override || DEFAULT_SKU_PAID_CLEAN_AGING_EMAIL_TO)
    .filter((email) => isLikelyEmail(email));
  return [...new Set(list)];
}

export function skuPaidCleanAgingEmailCc(env = {}, to = []) {
  if (String(env.SKU_PAID_CLEAN_AGING_EMAIL_TEST_TO || "").trim()) return [];
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  return [...new Set(parseEmailList(env.SKU_PAID_CLEAN_AGING_EMAIL_CC))]
    .filter((email) => isLikelyEmail(email) && !recipients.has(String(email).toLowerCase()));
}

export function skuPaidCleanAgingEmailWeekMonday(dateInput = new Date()) {
  const dateStr = typeof dateInput === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? dateInput
    : getKsaDateString(dateInput instanceof Date ? dateInput : new Date(dateInput));
  const weekday = getKsaWeekdayIndexForDateString(dateStr);
  const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
  return addKsaCalendarDays(dateStr, -daysSinceMonday);
}

export function skuPaidCleanAgingEmailClaimKey(dateInput = new Date()) {
  return `${SKU_PAID_CLEAN_AGING_EMAIL_KEY_PREFIX}${skuPaidCleanAgingEmailWeekMonday(dateInput)}`;
}

function monthChange(current, previous) {
  if (previous == null) return { direction: "flat", color: "#102a43" };
  if (current > previous) return { direction: "up", color: UP_COLOR };
  if (current < previous) return { direction: "down", color: DOWN_COLOR };
  return { direction: "flat", color: "#102a43" };
}

function funnelTable(months = []) {
  const header = months.map((month) => (
    `<th style="padding:8px;border:1px solid ${HEADER_BG};text-align:right;">${escapeHtml(month.label)}</th>`
  )).join("");

  const body = FUNNEL_ROWS.map((row, rowIndex) => {
    const background = rowIndex % 2 === 0 ? "#ffffff" : "#f3fbfb";
    const cells = months.map((month, monthIndex) => {
      const value = Number(month[row.key] || 0);
      const previous = monthIndex > 0 ? Number(months[monthIndex - 1][row.key] || 0) : null;
      const change = month.current || row.emphasize ? monthChange(value, previous) : { color: "#102a43" };
      const cellBg = month.current ? CURRENT_BG : background;
      const weight = row.emphasize || month.current ? "700" : "400";
      return `<td style="padding:8px;border:1px solid #d7e3ea;text-align:right;background:${cellBg};color:${change.color};font-weight:${weight};">${escapeHtml(formatCount(value))}</td>`;
    }).join("");
    return `<tr style="background:${background};">
      <td style="padding:8px;border:1px solid #d7e3ea;${row.emphasize ? "font-weight:700;" : ""}">${escapeHtml(row.label)}</td>
      ${cells}
    </tr>`;
  }).join("");

  return `<table style="border-collapse:collapse;width:100%;font-size:13px;margin:0 0 12px;">
    <thead>
      <tr style="background:${HEADER_BG};color:#fff;">
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:left;">Filter</th>
        ${header}
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>`;
}

function agingNotes(months = []) {
  return months
    .filter((month) => month.outstandingAged)
    .map((month) => `${month.label}: aged from ${formatDate(month.outstandingFileDate)} Tally file`)
    .join("; ");
}

export function buildSkuPaidCleanAgingEmail({
  date = "",
  report = {},
  previous = null,
} = {}) {
  const asOf = String(date || report.asOfDate || "").trim();
  const months = Array.isArray(report.months) ? report.months : [];
  const latest = report.latest || months[months.length - 1] || {};
  const prevClean2 = previous?.clean2;
  const clean2 = Number(latest.clean2 || 0);
  const clean3 = Number(latest.clean3 || 0);
  const weekDelta = prevClean2 == null ? null : clean2 - Number(prevClean2);
  const weekWord = weekDelta == null ? "first send" : weekDelta > 0 ? "up" : weekDelta < 0 ? "down" : "flat";
  const notes = agingNotes(months);

  const subject = `SKU / payment / 120-day funnel weekly (${formatDate(asOf)}): ${clean2} clean, paid >2 (${weekWord})`;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#102a43;line-height:1.45;max-width:860px;">
  <h2 style="margin:0 0 8px;color:${HEADER_BG};">SKU, payment, and 120-day funnel — weekly</h2>
  <p style="margin:0 0 12px;">As of <strong>${escapeHtml(formatDate(asOf))}</strong> (KSA). Building-material customers are left out. Each month is lifetime activity through that month-end; the current month is month-to-date.</p>
  <p style="margin:0 0 16px;">Latest clean counts: <strong>${escapeHtml(formatCount(clean2))}</strong> paid more than 2 times, <strong>${escapeHtml(formatCount(clean3))}</strong> paid more than 3 times.${
    prevClean2 == null
      ? ""
      : ` Last email clean paid &gt;2: <strong>${escapeHtml(formatCount(prevClean2))}</strong>.`
  }</p>
  ${funnelTable(months)}
  <p style="margin:12px 0 0;font-size:12px;color:#627d98;">More than 15 SKUs means 16 or more distinct item codes on positive sales lines. Paid times counts distinct Receipt and JV-Collection vouchers. A customer with no outstanding still qualifies for the 120-day rows. Building-material books (Zia / Asrar), named BM customers, 1020/1020C, and BM-only sales mix are excluded.${
    notes ? ` Aging sources: ${escapeHtml(notes)}.` : ""
  }</p>
</div>`;

  const textLines = [
    `SKU, payment, and 120-day funnel weekly — ${formatDate(asOf)} (KSA)`,
    "Building-material customers excluded.",
    `Latest clean paid >2: ${clean2}`,
    `Latest clean paid >3: ${clean3}`,
    "",
    ["Filter", ...months.map((month) => month.label)].join("\t"),
    ...FUNNEL_ROWS.map((row) => [row.label, ...months.map((month) => month[row.key] || 0)].join("\t")),
  ];

  return {
    subject,
    html,
    text: textLines.join("\n"),
    asOfDate: asOf,
    clean2,
    clean3,
    weekWord,
  };
}
