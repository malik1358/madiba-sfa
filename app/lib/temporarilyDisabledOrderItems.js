import { getKsaDateString } from "./workdayActivity.js";

/**
 * Items temporarily hidden from the New Order and Product Catalogue screens
 * (e.g. physically out of stock even though ERP/stock reports still show stock).
 * Dates are inclusive Asia/Riyadh calendar dates (YYYY-MM-DD).
 */
export const TEMPORARILY_DISABLED_ORDER_ITEMS = Object.freeze([
  {
    itemCode: "A003468",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
  {
    itemCode: "A003470",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
  {
    itemCode: "A006736",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
  {
    itemCode: "A006709",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
  {
    itemCode: "A006839",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
  {
    itemCode: "A006735",
    disabledFrom: "2026-12-10",
    disabledUntil: "2027-01-10",
    reason: "Out of stock (system stock mismatch)",
  },
]);

export function normalizeDisabledItemCode(value) {
  return String(value || "").trim().toUpperCase();
}

export function getTemporarilyDisabledOrderItemRule(itemCode, referenceDate = new Date()) {
  const code = normalizeDisabledItemCode(itemCode);
  if (!code) return null;
  const ksaDate = typeof referenceDate === "string"
    ? String(referenceDate).trim().slice(0, 10)
    : getKsaDateString(referenceDate);
  if (!ksaDate) return null;

  for (const rule of TEMPORARILY_DISABLED_ORDER_ITEMS) {
    if (rule.itemCode !== code) continue;
    if (ksaDate >= rule.disabledFrom && ksaDate <= rule.disabledUntil) {
      return rule;
    }
  }
  return null;
}

export function isTemporarilyDisabledOrderItem(itemCode, referenceDate = new Date()) {
  return Boolean(getTemporarilyDisabledOrderItemRule(itemCode, referenceDate));
}

export function filterOutTemporarilyDisabledOrderItems(items = [], referenceDate = new Date()) {
  return (items || []).filter((item) => {
    const code = typeof item === "string"
      ? item
      : (item?.item_code ?? item?.itemCode ?? "");
    return !isTemporarilyDisabledOrderItem(code, referenceDate);
  });
}
