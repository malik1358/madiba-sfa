import { resolveAppOrigin } from "./inactivityEmail.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { formatKsaDateTime, formatKsaTime } from "./workdayActivity.js";

export const INVOICE_UPLOAD_TIMING_EMAIL_KEY_PREFIX = "invoice_upload_timing_email:";
export const DEFAULT_INVOICE_UPLOAD_TIMING_EMAIL_TO = "malik@pinasz.com";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAmount(value) {
  if (value == null || value === "") return "—";
  return Number(value || 0).toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text || "-";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

export function invoiceUploadTimingEmailClaimKey(date) {
  return `${INVOICE_UPLOAD_TIMING_EMAIL_KEY_PREFIX}${String(date || "").trim().slice(0, 10)}`;
}

export function invoiceUploadTimingEmailRecipients(env = {}) {
  const testTo = String(env.INVOICE_UPLOAD_TIMING_EMAIL_TEST_TO || "").trim();
  const override = String(env.INVOICE_UPLOAD_TIMING_EMAIL_TO || "").trim();
  const list = parseEmailList(testTo || override || DEFAULT_INVOICE_UPLOAD_TIMING_EMAIL_TO)
    .filter((email) => isLikelyEmail(email));
  return [...new Set(list)];
}

export function buildInvoiceUploadTimingReportUrl(env = process.env) {
  return `${resolveAppOrigin(env)}/management/invoice-upload-timing`;
}

function uploadTable(rows = []) {
  const body = (rows || []).map((row) => `<tr>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;">${escapeHtml(row.sequence)}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(formatKsaDateTime(row.uploadedAtIso))}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.gapFromPrevious || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.timeToMake || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.orderNumber || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.invoiceFileNumber || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(`${row.customerCode || ""} ${row.customerName || ""}`.trim() || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.salesmanName || "-")}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;">${escapeHtml(formatAmount(row.amountExclVat))}</td>
    </tr>`).join("");

  return `<table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 12px;">
    <thead>
      <tr style="background:#0f4c5c;color:#fff;">
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">#</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Uploaded (KSA)</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Gap from previous</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Time to make</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Order</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Invoice file</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Customer</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Salesman</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">Amount excl. VAT</th>
      </tr>
    </thead>
    <tbody>${body || `<tr><td colspan="9" style="padding:10px;border:1px solid #d7e3ea;">No uploads.</td></tr>`}</tbody>
  </table>`;
}

/**
 * One email body for a single uploader's invoice uploads that day.
 */
export function buildInvoiceUploadTimingUserEmail({
  date = "",
  person = null,
  rows = [],
  env = {},
} = {}) {
  const dateLabel = formatDate(date);
  const name = String(person?.uploaderName || "Unknown").trim() || "Unknown";
  const code = String(person?.uploaderCode || "").trim();
  const uploadCount = Number(person?.uploadCount || rows.length || 0);
  const reportUrl = buildInvoiceUploadTimingReportUrl(env);
  const firstAt = formatKsaTime(person?.firstUploadAtIso);
  const lastAt = formatKsaTime(person?.lastUploadAtIso);

  const subject = `Invoice upload timing · ${name} · ${dateLabel} · ${uploadCount} upload${uploadCount === 1 ? "" : "s"} · avg gap ${person?.avgGap || "-"}`;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;line-height:1.45;">
    <h1 style="font-size:20px;margin:0 0 8px;color:#0f4c5c;">Invoice upload timing</h1>
    <p style="margin:0 0 12px;font-size:13px;color:#475569;">
      ${escapeHtml(name)}${code ? ` (${escapeHtml(code)})` : ""} — invoice PDFs uploaded on ${escapeHtml(dateLabel)} (KSA).
    </p>
    <p style="margin:0 0 14px;font-size:13px;">
      <strong>${uploadCount}</strong> uploads ·
      First <strong>${escapeHtml(firstAt)}</strong> ·
      Last <strong>${escapeHtml(lastAt)}</strong> ·
      Span <strong>${escapeHtml(person?.span || "-")}</strong> ·
      Avg gap <strong>${escapeHtml(person?.avgGap || "-")}</strong> ·
      Median gap <strong>${escapeHtml(person?.medianGap || "-")}</strong> ·
      Min/Max <strong>${escapeHtml(person?.minGap || "-")}</strong> / <strong>${escapeHtml(person?.maxGap || "-")}</strong> ·
      Avg time to make <strong>${escapeHtml(person?.avgTimeToMake || "-")}</strong>
    </p>
    ${uploadTable(rows)}
    <p style="margin:18px 0 0;font-size:12px;">
      <a href="${escapeHtml(reportUrl)}">Open Invoice Upload Timing</a>
    </p>
  </div>`;

  const textLines = [
    `Invoice upload timing — ${name}${code ? ` (${code})` : ""} — ${dateLabel} (KSA)`,
    `${uploadCount} uploads · First ${firstAt} · Last ${lastAt} · Span ${person?.span || "-"} · Avg gap ${person?.avgGap || "-"} · Median ${person?.medianGap || "-"} · Min/Max ${person?.minGap || "-"} / ${person?.maxGap || "-"} · Avg time to make ${person?.avgTimeToMake || "-"}`,
    "# | Uploaded (KSA) | Gap | Time to make | Order | Invoice | Customer | Salesman | Amount",
    ...(rows || []).map((row) => [
      row.sequence,
      formatKsaDateTime(row.uploadedAtIso),
      row.gapFromPrevious || "-",
      row.timeToMake || "-",
      row.orderNumber || "-",
      row.invoiceFileNumber || "-",
      `${row.customerCode || ""} ${row.customerName || ""}`.trim() || "-",
      row.salesmanName || "-",
      formatAmount(row.amountExclVat),
    ].join(" | ")),
    reportUrl,
  ];

  return {
    subject,
    html,
    text: textLines.join("\n"),
    uploadCount,
    uploaderName: name,
    userId: person?.userId || "",
  };
}
