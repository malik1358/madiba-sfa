import { lookupPositiveRate } from "../../../lib/itemCodeAliases.js";

export function normalizeCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase();
}

/**
 * Keep only Salesman filter picks that exist in the current result options.
 * Returns an array; [] means all salesmen (legacy "ALL" also maps to []).
 */
export function resolveCustomerAuditSalesmanFilter(selectedSalesman, salesmen) {
  const options = new Set(salesmen || []);
  const picks = Array.isArray(selectedSalesman) ? selectedSalesman : [selectedSalesman];
  return [...new Set(picks.filter((pick) => pick && pick !== "ALL" && options.has(pick)))];
}

export function getPrice(priceList, itemCode) {
  return lookupPositiveRate(priceList, itemCode, 0);
}

export function lineTotal(
  priceList,
  itemCode,
  qty
) {
  return (
    getPrice(priceList, itemCode) *
    Number(qty || 0)
  );
}

export function grandTotal(
  orderItems,
  priceList
) {
  return orderItems.reduce(
    (sum, item) =>
      sum +
      lineTotal(
        priceList,
        item.item_code,
        item.order_quantity
      ),
    0
  );
}

export function isDoNotUseItem(name) {
  return /do\s*not\s*use+/i.test(
    String(name || "")
      .trim()
      .toLowerCase()
  );
}
