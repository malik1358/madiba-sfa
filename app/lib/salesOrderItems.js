/**
 * sales_order_items.identity id is assigned on insert in the order the lines
 * were saved (the salesman’s punch/entry order). Use punch order for the order
 * PDF and draft restore. Tally Excel export sorts by item code instead.
 * Never sort by item_name for PDF — that reorders lines vs the punched cart.
 */
export const SALES_ORDER_ITEMS_PUNCH_ORDER = "id";

function normalizeSortItemCode(value) {
  return String(value || "").trim().toUpperCase();
}

/**
 * Stable punch order: ascending identity id when present; otherwise keep input order.
 */
export function sortSalesOrderItemsByPunchOrder(lines = []) {
  const rows = Array.isArray(lines) ? lines : [];
  const indexed = rows.map((line, index) => ({ line, index }));
  indexed.sort((left, right) => {
    const leftId = Number(left.line?.id);
    const rightId = Number(right.line?.id);
    const leftOk = Number.isFinite(leftId);
    const rightOk = Number.isFinite(rightId);
    if (leftOk && rightOk && leftId !== rightId) return leftId - rightId;
    if (leftOk !== rightOk) return leftOk ? -1 : 1;
    return left.index - right.index;
  });
  return indexed.map((entry) => entry.line);
}

/**
 * Tally Excel / item-code order: ascending normalized item_code (item serial).
 * Ties keep punch/entry order when ids exist, else input order.
 */
export function sortSalesOrderItemsByItemCode(lines = []) {
  const rows = Array.isArray(lines) ? lines : [];
  const indexed = rows.map((line, index) => ({ line, index }));
  indexed.sort((left, right) => {
    const leftCode = normalizeSortItemCode(left.line?.item_code);
    const rightCode = normalizeSortItemCode(right.line?.item_code);
    if (leftCode && rightCode && leftCode !== rightCode) {
      return leftCode.localeCompare(rightCode, undefined, { numeric: true, sensitivity: "base" });
    }
    if (leftCode !== rightCode) return leftCode ? -1 : 1;

    const leftId = Number(left.line?.id);
    const rightId = Number(right.line?.id);
    const leftOk = Number.isFinite(leftId);
    const rightOk = Number.isFinite(rightId);
    if (leftOk && rightOk && leftId !== rightId) return leftId - rightId;
    if (leftOk !== rightOk) return leftOk ? -1 : 1;
    return left.index - right.index;
  });
  return indexed.map((entry) => entry.line);
}
