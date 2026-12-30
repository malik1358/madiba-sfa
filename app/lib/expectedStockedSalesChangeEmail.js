import { compareKpiActualToPriorMonth } from "./kpiTargetsTable.js";
import { resolveAppOrigin } from "./inactivityEmail.js";
import { isLikelyEmail, parseEmailList } from "./mailer.js";
import { DEFAULT_EXPECTED_STOCKED_SALES_EMAIL_TO } from "./expectedStockedSalesEmail.js";

export const EXPECTED_STOCKED_SALES_CHANGE_EMAIL_KEY_PREFIX = "expected_stocked_sales_change_email:";
export const EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SNAPSHOT_KEY = "expected_stocked_sales_change_snapshot_v1";
export const DEFAULT_EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TO = DEFAULT_EXPECTED_STOCKED_SALES_EMAIL_TO;
export const EXPECTED_STOCKED_SALES_CHANGE_MONEY_EPS = 0.02;
export const EXPECTED_STOCKED_SALES_CHANGE_ITEM_LIMIT = 40;

const UP_COLOR = "#198754";
const DOWN_COLOR = "#dc3545";
const FLAT_COLOR = "#6c757d";
const HEADER_BG = "#0f4c5c";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatSignedMoney(value) {
  const amount = Number(value || 0);
  const abs = formatMoney(Math.abs(amount));
  if (amount > 0) return `+${abs}`;
  if (amount < 0) return `-${abs}`;
  return abs;
}

