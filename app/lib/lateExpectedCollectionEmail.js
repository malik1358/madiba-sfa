import { addDaysToDateKey } from "./scheduleDateWindow.js";
import { normalizeCode } from "./outstanding.js";

export const LATE_EXPECTED_COLLECTION_EMAIL_CLAIM_PREFIX = "late_expected_collection_email:";
export const LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS = 8;

export const DEFAULT_LATE_EXPECTED_COLLECTION_EMAIL_TO = [
  "malik@pinasz.com",
  "sohail.budhiya@noorshukran.com",
  "fazlur.rahiman@noorshukran.com",
];

function parseEmailList(raw) {
  return String(raw || "")
    .split(/[,\s;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item));
}

export function resolveLateExpectedCollectionEmailRecipients(env = process.env) {
  const testTo = parseEmailList(env?.LATE_EXPECTED_COLLECTION_EMAIL_TEST_TO);
  if (testTo.length) {
    return { to: [...new Set(testTo)], isTest: true };
  }
  const configured = parseEmailList(env?.LATE_EXPECTED_COLLECTION_EMAIL_TO);
  const to = configured.length ? configured : DEFAULT_LATE_EXPECTED_COLLECTION_EMAIL_TO;
  return { to: [...new Set(to)], isTest: false };
}

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatSar(value) {
  return Number(value || 0).toLocaleString("en-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function daysBetweenIso(earlierIso, laterIso) {
  const a = String(earlierIso || "").slice(0, 10);
  const b = String(laterIso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor(ms / 86_400_000));
}

function lookupLastVisit(lastVisitByCode, customerCode) {
  if (!lastVisitByCode) return "";
  const raw = normalizeCode(customerCode);
  if (!raw) return "";
  const bare = raw.replace(/C$/, "");
  const candidates = [raw, bare, bare ? `${bare}C` : ""].filter(Boolean);
  let best = "";
  for (const key of candidates) {
    const val = lastVisitByCode instanceof Map
      ? lastVisitByCode.get(key)
      : lastVisitByCode[key];
    const date = String(val || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && (!best || date > best)) {
      best = date;
    }
  }
  return best;
}

/**
 * Group Expected Collection Late rows by customer, exclude customers who paid
 * within `paidWithinDays` of `asOf`, and attach oldest invoice age + last visit.
 */
export function buildLateExpectedCollectionCustomerRows(lateRows = [], {
  asOf = "",
  paidWithinDays = LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS,
  lastVisitByCode = new Map(),
} = {}) {
  const asOfDay = String(asOf || "").slice(0, 10);
  const cutoffDate = asOfDay && Number.isFinite(Number(paidWithinDays)) && Number(paidWithinDays) >= 0
    ? addDaysToDateKey(asOfDay, -Math.floor(Number(paidWithinDays)))
    : "";

  const byCustomer = new Map();
  (Array.isArray(lateRows) ? lateRows : []).forEach((row) => {
    const code = normalizeCode(row?.customerCode);
    if (!code) return;
    const bm = Number(row?.bmValue) || 0;
    const rest = Number(row?.restValue) || 0;
    const amount = bm + rest;
    const invDate = String(row?.invoiceDate || "").slice(0, 10);
    const payDate = String(row?.approxPayDate || "").slice(0, 10);
    const lastReceipt = String(row?.lastReceiptDate || "").slice(0, 10);

    let entry = byCustomer.get(code);
    if (!entry) {
      entry = {
        customerCode: code,
        customerName: String(row?.customerName || "").trim() || code,
        salesmanName: String(row?.salesmanName || row?.salesmanCode || "").trim() || "—",
        invCount: 0,
        lateSar: 0,
        avgDays: Number.isFinite(Number(row?.avgDays)) ? Number(row.avgDays) : null,
        oldestInvoiceDate: invDate,
        earliestExpectedPayDate: payDate,
        lastPaymentDate: lastReceipt,
        lastVisitDate: lookupLastVisit(lastVisitByCode, code),
      };
      byCustomer.set(code, entry);
    }

    entry.invCount += 1;
    entry.lateSar += amount;
    if (invDate && (!entry.oldestInvoiceDate || invDate < entry.oldestInvoiceDate)) {
      entry.oldestInvoiceDate = invDate;
    }
    if (payDate && (!entry.earliestExpectedPayDate || payDate < entry.earliestExpectedPayDate)) {
      entry.earliestExpectedPayDate = payDate;
    }
    if (lastReceipt && (!entry.lastPaymentDate || lastReceipt > entry.lastPaymentDate)) {
      entry.lastPaymentDate = lastReceipt;
    }
  });

  const customers = [];
  let excludedRecentPayersCount = 0;
  let excludedRecentPayersSar = 0;

  for (const entry of byCustomer.values()) {
    entry.lateSar = money(entry.lateSar);
    entry.oldestInvoiceDays = daysBetweenIso(entry.oldestInvoiceDate, asOfDay);
    const paidRecently = Boolean(
      cutoffDate
      && /^\d{4}-\d{2}-\d{2}$/.test(entry.lastPaymentDate)
      && entry.lastPaymentDate >= cutoffDate,
    );
    if (paidRecently) {
      excludedRecentPayersCount += 1;
      excludedRecentPayersSar += entry.lateSar;
    } else {
      customers.push(entry);
    }
  }

  customers.sort((a, b) => (b.lateSar - a.lateSar) || a.customerCode.localeCompare(b.customerCode));

  const totalInvoices = customers.reduce((sum, row) => sum + row.invCount, 0);
  const totalLateSar = money(customers.reduce((sum, row) => sum + row.lateSar, 0));

  return {
    asOf: asOfDay,
    cutoffDate,
    customers,
    excludedRecentPayersCount,
    excludedRecentPayersSar: money(excludedRecentPayersSar),
    totalInvoices,
    totalLateSar,
  };
}

export function buildLateExpectedCollectionEmail({
  reportDate = "",
  customers = [],
  excludedRecentPayersCount = 0,
  excludedRecentPayersSar = 0,
  totalInvoices = 0,
  totalLateSar = 0,
  paidWithinDays = LATE_EXPECTED_COLLECTION_PAID_WITHIN_DAYS,
  isTest = false,
} = {}) {
  const count = customers.length;
  const prefix = isTest ? "[TEST] " : "";
  const subject = `${prefix}Customers with the most probability of getting the collection — ${reportDate} (${count} customers, ${formatSar(totalLateSar)} SAR)`;

  const rowsHtml = customers.map((row, index) => {
    const bg = index % 2 === 1 ? "#f8fafc" : "#ffffff";
    return `
      <tr style="background:${bg};">
        <td style="padding:7px 8px; border:1px solid #cbd5e1; text-align:right; color:#475569;">${index + 1}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; font-weight:600; color:#0f172a; white-space:nowrap;">${escapeHtml(row.customerCode)}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; color:#0f172a;">${escapeHtml(row.customerName)}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; color:#334155;">${escapeHtml(row.salesmanName)}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; text-align:right;">${row.invCount}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; text-align:right; font-weight:700; color:#991b1b; white-space:nowrap;">${formatSar(row.lateSar)}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; text-align:right;">${row.avgDays != null ? row.avgDays : "—"}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; white-space:nowrap;">${escapeHtml(row.oldestInvoiceDate || "—")}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; text-align:right; font-weight:600; color:#b45309;">${row.oldestInvoiceDays != null ? row.oldestInvoiceDays : "—"}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; white-space:nowrap; color:#991b1b;">${escapeHtml(row.earliestExpectedPayDate || "—")}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; white-space:nowrap;">${escapeHtml(row.lastPaymentDate || "—")}</td>
        <td style="padding:7px 8px; border:1px solid #cbd5e1; white-space:nowrap;">${escapeHtml(row.lastVisitDate || "—")}</td>
      </tr>`;
  }).join("");

  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif; color:#0f172a; font-size:13px; line-height:1.45;">
    <h2 style="margin:0 0 8px; color:#0f4c5c; font-size:18px;">Customers with the most probability of getting the collection</h2>
    <p style="margin:0 0 12px; color:#334155;">
      Good customers who normally pay on time, are now past their expected pay date, and have <strong>not paid in the last ${paidWithinDays} days</strong>.
      If someone visits these customers now, there is the highest possibility of getting the money.
    </p>
    <p style="margin:0 0 14px; padding:10px 12px; background:#f0fdfa; border-left:4px solid #0f4c5c; color:#0f172a;">
      <strong>As of:</strong> ${escapeHtml(reportDate)} &nbsp;|&nbsp;
      <strong>Customers:</strong> ${count} &nbsp;|&nbsp;
      <strong>Late invoices:</strong> ${totalInvoices} &nbsp;|&nbsp;
      <strong>Total Late (BM + Rest):</strong> ${formatSar(totalLateSar)} SAR<br/>
      <span style="color:#475569; font-size:12px;">Excluded ${excludedRecentPayersCount} customer(s) (${formatSar(excludedRecentPayersSar)} SAR) who already paid in the last ${paidWithinDays} days.</span>
    </p>
    <table style="border-collapse:collapse; width:100%; font-size:12px;">
      <thead>
        <tr style="background:#0f4c5c; color:#ffffff;">
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:right;">#</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Code</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Customer</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Salesman</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:right;">Inv</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:right;">Late SAR</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:right;">Days used</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Oldest inv</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:right;">Oldest inv days</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Expected pay</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Last payment</th>
          <th style="padding:8px; border:1px solid #0f4c5c; text-align:left;">Last visit (anyone)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || `<tr><td colspan="12" style="padding:12px; border:1px solid #cbd5e1; text-align:center; color:#64748b;">No late customers matching this filter today.</td></tr>`}
      </tbody>
      <tfoot>
        <tr style="background:#e2e8f0; font-weight:700; color:#0f172a;">
          <td colspan="4" style="padding:8px; border:1px solid #cbd5e1;">Total</td>
          <td style="padding:8px; border:1px solid #cbd5e1; text-align:right;">${totalInvoices}</td>
          <td style="padding:8px; border:1px solid #cbd5e1; text-align:right;">${formatSar(totalLateSar)}</td>
          <td colspan="6" style="padding:8px; border:1px solid #cbd5e1;"></td>
        </tr>
      </tfoot>
    </table>
    <p style="margin:14px 0 0; color:#64748b; font-size:11px;">
      Source: Expected Collection (Late bucket, BM + Rest) excluding customers with a Tally receipt in the last ${paidWithinDays} days.
      View full details on <a href="https://madiba-sfa.vercel.app/management/expected-collection" style="color:#0f4c5c;">Expected Collection</a>.
    </p>
  </div>`;

  const textLines = [
    `Customers with the most probability of getting the collection (${reportDate})`,
    `Good customers who normally pay on time, are now past their expected pay date, and have not paid in the last ${paidWithinDays} days.`,
    `Customers: ${count} | Late invoices: ${totalInvoices} | Total Late (BM + Rest): ${formatSar(totalLateSar)} SAR`,
    `Excluded ${excludedRecentPayersCount} customer(s) (${formatSar(excludedRecentPayersSar)} SAR) who paid in the last ${paidWithinDays} days.`,
    "",
    ...customers.map((row, index) => (
      `${index + 1}. ${row.customerCode} ${row.customerName} | ${row.salesmanName} | Inv: ${row.invCount} | Late: ${formatSar(row.lateSar)} SAR | Days used: ${row.avgDays ?? "-"} | Oldest inv: ${row.oldestInvoiceDate} (${row.oldestInvoiceDays ?? "-"}d) | Expected pay: ${row.earliestExpectedPayDate} | Last pay: ${row.lastPaymentDate || "-"} | Last visit: ${row.lastVisitDate || "-"}`
    )),
  ];

  return { subject, html, text: textLines.join("\n") };
}
