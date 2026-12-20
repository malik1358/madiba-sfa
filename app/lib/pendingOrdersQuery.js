export const PENDING_ORDER_STATUSES = ["DRAFT", "PENDING", "SUBMITTED"];

export const PENDING_ORDERS_SELECT = "id,order_number,customer_code,customer_name,salesman_code,salesman_name,created_by,created_at,updated_at,status,total_value";

/** PostgREST page size while loading the full Old Pending Orders queue. */
export const PENDING_ORDERS_PAGE_SIZE = 1000;
export const PENDING_ORDERS_MAX_ROWS = 20000;

/**
 * Load every in-scope draft/submitted row. A single `.limit(500)` hid older
 * chase orders that the missing-invoice email still lists (MOI567 / BE25).
 */
export async function collectPagedRows(fetchPage, {
  pageSize = PENDING_ORDERS_PAGE_SIZE,
  maxRows = PENDING_ORDERS_MAX_ROWS,
} = {}) {
  const rows = [];
  let from = 0;
  const size = Math.max(1, Number(pageSize) || PENDING_ORDERS_PAGE_SIZE);
  const cap = Math.max(size, Number(maxRows) || PENDING_ORDERS_MAX_ROWS);

  while (from < cap) {
    const page = await fetchPage(from, from + size - 1);
    const batch = Array.isArray(page) ? page : [];
    rows.push(...batch);
    if (batch.length < size) break;
    from += size;
  }

  return rows;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

/**
 * Old Pending Orders visibility is reporting-chain only: self + bosses (above)
 * + subordinates (below). Mutual/shared-book peers and Soyeb's company-wide
 * sales-scope flag do not open the queue. Admin/manager/invoice-maker/collector
 * keep company-wide via pendingOrdersHasAllAccess.
 */
export function pendingOrdersVisibilityFromScope(scope) {
  if (scope?.pendingOrdersHasAllAccess === true) {
    return { hasAllAccess: true, userIds: [], salesmanCodes: [] };
  }

  const hasReportingChain = Array.isArray(scope?.reportingChainUserIds)
    || Array.isArray(scope?.reportingChainSalesmanCodes);

  if (scope?.pendingOrdersHasAllAccess === false || hasReportingChain) {
    return {
      hasAllAccess: false,
      userIds: [...new Set((scope?.reportingChainUserIds || []).map((id) => String(id || "").trim()).filter(Boolean))],
      salesmanCodes: [...new Set(
        (scope?.reportingChainSalesmanCodes || []).map(normalizeCode).filter(Boolean),
      )],
    };
  }

  // Legacy cached scopes (before reporting-chain fields existed).
  if (scope?.hasAllAccess) {
    return { hasAllAccess: true, userIds: [], salesmanCodes: [] };
  }

  return {
    hasAllAccess: false,
    userIds: [...new Set((scope?.visibleUserIds || []).map((id) => String(id || "").trim()).filter(Boolean))],
    salesmanCodes: [...new Set(
      (scope?.visibleSalesmanCodes || []).map(normalizeCode).filter(Boolean),
    )],
  };
}

export function orderMatchesPendingOrdersVisibility(order, visibility) {
  if (!order) return false;
  if (visibility?.hasAllAccess) return true;

  const createdBy = String(order.created_by || "").trim();
  if (createdBy && (visibility?.userIds || []).includes(createdBy)) return true;

  const salesmanCode = normalizeCode(order.salesman_code);
  if (salesmanCode && (visibility?.salesmanCodes || []).includes(salesmanCode)) return true;

  return false;
}

export function filterPendingOrdersForScope(orders, scope) {
  const visibility = pendingOrdersVisibilityFromScope(scope);
  return (orders || []).filter((order) => orderMatchesPendingOrdersVisibility(order, visibility));
}

/**
 * PostgREST `.or(...)` clause so scoped users only download their reporting-chain
 * rows. Company-wide roles pass no extra filter and page the full queue.
 */
export function buildPendingOrdersOrFilter(scope) {
  const visibility = pendingOrdersVisibilityFromScope(scope);
  if (visibility.hasAllAccess) return null;

  const parts = [];
  if (visibility.salesmanCodes.length) {
    const codes = visibility.salesmanCodes.map((code) => `"${code.replace(/"/g, "")}"`).join(",");
    parts.push(`salesman_code.in.(${codes})`);
  }
  if (visibility.userIds.length) {
    const ids = visibility.userIds.map((id) => id.replace(/[^a-zA-Z0-9-]/g, "")).filter(Boolean);
    if (ids.length) parts.push(`created_by.in.(${ids.join(",")})`);
  }

  if (!parts.length) return "";
  return parts.join(",");
}
