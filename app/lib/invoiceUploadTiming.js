import { formatPendingDuration, pendingOrderTimeToMakeSeconds } from "./pendingOrderTimeToMake.js";
import { formatSalesOrderNumber } from "./salesOrderNumber.js";
import { resolveInvoiceFileNumberFromMeta } from "./warehouseInvoiceRecipients.js";
import { getKsaDateString, ksaDayBounds } from "./workdayActivity.js";

function normalizeText(value) {
  return String(value || "").trim();
}

function avg(nums) {
  if (!nums.length) return null;
  return nums.reduce((sum, value) => sum + value, 0) / nums.length;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function formatUploadGapDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "-";
  return formatPendingDuration(Math.round(ms / 1000));
}

export function summarizeUploadGapMs(gapMsList = []) {
  const gaps = (gapMsList || []).filter((ms) => Number.isFinite(ms) && ms >= 0);
  return {
    gapCount: gaps.length,
    avgGapMs: avg(gaps),
    medianGapMs: median(gaps),
    minGapMs: gaps.length ? Math.min(...gaps) : null,
    maxGapMs: gaps.length ? Math.max(...gaps) : null,
    avgGap: formatUploadGapDuration(avg(gaps)),
    medianGap: formatUploadGapDuration(median(gaps)),
    minGap: formatUploadGapDuration(gaps.length ? Math.min(...gaps) : null),
    maxGap: formatUploadGapDuration(gaps.length ? Math.max(...gaps) : null),
  };
}

export function parseInvoiceUploadTimingDate(value, now = new Date()) {
  const date = normalizeText(value);
  if (!date) return getKsaDateString(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Invalid report date. Use YYYY-MM-DD.");
  }
  return date;
}

export function resolveInvoiceUploadTimingWindow({ date = "", now = new Date() } = {}) {
  const ksaDate = parseInvoiceUploadTimingDate(date, now);
  const bounds = ksaDayBounds(ksaDate);
  const dayEndMs = Date.parse(bounds.endIso);
  const nowMs = now.getTime();
  const asOfMs = Number.isFinite(nowMs) && nowMs < dayEndMs ? nowMs : dayEndMs;
  return {
    ksaDate,
    startIso: bounds.startIso,
    endIso: bounds.endIso,
    sinceMs: Date.parse(bounds.startIso),
    asOfMs,
  };
}

function profileLabel(profile) {
  return normalizeText(profile?.salesman_name)
    || normalizeText(profile?.salesman_code)
    || normalizeText(profile?.id)
    || "Unknown";
}

/**
 * Build today's (or chosen KSA day) invoice-upload timing report.
 * Gaps are measured between consecutive uploads by the same uploader.
 */
