/**
 * sales_order_items.identity id is assigned on insert in the order the lines
 * were saved (the salesman’s punch/entry order). Never sort by item_name for
 * PDF, Tally Excel, or draft restore — that reorders lines vs the punched cart.
 */
export const SALES_ORDER_ITEMS_PUNCH_ORDER = "id";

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
