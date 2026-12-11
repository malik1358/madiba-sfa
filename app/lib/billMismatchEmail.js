import { resolveAppOrigin } from "./inactivityEmail.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { getKsaDateString } from "./workdayActivity.js";

export const BILL_MISMATCH_EMAIL_KEY_PREFIX = "bill_mismatch_email:";
export const DEFAULT_BILL_MISMATCH_EMAIL_TO = [
  "badrish.thapliyal@noorshukran.com",
  "vinit.kulkarni@noorshukran.com",
  "kewlani@noorshukran.com",
  "malik@pinasz.com",
];
export const BILL_MISMATCH_EMAIL_ROW_LIMIT = 300;

const BILL_MISMATCH_TYPE_LABELS = {
  ref_missing: "Not in sales data",
  ref_reversed: "Reversed in SFA",
  ref_day_incomplete: "Sales day incomplete",
  ref_other_customer: "Sales under another customer",
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", {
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

function typeLabel(type) {
  return BILL_MISMATCH_TYPE_LABELS[type] || String(type || "-");
}

/** Recipients for the daily Bill Mismatch digest. Test overrides skip the default list. */
export function billMismatchEmailRecipients(env = {}) {
  const testTo = parseEmailList(env.BILL_MISMATCH_EMAIL_TEST_TO);
  if (testTo.length) return [...new Set(testTo)];
  const override = parseEmailList(env.BILL_MISMATCH_EMAIL_TO);
  const list = override.length ? override : DEFAULT_BILL_MISMATCH_EMAIL_TO;
  return [...new Set(list.filter((email) => isLikelyEmail(email)))];
}

export function summarizeBillMismatches(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  const byType = {};
  list.forEach((row) => {
    const key = row.mismatch_type || "other";
    if (!byType[key]) byType[key] = { count: 0, pending: 0 };
    byType[key].count += 1;
    byType[key].pending = roundMoney(byType[key].pending + Number(row.pending_amount || 0));
  });
  return {
    count: list.length,
    pending: roundMoney(list.reduce((total, row) => total + Number(row.pending_amount || 0), 0)),
    byType,
  };
}

function mismatchTable(rows = [], totals) {
  const body = rows.map((row, index) => {
    const zebra = index % 2 === 1 ? "background:#f3f8fa;" : "";
    const cell = `padding:6px 8px;border:1px solid #d7e3ea;${zebra}`;
    return `<tr>
      <td style="${cell}">${escapeHtml(formatDate(row.bill_date))}</td>
      <td style="${cell}">${escapeHtml(row.bill_ref || "-")}</td>
      <td style="${cell}">${escapeHtml(`${row.customer_code || ""} ${row.customer_name || ""}`.trim() || "-")}</td>
      <td style="${cell}">${escapeHtml(row.salesman_name || "-")}</td>
      <td style="${cell}text-align:right;">${escapeHtml(formatMoney(row.pending_amount))}</td>
      <td style="${cell}text-align:right;">${escapeHtml(String(row.invoice_days ?? "-"))}</td>
      <td style="${cell}">${escapeHtml(typeLabel(row.mismatch_type))}</td>
      <td style="${cell}">${escapeHtml(row.note || "-")}</td>
    </tr>`;
  }).join("");

  const total = `<tr style="background:#e6f0f3;font-weight:700;">
      <td colspan="4" style="padding:6px 8px;border:1px solid #d7e3ea;">Total (${escapeHtml(String(totals.count))} bills)</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;">${escapeHtml(formatMoney(totals.pending))}</td>
      <td colspan="3" style="padding:6px 8px;border:1px solid #d7e3ea;"></td>
    </tr>`;

  return `<table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 12px;">
    <thead>
      <tr style="background:#0f4c5c;color:#fff;">
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Bill date</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Bill ref</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Customer</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Salesman</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">Pending (SAR, incl. VAT)</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:right;">Days</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Type</th>
        <th style="padding:8px;border:1px solid #0f4c5c;text-align:left;">Note</th>
      </tr>
    </thead>
    <tbody>${body}${total}</tbody>
  </table>`;
}

/**
 * Daily digest of Tally open bills that SFA cannot match to a sale
 * (Outstanding Compare → Bill mismatch). Reads the saved reconcile dataset rows.
 */
export function buildBillMismatchEmail({
  rows = [],
  builtAt = "",
  now = new Date(),
  env = {},
  rowLimit = BILL_MISMATCH_EMAIL_ROW_LIMIT,
} = {}) {
  const all = Array.isArray(rows) ? rows : [];
  const totals = summarizeBillMismatches(all);
  const limited = all.slice(0, Math.max(0, Number(rowLimit) || BILL_MISMATCH_EMAIL_ROW_LIMIT));
  const truncated = all.length > limited.length;
  const reportDate = formatDate(getKsaDateString(now));
  const reportUrl = `${resolveAppOrigin(env)}/management/outstanding-compare`;
  const builtLabel = builtAt
    ? new Date(builtAt).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", hour12: false })
    : "-";

  const subject = `Bill mismatch · ${reportDate} · ${totals.count} bills · ${formatMoney(totals.pending)} SAR`;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;line-height:1.45;">
    <h1 style="font-size:20px;margin:0 0 8px;color:#0f4c5c;">Bill mismatch: Tally open bills not in sales</h1>
    <p style="margin:0 0 12px;font-size:13px;color:#475569;">
      These bills are open in Tally's outstanding file, but SFA has no matching sale. Upload the missing sales
      (or fix the Tally reference), then recalculate Outstanding Compare.
      Report: <a href="${escapeHtml(reportUrl)}">Outstanding Compare</a>.
    </p>
    <p style="margin:0 0 14px;font-size:13px;">
      <strong>${escapeHtml(String(totals.count))}</strong> bills ·
      Pending <strong>${escapeHtml(formatMoney(totals.pending))}</strong> SAR ·
      Data built ${escapeHtml(builtLabel)} (KSA)
    </p>
    ${limited.length
      ? mismatchTable(limited, totals)
      : `<p style="margin:0 0 12px;font-size:13px;">No bill mismatches.</p>`}
    ${truncated ? `<p style="margin:8px 0 0;font-size:12px;color:#64748b;">Showing first ${limited.length} of ${all.length} bills.</p>` : ""}
  </div>`;

  const textRows = limited.map((row) => [
    formatDate(row.bill_date),
    row.bill_ref || "-",
    `${row.customer_code || ""} ${row.customer_name || ""}`.trim(),
    row.salesman_name || "-",
    formatMoney(row.pending_amount),
    typeLabel(row.mismatch_type),
  ].join(" | "));

  return {
    subject,
    html,
    text: [
      "Bill mismatch: Tally open bills not in sales",
      `Date: ${reportDate}`,
      `Bills: ${totals.count}`,
      `Pending: ${formatMoney(totals.pending)} SAR`,
      "",
      ...textRows,
      "",
      `Open: ${reportUrl}`,
    ].join("\n"),
    totals,
  };
}
