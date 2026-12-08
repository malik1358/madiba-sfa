import { resolveAppOrigin } from "./inactivityEmail.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { PROMOTER_SALESMAN_OVERLAP_GAP_MINUTES } from "./promoterSalesmanOverlap.js";

export const PROMOTER_SALESMAN_OVERLAP_EMAIL_KEY_PREFIX = "promoter_salesman_overlap_email:";
export const DEFAULT_PROMOTER_SALESMAN_OVERLAP_EMAIL_TO = [
  "malik@pinasz.com",
  "fazlur.rahiman@noorshukran.com",
];
export const PROMOTER_SALESMAN_OVERLAP_EMAIL_ROW_LIMIT = 200;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text || "-";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

function formatEntry(type, outcome) {
  const label = String(type || "").replace(/_/g, " ").trim() || "-";
  const result = String(outcome || "").replace(/_/g, " ").trim();
  return result ? `${label} · ${result}` : label;
}

function formatDistance(meters) {
  if (meters == null || !Number.isFinite(Number(meters))) return "-";
  return `${Math.round(Number(meters))} m`;
}

export function promoterSalesmanOverlapEmailRecipients(env = {}) {
  const testTo = String(env.PROMOTER_SALESMAN_OVERLAP_EMAIL_TEST_TO || "").trim();
  const override = String(env.PROMOTER_SALESMAN_OVERLAP_EMAIL_TO || "").trim();
  const list = parseEmailList(testTo || override || DEFAULT_PROMOTER_SALESMAN_OVERLAP_EMAIL_TO.join(","))
    .filter((email) => isLikelyEmail(email));
  return [...new Set(list)];
}

export function buildPromoterSalesmanOverlapReportUrl(env = process.env) {
  return `${resolveAppOrigin(env)}/management/daily-visit-report`;
}

function overlapTable(rows = []) {
  const body = (rows || []).map((row, index) => `<tr style="background:${index % 2 ? "#ecfdf5" : "#ffffff"}">
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.salesmanName || row.salesmanCode || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(`${row.customerCode || ""} ${row.customerName || ""}`.trim() || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.promoterTime || "-")}<br/><span style="color:#64748b;font-size:11px;">${escapeHtml(formatEntry(row.promoterEntryType, row.promoterOutcome))}</span></td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.salesmanTime || "-")}<br/><span style="color:#64748b;font-size:11px;">${escapeHtml(formatEntry(row.salesmanEntryType, row.salesmanOutcome))}</span></td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;font-weight:600;">${escapeHtml(String(row.gapMinutes ?? "-"))}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;">${escapeHtml(formatDistance(row.distanceMeters))}</td>
    </tr>`).join("");

  return `<table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 12px;">
    <thead>
      <tr style="background:#0f4c5c;color:#fff;">
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Salesman</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Customer</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Promoter (KSA)</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Salesman (KSA)</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">Gap (min)</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">GPS distance</th>
      </tr>
    </thead>
    <tbody>${body || `<tr><td colspan="6" style="padding:10px;border:1px solid #d7e3ea;">No overlaps.</td></tr>`}</tbody>
  </table>`;
}

export function buildPromoterSalesmanOverlapEmail({
  date = "",
  rows = [],
  env = {},
  maxGapMinutes = PROMOTER_SALESMAN_OVERLAP_GAP_MINUTES,
  rowLimit = PROMOTER_SALESMAN_OVERLAP_EMAIL_ROW_LIMIT,
} = {}) {
  const allRows = Array.isArray(rows) ? rows : [];
  const limited = allRows.slice(0, Math.max(0, Number(rowLimit) || PROMOTER_SALESMAN_OVERLAP_EMAIL_ROW_LIMIT));
  const truncated = allRows.length > limited.length;
  const reportUrl = buildPromoterSalesmanOverlapReportUrl(env);
  const dateLabel = formatDate(date);
  const within15 = allRows.filter((row) => Number(row.gapMinutes) <= 15).length;

  const subject = allRows.length
    ? `Promoter + salesman same-customer visits · ${dateLabel} · ${allRows.length} within ${maxGapMinutes} min`
    : `Promoter + salesman same-customer visits · ${dateLabel} · none`;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;line-height:1.45;">
    <h1 style="font-size:20px;margin:0 0 8px;color:#0f4c5c;">Promoter + salesman same-customer visits</h1>
    <p style="margin:0 0 12px;font-size:13px;color:#475569;">
      Product promoter and a salesman logged the same customer within ${escapeHtml(String(maxGapMinutes))} minutes
      on ${escapeHtml(dateLabel)} (KSA). Visit reports, prospect follow-ups, and orders count.
    </p>
    <p style="margin:0 0 14px;font-size:13px;">
      <strong>${allRows.length}</strong> overlaps ·
      <strong>${within15}</strong> within 15 minutes
    </p>
    ${truncated ? `<p style="margin:0 0 12px;font-size:12px;color:#b45309;">Showing the first ${limited.length} of ${allRows.length} rows.</p>` : ""}
    ${overlapTable(limited)}
    <p style="margin:12px 0 0;font-size:12px;color:#64748b;">
      GPS distance is straight-line between the two phones when both pins exist. Large distances usually mean a remote save, not a joint visit.
    </p>
    <p style="margin:18px 0 0;font-size:12px;">
      <a href="${escapeHtml(reportUrl)}">Open Daily Visit Report</a>
    </p>
  </div>`;

  const textLines = [
    `Promoter + salesman same-customer visits — ${dateLabel} (KSA)`,
    `${allRows.length} overlaps within ${maxGapMinutes} minutes · ${within15} within 15 minutes`,
    truncated ? `Showing first ${limited.length} of ${allRows.length} rows.` : "",
    "Salesman | Customer | Promoter time | Salesman time | Gap (min) | GPS distance",
    ...limited.map((row) => [
      row.salesmanName || row.salesmanCode || "-",
      `${row.customerCode || ""} ${row.customerName || ""}`.trim() || "-",
      `${row.promoterTime || "-"} ${formatEntry(row.promoterEntryType, row.promoterOutcome)}`,
      `${row.salesmanTime || "-"} ${formatEntry(row.salesmanEntryType, row.salesmanOutcome)}`,
      `${row.gapMinutes ?? "-"}`,
      formatDistance(row.distanceMeters),
    ].join(" | ")),
    reportUrl,
  ].filter(Boolean);

  return {
    subject,
    html,
    text: textLines.join("\n"),
    lineCount: allRows.length,
    truncated,
  };
}