function formatPercent(value) {
  if (value == null || value === "") return "-";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "-";
  return `${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function formatDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text || "-";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

function formatMonthLabel(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})$/);
  if (!match) return text || "-";
  return `${match[2]}/${match[1]}`;
}

function moneyChanged(a, b, eps = EXPECTED_STOCKED_SALES_CHANGE_MONEY_EPS) {
  return Math.abs(Number(a || 0) - Number(b || 0)) > Number(eps);
}

export function expectedStockedSalesChangeEmailRecipients(env = {}) {
  const testTo = String(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TEST_TO || "").trim()
    || String(env.EXPECTED_STOCKED_SALES_EMAIL_TEST_TO || "").trim();
  const override = String(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TO || "").trim()
    || String(env.EXPECTED_STOCKED_SALES_EMAIL_TO || "").trim();
  const list = parseEmailList(testTo || override || DEFAULT_EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TO)
    .filter((email) => isLikelyEmail(email));
  return [...new Set(list)];
}

export function expectedStockedSalesChangeEmailCc(env = {}, to = []) {
  const testTo = String(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TEST_TO || "").trim()
    || String(env.EXPECTED_STOCKED_SALES_EMAIL_TEST_TO || "").trim();
  if (testTo) return [];
  const recipients = new Set((to || []).map((email) => String(email || "").trim().toLowerCase()));
  const ccRaw = String(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_CC || "").trim()
    || String(env.EXPECTED_STOCKED_SALES_EMAIL_CC || "").trim();
  return [...new Set(parseEmailList(ccRaw))]
    .filter((email) => isLikelyEmail(email) && !recipients.has(String(email).toLowerCase()));
}

export function buildExpectedStockedSalesChangeReportUrl(env = process.env) {
  return `${resolveAppOrigin(env)}/management/expected-stocked-sales`;
}

export function expectedStockedSalesChangeEmailClaimKey(dateInput = "") {
  return `${EXPECTED_STOCKED_SALES_CHANGE_EMAIL_KEY_PREFIX}${String(dateInput || "").trim()}`;
}

function normalizeChangeItemCode(value) {
  return String(value || "").trim().toUpperCase();
}

/** Display code plus every merged source code, sorted. Same set = same product. */
export function expectedStockedChangeIdentityCodes(itemCode, item = {}) {
  const codes = new Set();
  const add = (value) => {
    String(value || "")
      .split(",")
      .map((part) => normalizeChangeItemCode(part))
      .filter(Boolean)
      .forEach((code) => codes.add(code));
  };
  add(itemCode);
  if (Array.isArray(item?.codes)) item.codes.forEach(add);
  else add(item?.mergedFrom);
  return [...codes].sort((a, b) => a.localeCompare(b));
}

function identityCodesOverlap(left = [], right = []) {
  if (!left.length || !right.length) return false;
  const rightSet = new Set(right);
  return left.some((code) => rightSet.has(code));
}

/** Compact GP>0% item map for daily change comparison. */
export function summarizeExpectedStockedChangeItems(rows = []) {
  const items = {};
  (rows || []).forEach((row) => {
    const itemCode = normalizeChangeItemCode(row?.itemCode);
    if (!itemCode) return;
    const codes = expectedStockedChangeIdentityCodes(itemCode, row);
    items[itemCode] = {
      itemName: String(row.itemName || itemCode).trim() || itemCode,
      category: String(row.category || "").trim() || "-",
      expectedSales: Number(row.expectedSales || 0) || 0,
      expectedProfit: Number(row.expectedProfit || 0) || 0,
      expectedGpPercent: row.expectedGpPercent == null ? null : Number(row.expectedGpPercent),
      expectedMonth: String(row.expectedMonth || "").trim() || null,
      peakMonth: String(row.peakMonth || "").trim() || null,
      gpPercent: row.gpPercent == null ? null : Number(row.gpPercent),
      ...(row.estimateDays ? {
        estimateDays: Number(row.estimateDays),
        estimateSales: Number(row.estimateSales || 0) || 0,
      } : {}),
      codes,
    };
  });
  return items;
}

export function summarizeExpectedStockedChangeSnapshot({
  asOfDate = "",
  report = {},
} = {}) {
  const summary = report.profitableSummary || {};
  return {
    asOfDate: String(asOfDate || report.asOfDate || "").trim() || null,
    expectedSales: Number(summary.expectedSales || 0) || 0,
    expectedProfit: Number(summary.expectedProfit || 0) || 0,
    expectedGpPercent: summary.expectedGpPercent == null
      ? null
      : Number(summary.expectedGpPercent),
    itemCount: Number(summary.itemCount || 0) || 0,
    seasonMonths: Array.isArray(report.season?.calendarMonths)
      ? report.season.calendarMonths
      : [],
    items: summarizeExpectedStockedChangeItems(report.profitableRows || []),
    discontinuedCodes: (report.skippedRows || [])
      .filter((row) => row.reason === "discontinued")
      .map((row) => normalizeChangeItemCode(row.itemCode)),
  };
}

function estimateBasis(item) {
  const days = Number(item?.estimateDays || 0);
  if (!days) return "";
  return `${formatMoney(item.estimateSales)} SAR sold in ${days} day${days === 1 ? "" : "s"}, scaled to 30 days`;
}

function buildItemReason(current, previous, { previousCode = "", currentCode = "", discontinued = false } = {}) {
  if (!previous) {
    const basis = estimateBasis(current);
    return basis
      ? `New item, estimated from its sales so far: ${basis}.`
      : "New item entered the GP > 0% cohort.";
  }
  if (!current) {
    return discontinued
      ? "Removed: marked discontinued."
      : "Item left the GP > 0% cohort.";
  }

  const parts = [];
  const fromCode = normalizeChangeItemCode(previousCode);
  const toCode = normalizeChangeItemCode(currentCode);
  if (fromCode && toCode && fromCode !== toCode) {
    parts.push(`Item code changed from ${fromCode} to ${toCode}.`);
  }
  const prevMonth = String(previous.expectedMonth || "").trim();
  const curMonth = String(current.expectedMonth || "").trim();
  if (current.estimateDays && moneyChanged(current.expectedSales, previous.expectedSales)) {
    parts.push(
      `New-item estimate updated: ${estimateBasis(current)} `
      + `(${formatMoney(previous.expectedSales)} → ${formatMoney(current.expectedSales)} SAR).`,
    );
  } else if (previous.estimateDays && moneyChanged(current.expectedSales, previous.expectedSales)) {
    parts.push(
      `Now uses the full month ${formatMonthLabel(curMonth)} instead of the new-item estimate `
      + `(${formatMoney(previous.expectedSales)} → ${formatMoney(current.expectedSales)} SAR).`,
    );
  } else if (prevMonth && curMonth && prevMonth !== curMonth) {
    parts.push(
      `Expected month shifted from ${formatMonthLabel(prevMonth)} to ${formatMonthLabel(curMonth)} `
      + `(${formatMoney(previous.expectedSales)} → ${formatMoney(current.expectedSales)} SAR).`,
    );
  } else if (moneyChanged(current.expectedSales, previous.expectedSales)) {
    const monthLabel = curMonth || prevMonth;
    parts.push(
      monthLabel
        ? `Expected sales for ${formatMonthLabel(monthLabel)} changed `
          + `(${formatMoney(previous.expectedSales)} → ${formatMoney(current.expectedSales)} SAR).`
        : `Expected sales changed `
          + `(${formatMoney(previous.expectedSales)} → ${formatMoney(current.expectedSales)} SAR).`,
    );
  }

  if (moneyChanged(current.expectedProfit, previous.expectedProfit)) {
    parts.push(
      `Expected GP ${formatMoney(previous.expectedProfit)} → ${formatMoney(current.expectedProfit)} SAR.`,
    );
  }

  if (!parts.length) {
    parts.push("Item details changed without a material expected-sales move.");
  }
  return parts.join(" ");
}

/**
 * Diff current GP>0% snapshot vs previous. Only material expected-sales movers are listed.
 */
export function diffExpectedStockedSalesChange({
  current = null,
  previous = null,
  moneyEps = EXPECTED_STOCKED_SALES_CHANGE_MONEY_EPS,
} = {}) {
  const cur = current || { expectedSales: 0, items: {} };
  const prev = previous || null;
  const totalDelta = Number(cur.expectedSales || 0) - Number(prev?.expectedSales || 0);
  const totalChanged = !prev || moneyChanged(cur.expectedSales, prev.expectedSales, moneyEps);
  const comparison = compareKpiActualToPriorMonth(cur.expectedSales, prev?.expectedSales ?? null);
  const direction = !prev
    ? "baseline"
    : (comparison.direction || "flat");

  const currentItems = cur.items || {};
  const previousItems = prev?.items || {};
  const currentEntries = Object.entries(currentItems).map(([itemCode, item]) => ({
    itemCode,
    item,
    codes: expectedStockedChangeIdentityCodes(itemCode, item),
  }));
  const previousEntries = Object.entries(previousItems).map(([itemCode, item]) => ({
    itemCode,
    item,
    codes: expectedStockedChangeIdentityCodes(itemCode, item),
  }));

  const pairedCurrent = new Set();
  const pairs = [];
  previousEntries.forEach((before, beforeIndex) => {
    const currentHits = currentEntries
      .map((after, afterIndex) => ({ after, afterIndex }))
      .filter(({ after }) => identityCodesOverlap(before.codes, after.codes));
    if (currentHits.length !== 1) return;
    const { after, afterIndex } = currentHits[0];
    const previousHits = previousEntries.filter((other) => identityCodesOverlap(other.codes, after.codes));
    if (previousHits.length !== 1) return;
    pairedCurrent.add(afterIndex);
    pairs.push({ before, after, beforeIndex });
  });
  const pairedPrevious = new Set(pairs.map((pair) => pair.beforeIndex));

  const discontinuedNow = new Set(cur.discontinuedCodes || []);
  const movers = [];
  function pushMover(beforeEntry, afterEntry) {
    const now = afterEntry?.item || null;
    const before = beforeEntry?.item || null;
    const afterSales = Number(now?.expectedSales || 0);
    const beforeSales = Number(before?.expectedSales || 0);
    const delta = afterSales - beforeSales;
    if (!moneyChanged(afterSales, beforeSales, moneyEps)) return;

    let kind = "changed";
    if (!before && now) kind = "added";
    if (before && !now) kind = "removed";
    const itemCode = afterEntry?.itemCode || beforeEntry?.itemCode;

    movers.push({
      itemCode,
      itemName: now?.itemName || before?.itemName || itemCode,
      category: now?.category || before?.category || "-",
      kind,
      previousSales: before ? beforeSales : null,
      currentSales: now ? afterSales : null,
      delta,
      previousMonth: before?.expectedMonth || null,
      currentMonth: now?.expectedMonth || null,
      reason: buildItemReason(now, before, {
        previousCode: beforeEntry?.itemCode,
        currentCode: afterEntry?.itemCode,
        discontinued: !now && discontinuedNow.has(beforeEntry?.itemCode),
      }),
    });
  }

  pairs.forEach((pair) => pushMover(pair.before, pair.after));
  previousEntries.forEach((before, index) => {
    if (pairedPrevious.has(index)) return;
    pushMover(before, null);
  });
  currentEntries.forEach((after, index) => {
    if (pairedCurrent.has(index)) return;
    pushMover(null, after);
  });

  movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)
    || a.itemCode.localeCompare(b.itemCode));

  const increases = movers.filter((row) => row.delta > 0);
  const decreases = movers.filter((row) => row.delta < 0);

  return {
    totalChanged,
    direction,
    totalDelta: prev ? totalDelta : null,
    currentSales: Number(cur.expectedSales || 0) || 0,
    previousSales: prev ? Number(prev.expectedSales || 0) || 0 : null,
    currentProfit: Number(cur.expectedProfit || 0) || 0,
    previousProfit: prev ? Number(prev.expectedProfit || 0) || 0 : null,
    currentItemCount: Number(cur.itemCount || 0) || 0,
    previousItemCount: prev ? Number(prev.itemCount || 0) || 0 : null,
    movers,
    increases,
    decreases,
    addedCount: movers.filter((row) => row.kind === "added").length,
    removedCount: movers.filter((row) => row.kind === "removed").length,
    changedCount: movers.filter((row) => row.kind === "changed").length,
  };
}

function directionWord(direction) {
  if (direction === "up") return "up";
  if (direction === "down") return "down";
  if (direction === "baseline") return "baseline";
  return "flat";
}

function trendColor(direction) {
  if (direction === "up") return UP_COLOR;
  if (direction === "down") return DOWN_COLOR;
  return FLAT_COLOR;
}

function moverTable(title, rows = [], limit = EXPECTED_STOCKED_SALES_CHANGE_ITEM_LIMIT) {
  const limited = (rows || []).slice(0, Math.max(0, Number(limit) || EXPECTED_STOCKED_SALES_CHANGE_ITEM_LIMIT));
  const truncated = (rows || []).length > limited.length;
  const body = limited.map((row, index) => {
    const background = index % 2 === 0 ? "#ffffff" : "#f3fbfb";
    const deltaColor = row.delta > 0 ? UP_COLOR : row.delta < 0 ? DOWN_COLOR : FLAT_COLOR;
    return `<tr style="background:${background};">
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.itemCode)}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.itemName)}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.category)}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;">${escapeHtml(row.previousSales == null ? "—" : formatMoney(row.previousSales))}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;font-weight:700;">${escapeHtml(row.currentSales == null ? "—" : formatMoney(row.currentSales))}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;text-align:right;color:${deltaColor};font-weight:700;">${escapeHtml(formatSignedMoney(row.delta))}</td>
      <td style="padding:6px 8px;border:1px solid #d7e3ea;">${escapeHtml(row.reason)}</td>
    </tr>`;
  }).join("");

  return `<h3 style="margin:18px 0 8px;color:${HEADER_BG};font-size:15px;">${escapeHtml(title)}${truncated ? ` (top ${limited.length})` : ""}</h3>
  <table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 12px;">
    <thead>
      <tr style="background:${HEADER_BG};color:#fff;">
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:left;">Code</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:left;">Item</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:left;">Category</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:right;">Was SAR</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:right;">Now SAR</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:right;">Change</th>
        <th style="padding:8px;border:1px solid ${HEADER_BG};text-align:left;">Reason</th>
      </tr>
    </thead>
    <tbody>${body || `<tr><td colspan="7" style="padding:10px;border:1px solid #d7e3ea;">No item movers in this direction.</td></tr>`}</tbody>
  </table>`;
}

export function buildExpectedStockedSalesChangeEmail({
  date = "",
  snapshot = null,
  previous = null,
  diff = null,
  env = {},
  sample = false,
  corrected = false,
  itemLimit = EXPECTED_STOCKED_SALES_CHANGE_ITEM_LIMIT,
} = {}) {
  const asOf = String(date || snapshot?.asOfDate || "").trim();
  const change = diff || diffExpectedStockedSalesChange({ current: snapshot, previous });
  const reportUrl = buildExpectedStockedSalesChangeReportUrl(env);
  const prevDate = previous?.asOfDate ? formatDate(previous.asOfDate) : "none";
  const color = trendColor(change.direction);
  const totalLine = previous
    ? `${formatMoney(change.previousSales)} → ${formatMoney(change.currentSales)} SAR `
      + `(${formatSignedMoney(change.totalDelta || 0)})`
    : `${formatMoney(change.currentSales)} SAR (first snapshot)`;

  const subjectPrefix = sample ? "[SAMPLE] " : "";
  const subject = `${subjectPrefix}Expected Stocked Sales GP>0% daily change (${formatDate(asOf)}): ${directionWord(change.direction)}`;
  const correctedNote = corrected
    ? "Corrected resend. This replaces the earlier mail for the same day."
    : "";

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#102a43;line-height:1.45;max-width:900px;">
  <h2 style="margin:0 0 8px;color:${HEADER_BG};">Expected Stocked Sales — GP &gt; 0% daily change${sample ? " (sample)" : ""}</h2>
  ${correctedNote ? `<p style="margin:0 0 12px;"><strong>${escapeHtml(correctedNote)}</strong></p>` : ""}
  <p style="margin:0 0 12px;">As of <strong>${escapeHtml(formatDate(asOf))}</strong> (KSA). Compared with last snapshot (${escapeHtml(prevDate)}).</p>
  <p style="margin:0 0 12px;">Expected total sales: <strong style="color:${color};">${escapeHtml(totalLine)}</strong>.
  Items ${escapeHtml(String(change.previousItemCount == null ? "—" : change.previousItemCount))} → ${escapeHtml(String(change.currentItemCount))}
  (${escapeHtml(String(change.addedCount))} added, ${escapeHtml(String(change.removedCount))} removed, ${escapeHtml(String(change.changedCount))} changed).</p>
  <p style="margin:0 0 16px;"><a href="${escapeHtml(reportUrl)}">Open Expected Stocked Sales report</a></p>
  ${moverTable("Items that increased expected sales", change.increases, itemLimit)}
  ${moverTable("Items that decreased expected sales", change.decreases, itemLimit)}
  <p style="margin:16px 0 0;font-size:12px;color:#627d98;">Cohort = all profitable items (lifetime GP &gt; 0%). Estimate = second-highest completed non-seasonal month per item if fully stocked. Local items are included except building material. Discontinued items are left out. New items without a full month of history are estimated from the first sale (sales so far ÷ days × 30). Scent, gram/ml size, and catalogue-code variants stay separate. A replacement that only changes item code is not listed as both added and removed. Sent only when the GP &gt; 0% expected sales total changes.</p>
</div>`;

  const textLines = [
    `Expected Stocked Sales GP>0% daily change — ${formatDate(asOf)} (KSA)${sample ? " [SAMPLE]" : ""}`,
    ...(correctedNote ? [correctedNote] : []),
    `Compared with last snapshot: ${prevDate}`,
    `Expected total sales: ${totalLine}`,
    `Items: ${change.previousItemCount == null ? "—" : change.previousItemCount} → ${change.currentItemCount} (${change.addedCount} added, ${change.removedCount} removed, ${change.changedCount} changed)`,
    "",
    "Increases:",
    ...(change.increases.length
      ? change.increases.slice(0, itemLimit).map((row) => (
        `- ${row.itemCode} ${row.itemName}: ${formatSignedMoney(row.delta)} — ${row.reason}`
      ))
      : ["- none"]),
    "",
    "Decreases:",
    ...(change.decreases.length
      ? change.decreases.slice(0, itemLimit).map((row) => (
        `- ${row.itemCode} ${row.itemName}: ${formatSignedMoney(row.delta)} — ${row.reason}`
      ))
      : ["- none"]),
    "",
    reportUrl,
  ];

  return {
    subject,
    html,
    text: textLines.join("\n"),
    asOfDate: asOf,
    direction: change.direction,
    totalDelta: change.totalDelta,
    currentSales: change.currentSales,
    previousSales: change.previousSales,
    moverCount: change.movers.length,
    addedCount: change.addedCount,
    removedCount: change.removedCount,
    changedCount: change.changedCount,
  };
}
