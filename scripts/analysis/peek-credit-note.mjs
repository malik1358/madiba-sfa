/**
 * Production read: locate a sales / credit-note voucher for a customer.
 *
 * Env:
 *   BACKUP_SUPABASE_URL + BACKUP_SUPABASE_SERVICE_ROLE_KEY
 *   CUSTOMER_CODE (default 1009)
 *   VOUCHER_NUMBER (default 883)
 *   CLEAR_CACHE=1 to delete customer_history_cache:<code>%
 */
import { createClient } from "@supabase/supabase-js";

const CUSTOMER = String(process.env.CUSTOMER_CODE || "1009").trim().toUpperCase();
const VOUCHER = String(process.env.VOUCHER_NUMBER || "883").trim();
const CLEAR_CACHE = String(process.env.CLEAR_CACHE || "").trim() === "1";
const PAGE = 1000;

function adminClient() {
  const supabaseUrl = String(process.env.BACKUP_SUPABASE_URL || "").replace(/\/$/, "");
  const serviceKey = String(process.env.BACKUP_SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing BACKUP_SUPABASE_URL or BACKUP_SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function pageQuery(build) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return rows;
}

function summarize(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const key = `${row.import_batch_id ?? "x"}|${row.voucher_number || ""}|${row.customer_code || ""}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        import_batch_id: row.import_batch_id ?? null,
        voucher_number: row.voucher_number || "",
        customer_code: row.customer_code || "",
        lines: 0,
        amount: 0,
        dates: new Set(),
        types: new Set(),
        refs: new Set(),
        sample: null,
      });
    }
    const bucket = byKey.get(key);
    bucket.lines += 1;
    bucket.amount += Number(row.sales_amount || 0);
    if (row.transaction_date) bucket.dates.add(String(row.transaction_date).slice(0, 10));
    if (row.voucher_type) bucket.types.add(String(row.voucher_type));
    if (row.reference) bucket.refs.add(String(row.reference));
    if (!bucket.sample) {
      bucket.sample = {
        id: row.id,
        transaction_date: row.transaction_date,
        voucher_number: row.voucher_number,
        voucher_type: row.voucher_type,
        reference: row.reference,
        customer_code: row.customer_code,
        customer_name: row.customer_name,
        item_code: row.item_code,
        quantity: row.quantity,
        sales_amount: row.sales_amount,
      };
    }
  }
  return [...byKey.values()].map((bucket) => ({
    ...bucket,
    dates: [...bucket.dates].sort(),
    types: [...bucket.types].sort(),
    refs: [...bucket.refs].sort(),
    amount: Number(bucket.amount.toFixed(2)),
  }));
}

async function main() {
  const admin = adminClient();
  const selectCols =
    "id,import_batch_id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,item_code,item_name,quantity,sales_amount,created_at";

  const { data: activeSetting, error: settingError } = await admin
    .from("system_settings")
    .select("setting_value,updated_at")
    .eq("setting_key", "active_sales_batch_id")
    .maybeSingle();
  if (settingError) throw settingError;
  const activeBatchId = Number(activeSetting?.setting_value || 0) || null;

  const voucherVariants = [...new Set([
    VOUCHER,
    VOUCHER.replace(/^0+/, "") || VOUCHER,
    VOUCHER.padStart(3, "0"),
    VOUCHER.padStart(4, "0"),
    `CN/${VOUCHER}`,
    `CN-${VOUCHER}`,
    `CN ${VOUCHER}`,
  ])];

  const activeExact = await pageQuery(() =>
    admin
      .from("active_sales")
      .select(selectCols)
      .eq("customer_code", CUSTOMER)
      .eq("voucher_number", VOUCHER)
      .order("id", { ascending: true }),
  );

  const rawCustomer = await pageQuery(() =>
    admin
      .from("sales_raw")
      .select(selectCols)
      .eq("customer_code", CUSTOMER)
      .in("voucher_number", voucherVariants)
      .order("id", { ascending: true }),
  );

  const refs = [...new Set(activeExact.map((row) => String(row.reference || "").trim()).filter(Boolean))];
  let referencedSales = [];
  if (refs.length) {
    referencedSales = await pageQuery(() =>
      admin
        .from("active_sales")
        .select(selectCols)
        .eq("customer_code", CUSTOMER)
        .in("voucher_number", refs)
        .order("id", { ascending: true }),
    );
  }

  const { data: cacheRows, error: cacheError } = await admin
    .from("system_settings")
    .select("setting_key,updated_at")
    .like("setting_key", `customer_history_cache:${CUSTOMER}%`)
    .order("setting_key", { ascending: true });
  if (cacheError) throw cacheError;

  let cacheCleared = 0;
  if (CLEAR_CACHE) {
    const { data: deleted, error: deleteError } = await admin
      .from("system_settings")
      .delete()
      .like("setting_key", `customer_history_cache:${CUSTOMER}%`)
      .select("setting_key");
    if (deleteError) throw deleteError;
    cacheCleared = (deleted || []).length;
  }

  // Recent credit notes for this customer (last 15 by date).
  const { data: recentCns, error: recentError } = await admin
    .from("active_sales")
    .select(selectCols)
    .eq("customer_code", CUSTOMER)
    .ilike("voucher_type", "%credit%")
    .order("transaction_date", { ascending: false })
    .limit(80);
  if (recentError) throw recentError;

  const out = {
    customer: CUSTOMER,
    voucher: VOUCHER,
    activeBatchId,
    activeSettingUpdatedAt: activeSetting?.updated_at || null,
    activeExactCount: activeExact.length,
    rawCustomerCount: rawCustomer.length,
    activeExactSummary: summarize(activeExact),
    rawCustomerSummary: summarize(rawCustomer),
    referencedSalesSummary: summarize(referencedSales),
    cacheKeysBefore: (cacheRows || []).map((row) => ({
      setting_key: row.setting_key,
      updated_at: row.updated_at,
    })),
    cacheCleared,
    recentCreditNoteVouchers: [...new Set((recentCns || []).map((row) => row.voucher_number))],
  };

  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