export function buildInvoiceUploadTimingReport({
  uploads = [],
  profilesById = new Map(),
  ordersById = new Map(),
  window = null,
} = {}) {
  const resolvedWindow = window || resolveInvoiceUploadTimingWindow();
  const sinceMs = Number(resolvedWindow.sinceMs) || 0;
  const asOfMs = Number(resolvedWindow.asOfMs) || Date.now();

  const enriched = [];
  for (const upload of uploads || []) {
    const uploadedMs = Number(upload?.uploadedMs);
    if (!Number.isFinite(uploadedMs) || uploadedMs < sinceMs || uploadedMs > asOfMs) continue;
    const uploadedBy = normalizeText(upload?.uploadedBy);
    if (!uploadedBy) continue;

    const orderId = normalizeText(upload?.orderId);
    const order = ordersById.get(orderId) || {};
    const profile = profilesById.get(uploadedBy) || null;
    const meta = upload?.meta || {};
    const amount = Number(meta.invoiceAmountExclVat);
    const timeToMakeSeconds = pendingOrderTimeToMakeSeconds(
      order,
      meta,
      uploadedMs,
      "Invoice made",
    );

    enriched.push({
      orderId,
      uploadedBy,
      uploadedAtIso: normalizeText(upload?.uploadedAtIso || meta.invoiceUploadedAt),
      uploadedMs,
      uploaderName: profileLabel(profile),
      uploaderCode: normalizeText(profile?.salesman_code),
      uploaderRole: normalizeText(profile?.role),
      orderNumber: formatSalesOrderNumber(order) || normalizeText(order?.order_number) || orderId || "-",
      customerCode: normalizeText(order?.customer_code).toUpperCase(),
      customerName: normalizeText(order?.customer_name),
      salesmanName: normalizeText(order?.salesman_name || order?.salesman_code) || "-",
      invoiceFileNumber: resolveInvoiceFileNumberFromMeta(meta) || "-",
      amountExclVat: Number.isFinite(amount) ? amount : null,
      timeToMakeSeconds: Number.isFinite(timeToMakeSeconds) ? timeToMakeSeconds : null,
      timeToMake: formatPendingDuration(timeToMakeSeconds),
    });
  }

  enriched.sort((left, right) => {
    if (left.uploadedMs !== right.uploadedMs) return left.uploadedMs - right.uploadedMs;
    return String(left.orderNumber).localeCompare(String(right.orderNumber));
  });

  const byUploader = new Map();
  for (const row of enriched) {
    if (!byUploader.has(row.uploadedBy)) byUploader.set(row.uploadedBy, []);
    byUploader.get(row.uploadedBy).push(row);
  }

  const rows = [];
  const people = [];

  for (const [uploadedBy, list] of [...byUploader.entries()].sort((a, b) => {
    const nameA = a[1][0]?.uploaderName || a[0];
    const nameB = b[1][0]?.uploaderName || b[0];
    return String(nameA).localeCompare(String(nameB));
  })) {
    const gaps = [];
    list.forEach((row, index) => {
      let gapFromPreviousMs = null;
      if (index > 0) {
        gapFromPreviousMs = row.uploadedMs - list[index - 1].uploadedMs;
        gaps.push(gapFromPreviousMs);
      }
      rows.push({
        ...row,
        sequence: index + 1,
        gapFromPreviousMs,
        gapFromPrevious: index === 0 ? "-" : formatUploadGapDuration(gapFromPreviousMs),
      });
    });

    const first = list[0];
    const last = list[list.length - 1];
    const gapSummary = summarizeUploadGapMs(gaps);
    const timeToMakeValues = list
      .map((row) => row.timeToMakeSeconds)
      .filter((value) => Number.isFinite(value) && value >= 0);
    people.push({
      userId: uploadedBy,
      uploaderName: first.uploaderName,
      uploaderCode: first.uploaderCode,
      uploaderRole: first.uploaderRole,
      uploadCount: list.length,
      firstUploadAtIso: first.uploadedAtIso,
      lastUploadAtIso: last.uploadedAtIso,
      firstUploadMs: first.uploadedMs,
      lastUploadMs: last.uploadedMs,
      spanMs: last.uploadedMs - first.uploadedMs,
      span: formatUploadGapDuration(last.uploadedMs - first.uploadedMs),
      ...gapSummary,
      avgTimeToMakeSeconds: avg(timeToMakeValues),
      avgTimeToMake: formatPendingDuration(avg(timeToMakeValues)),
      medianTimeToMakeSeconds: median(timeToMakeValues),
      medianTimeToMake: formatPendingDuration(median(timeToMakeValues)),
    });
  }

  rows.sort((left, right) => {
    const byName = String(left.uploaderName).localeCompare(String(right.uploaderName));
    if (byName !== 0) return byName;
    if (left.uploadedMs !== right.uploadedMs) return left.uploadedMs - right.uploadedMs;
    return left.sequence - right.sequence;
  });

  return {
    window: {
      ksaDate: resolvedWindow.ksaDate,
      startIso: resolvedWindow.startIso,
      endIso: resolvedWindow.endIso,
      sinceMs,
      asOfMs,
    },
    summary: {
      uploadCount: rows.length,
      uploaderCount: people.length,
      avgGap: summarizeUploadGapMs(rows.map((row) => row.gapFromPreviousMs).filter((ms) => Number.isFinite(ms))).avgGap,
      medianGap: summarizeUploadGapMs(rows.map((row) => row.gapFromPreviousMs).filter((ms) => Number.isFinite(ms))).medianGap,
    },
    people,
    rows,
  };
}
