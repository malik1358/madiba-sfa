const MAX_FUTURE_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function toIsoIfUsable(value, nowMs) {
  const ts = Date.parse(String(value || ""));
  if (!Number.isFinite(ts)) return "";
  if (ts > nowMs + MAX_FUTURE_MS) return "";
  if (ts < nowMs - MAX_AGE_MS) return "";
  return new Date(ts).toISOString();
}

/** Parse the KSA clock printed on a collection WhatsApp summary, e.g. `20/12/2026, 13:41`. */
export function capturedAtFromCollectionSummary(summaryText) {
  const match = String(summaryText || "").match(
    /Visit date\/time:\s*(\d{2})\/(\d{2})\/(\d{4}),\s*(\d{2}):(\d{2})/,
  );
  if (!match) return "";
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return "";
  // Asia/Riyadh is UTC+3 with no daylight saving.
  const ts = Date.UTC(year, month - 1, day, hour - 3, minute, 0, 0);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toISOString();
}

/**
 * Collection `saved_at` is the phone capture time.
 * A late upload must not move the visit to the sync clock, or Time on field
 * drops the real stop (SM001 on 20/12/2026: customer 1545 captured at 13:41,
 * stored at 14:45).
 */
export function resolveCollectionVisitSavedAt({
  capturedAt = "",
  summaryText = "",
  now = new Date(),
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(String(now || ""));
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  return toIsoIfUsable(capturedAt, safeNow)
    || toIsoIfUsable(capturedAtFromCollectionSummary(summaryText), safeNow)
    || new Date(safeNow).toISOString();
}
