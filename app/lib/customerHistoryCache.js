/**
 * Server-side Payment Settlement / Customer Audit snapshots in system_settings.
 * Sales, receipt, and outstanding uploads change FIFO math, so these keys must
 * be cleared or Settlement keeps serving a same-day ledger without the new rows.
 */

function normalizeCustomerCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

export function customerHistoryCacheKeyPrefix(customerCode = "") {
  const code = normalizeCustomerCode(customerCode);
  return code ? `customer_history_cache:${code}` : "customer_history_cache:";
}

/**
 * Delete every `customer_history_cache:<code>%` row for one customer.
 * @returns {Promise<number>} number of keys removed
 */
export async function clearCustomerHistoryCacheForCode(admin, customerCode) {
  const code = normalizeCustomerCode(customerCode);
  if (!code || !admin) return 0;

  const { data, error } = await admin
    .from("system_settings")
    .select("setting_key")
    .like("setting_key", `${customerHistoryCacheKeyPrefix(code)}%`);
  if (error) throw error;

  const keys = (data || []).map((row) => row.setting_key).filter(Boolean);
  if (!keys.length) return 0;

  const { error: deleteError } = await admin
    .from("system_settings")
    .delete()
    .in("setting_key", keys);
  if (deleteError) throw deleteError;
  return keys.length;
}

/**
 * Delete every customer history snapshot (all customers / scopes).
 * Used after a company sales upload so Settlement cannot keep a same-day cache
 * that was written before the new invoices / credit notes landed.
 * @returns {Promise<number>} number of keys removed
 */
export async function clearAllCustomerHistoryCaches(admin) {
  if (!admin) return 0;

  const { data, error } = await admin
    .from("system_settings")
    .select("setting_key")
    .like("setting_key", "customer_history_cache:%");
  if (error) throw error;

  const keys = (data || []).map((row) => row.setting_key).filter(Boolean);
  if (!keys.length) return 0;

  const CHUNK = 200;
  for (let index = 0; index < keys.length; index += CHUNK) {
    const chunk = keys.slice(index, index + CHUNK);
    const { error: deleteError } = await admin
      .from("system_settings")
      .delete()
      .in("setting_key", chunk);
    if (deleteError) throw deleteError;
  }
  return keys.length;
}
