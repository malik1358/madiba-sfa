import { lookupPositiveRate } from "./itemCodeAliases.js";
import { itemQtyMasterNumber } from "./masterUnitQty.js";

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function saleQty(row) {
  const quantity = toNumber(row?.quantity);
  if (quantity > 0) return quantity;
  const salesAmount = toNumber(row?.sales_amount);
  const rate = toNumber(row?.rate);
  if (salesAmount > 0 && rate > 0) return salesAmount / rate;
  return 0;
}

function isSaleLine(row) {
  return Boolean(normalizeCode(row?.item_code))
    && saleQty(row) > 0
    && toNumber(row?.sales_amount) > 0;
}

function voucherKey(row) {
  return String(row?.voucher_number || row?.reference || "").trim();
}

/** Latest positive sales voucher and its item lines. Returns and credit notes are left out. */
export function lastSalesOrderLines(transactions = []) {
  const lines = (Array.isArray(transactions) ? transactions : []).filter(isSaleLine);
  if (lines.length === 0) {
    return { date: "", voucher: "", lines: [] };
  }

  let latestDate = "";
  for (const row of lines) {
    const date = String(row?.transaction_date || "").slice(0, 10);
    if (date && date > latestDate) latestDate = date;
  }

  const sameDay = lines.filter((row) => String(row?.transaction_date || "").slice(0, 10) === latestDate);
  const totals = new Map();
  for (const row of sameDay) {
    const key = voucherKey(row) || latestDate;
    totals.set(key, (totals.get(key) || 0) + toNumber(row.sales_amount));
  }

  let voucher = "";
  let bestAmount = -1;
  for (const [key, amount] of totals.entries()) {
    if (amount > bestAmount || (amount === bestAmount && key > voucher)) {
      voucher = key;
      bestAmount = amount;
    }
  }

  return {
    date: latestDate,
    voucher,
    lines: sameDay.filter((row) => (voucherKey(row) || latestDate) === voucher),
  };
}

/**
 * Master-unit cart quantities copied from the customer's last sales invoice.
 * Items that are not orderable, unpriced, or out of stock are left out.
 */
export function buildRepeatLastOrderQuantities(transactions = [], {
  masterUnits = null,
  allowedCodes = null,
  priceList = null,
  maxQtyFor = null,
} = {}) {
  const last = lastSalesOrderLines(transactions);
  const allowed = allowedCodes
    ? new Set([...allowedCodes].map((code) => normalizeCode(code)).filter(Boolean))
    : null;
  const quantities = {};

  for (const row of last.lines) {
    const code = normalizeCode(row.item_code);
    if (!code) continue;
    if (allowed && !allowed.has(code)) continue;
    if (priceList && !(lookupPositiveRate(priceList, code, 0) > 0)) continue;

    const rawQty = saleQty(row);
    let qty = itemQtyMasterNumber(rawQty, code, masterUnits);
    if (!(qty > 0) && rawQty > 0) qty = 1;
    qty = Math.round(qty);
    if (typeof maxQtyFor === "function") {
      const maxQty = maxQtyFor(code);
      if (maxQty != null && Number.isFinite(Number(maxQty))) {
        qty = Math.min(qty, Math.max(0, Number(maxQty)));
      }
    }
    if (!(qty > 0)) continue;
    quantities[code] = (quantities[code] || 0) + qty;
  }

  return {
    date: last.date,
    voucher: last.voucher,
    quantities,
    itemCount: Object.keys(quantities).length,
  };
}
