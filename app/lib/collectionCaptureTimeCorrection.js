import { capturedAtFromCollectionSummary } from "./phoneCaptureTime.js";
import { getKsaDateString } from "./workdayActivity.js";

/** Uploads later than this are treated as delayed sync, not a normal save. */
export const COLLECTION_CAPTURE_CORRECTION_MIN_DELAY_MS = 2 * 60 * 1000;

/**
 * Decide whether a stored collection visit still has the upload clock.
 * The phone time is the WhatsApp Visit date/time minute.
 */
export function planCollectionCaptureTimeCorrection(row = {}) {
  const capturedAt = capturedAtFromCollectionSummary(row.summary_text || row.summaryText || "");
  const savedTs = Date.parse(String(row.saved_at || row.savedAt || ""));
  const capturedTs = Date.parse(capturedAt);
  if (!capturedAt || !Number.isFinite(savedTs) || !Number.isFinite(capturedTs)) {
    return null;
  }
  const delayMs = savedTs - capturedTs;
  if (delayMs < COLLECTION_CAPTURE_CORRECTION_MIN_DELAY_MS) return null;
  return {
    id: row.id,
    createdBy: row.created_by || row.createdBy || "",
    customerCode: row.customer_code || row.customerCode || "",
    savedAt: new Date(savedTs).toISOString(),
    capturedAt,
    delayMinutes: Math.round(delayMs / 60000),
    savedDate: getKsaDateString(new Date(savedTs)),
    capturedDate: getKsaDateString(new Date(capturedTs)),
  };
}

export function planCollectionCaptureTimeCorrections(rows = []) {
  return (rows || []).map(planCollectionCaptureTimeCorrection).filter(Boolean);
}
