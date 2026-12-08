/**
 * Production read: locate a sales / credit-note voucher for a customer.
 *
 * Env:
 *   BACKUP_SUPABASE_URL + BACKUP_SUPABASE_SERVICE_ROLE_KEY
 *   CUSTOMER_CODE (default 1009)
 *   VOUCHER_NUMBER (default 883)
 */
import { createClient } from "@supabase/supabase-js";

const CUSTOMER = String(process.env.CUSTOMER_CODE || "1009").trim().toUpperCase();
const VOUCHER = String(process.env.VOUCHER_NUMBER || "883").trim();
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
  const byBatch = new Map();
  for (const row of rows) {
    const batch = row.import_batch_id ?? null;
    if (!byBatch.has(batch)) {
      byBatch.set(batch, {
        import_batch_id: batch,
        lines: 0,
        amount: 0,
        dates: new Set(),
        types: new Set(),
        refs: new Set(),
        customers: new Set(),
        sample: null,
      });
    }
    const bucket = byBatch.get(batch);
    bucket.lines += 1;
    bucket.amount += Number(row.sales_amount || 0);
    if (row.transaction_date) bucket.dates.add(String(row.transaction_date).slice(0, 10));
    if (row.voucher_type) bucket.types.add(String(row.voucher_type));
    if (row.reference) bucket.refs.add(String(row.reference));
    if (row.customer_code) bucket.customers.add(String(row.customer_code));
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
        item_name: row.item_name,
        quantity: row.quantity,
        sales_amount: row.sales_amount,
      };
    }
  }
  return [...byBatch.values()].map((bucket) => ({
    ...bucket,
    dates: [...bucket.dates].sort(),
    types: [...bucket.types].sort(),
    refs: [...bucket.refs].sort(),
    customers: [...bucket.customers].sort(),
    amount: Number(bucket.amount.toFixed(2)),
  }));
}

async function main() {
  const admin = adminClient();
  const selectCols =
    "id,import_batch_id,transaction_date,voucher_number,voucher_type,reference,customer_code,customer_name,item_code,item_name,quantity,sales_amount,created_at";

  const { data: activeSetting, error: settingError } = await admin
    .from("system_settings")
    .select("setting_value")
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

  const activeAnyVoucher = await pageQuery(() =>
    admin
      .from("active_sales")
      .select(selectCols)
      .eq("customer_code", CUSTOMER)
      .in("voucher_number", voucherVariants)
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

  const rawAnyCustomer = await pageQuery(() =>
    admin
      .from("sales_raw")
      .select(selectCols)
      .in("voucher_number", voucherVariants)
      .order("id", { ascending: true }),
  );

  const { data: nearbyCreditNotes, error: nearbyError } = await admin
    .from("active_sales")
    .select(selectCols)
    .eq("customer_code", CUSTOMER)
    .ilike("voucher_type", "%credit%")
    .order("transaction_date", { ascending: false })
    .limit(40);
  if (nearbyError) throw nearbyError;

  const { data: recentNumericCns, error: recentError } = await admin
    .from("active_sales")
    .select("voucher_number,transaction_date,voucher_type,reference,sales_amount,quantity,import_batch_id,customer_code")
    .eq("customer_code", CUSTOMER)
    .in("voucher_number", ["880", "881", "882", "883", "884", "885", "886", "887", "888", "889", "890"])
    .order("voucher_number", { ascending: true });
  if (recentError) throw recentError;

  const batchIds = [...new Set(rawAnyCustomer.map((row) => row.import_batch_id).filter(Boolean))];
  let batches = [];
  if (batchIds.length) {
    const { data, error } = await admin
      .from("import_batches")
      .select("id,status,file_name,started_at,completed_at,total_rows,min_transaction_date,max_transaction_date")
      .in("id", batchIds);
    if (error) throw error;
    batches = data || [];
  }

  const out = {
    customer: CUSTOMER,
    voucher: VOUCHER,
    voucherVariants,
    activeBatchId,
    activeExactCount: activeExact.length,
    activeAnyVariantCount: activeAnyVoucher.length,
    rawCustomerCount: rawCustomer.length,
    rawAnyCustomerCount: rawAnyCustomer.length,
    activeExactSummary: summarize(activeExact),
    activeAnyVariantSummary: summarize(activeAnyVoucher),
    rawCustomerSummary: summarize(rawCustomer),
    rawAnyCustomerSummary: summarize(rawAnyCustomer),
    batches,
    nearbyActiveCreditNotes: summarize(nearbyCreditNotes).slice(0, 20),
    recentNumericCnLines: summarize(recentNumericCns),
    rawAnyCustomerSample: rawAnyCustomer.slice(0, 20).map((row) => ({
      id: row.id,
      import_batch_id: row.import_batch_id,
      transaction_date: row.transaction_date,
      voucher_number: row.voucher_number,
      voucher_type: row.voucher_type,
      reference: row.reference,
      customer_code: row.customer_code,
      customer_name: row.customer_name,
      item_code: row.item_code,
      sales_amount: row.sales_amount,
      quantity: row.quantity,
    })),
  };

  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
