/** One fil. Smaller Machine Open vs Tally Open gaps are rounding dust. */
export const SETTLEMENT_OPEN_DELTA_DUST = 0.009;

/** Label for an unmatched Tally Outstanding bill that has no SFA sales import behind it. */
export const TALLY_ONLY_NO_SFA_SALE_LABEL = "Tally only (no SFA sale)";

export function isUnbackedTallyInvoice(invoice) {
  return invoice?.open_source === "outstanding";
}

export function isTallyOnlySettlementInvoice(invoice) {
  return Boolean(invoice?.tally_only || isUnbackedTallyInvoice(invoice));
}

export function settlementInvoiceStatusLabel(invoice) {
  if (isUnbackedTallyInvoice(invoice)) return TALLY_ONLY_NO_SFA_SALE_LABEL;
  return String(invoice?.status || "—");
}

export function isTallyOnlyStatus(status) {
  return status === "Tally" || status === TALLY_ONLY_NO_SFA_SALE_LABEL;
}

export function isSettlementOpenDeltaDust(value) {
  const number = Number(value || 0);
  return Math.abs(number) <= SETTLEMENT_OPEN_DELTA_DUST;
}

/** Open Δ on Payment Settlement and Customer Audit. Dust shows as 0 on both. */
export function formatSettlementOpenDelta(value) {
  const number = Number(value || 0);
  if (isSettlementOpenDeltaDust(number)) return "0";
  const sign = number > 0 ? "+" : "";
  return `${sign}${number.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/**
 * Days column on invoice settlement tables. An invoice with money still open
 * shows its open age (the age that puts it in an aging bucket), even after a
 * partial receipt: DNFD/118 paid 4,000 at 40d but 2,552.38 is open at 65d.
 * Returns { open: boolean, days: number } or null.
 */
export function settlementInvoiceDays(invoice) {
  const openDays = Number(invoice?.open_days || 0);
  const remaining = Number(invoice?.remaining || 0);
  if (openDays > 0 && remaining > SETTLEMENT_OPEN_DELTA_DUST) {
    return { open: true, days: openDays };
  }
  if (invoice?.payment_days != null) return { open: false, days: Number(invoice.payment_days) };
  if (openDays > 0) return { open: true, days: openDays };
  return null;
}

export function formatSettlementInvoiceDays(invoice) {
  const value = settlementInvoiceDays(invoice);
  if (!value) return "—";
  return value.open ? `Open ${value.days}d` : String(value.days);
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

/**
 * Open Δ on the invoice table is Machine Open minus Tally Open.
 * A paid invoice whose Tally bill is one fil off the sales amount still
 * shows the full open gap (machine 0 minus that bill), not the one fil.
 * A Tally amount of 0 is a listed bill with nothing pending, so Machine Open still counts.
 */
export function settlementTransactionDelta(invoice) {
  if (invoice?.outstanding_pending == null) return null;
  const tally = Number(invoice.outstanding_pending || 0);
  if (!Number.isFinite(tally)) return null;
  const machine = Number(invoice.remaining || 0);
  if (!Number.isFinite(machine)) return null;
  return roundMoney(machine - tally);
}

/**
 * Outstanding Compare: one-fil sales-versus-bill only when Machine Open still
 * tracks that bill. A paid invoice whose Tally bill matches the sales amount
 * must still show Machine Open − Tally Open (1035C NFD/1030: −20,024.33), not
 * −0.01 — otherwise paid Tally bills drop out of the customer total while
 * untallied SFA opens remain, inventing a false +24,624.32 gap.
 */
const BILL_AMOUNT_SPAN = 0.01;

export function settlementSalesBillDelta(invoice) {
  if (invoice?.outstanding_pending == null) return null;
  const tally = Number(invoice.outstanding_pending || 0);
  if (!Number.isFinite(tally)) return null;
  const sales = Number(invoice.gross_amount_incl_vat ?? invoice.amount_incl_vat ?? 0);
  const machine = Number(invoice.remaining || 0);
  const openGap = roundMoney(machine - tally);
  const salesGap = roundMoney(sales - tally);
  if (
    Math.abs(tally) > SETTLEMENT_OPEN_DELTA_DUST
    && Math.abs(salesGap) <= BILL_AMOUNT_SPAN
    && Math.abs(openGap) <= BILL_AMOUNT_SPAN
  ) {
    return salesGap;
  }
  return openGap;
}
