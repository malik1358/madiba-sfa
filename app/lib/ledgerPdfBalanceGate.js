import { customerLedgerPdfClosingBalance } from "./customerLedgerPdf.js";
import { toNumber } from "./outstanding.js";
import { OUTSTANDING_COMPARE_IGNORE_SAR } from "./outstandingReconcile.js";

/** Same 10 SAR customer-gap band Outstanding Compare already ignores. */
export const LEDGER_PDF_EXPORT_BALANCE_GAP_SAR = OUTSTANDING_COMPARE_IGNORE_SAR;

export const LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE = {
  en: "Balances are in confirmation. Please check again tomorrow.",
  ar: "الأرصدة قيد التأكيد. يرجى التحقق مرة أخرى غداً.",
};

function roundMoney(value) {
  return Math.round(toNumber(value) * 100) / 100;
}

export function ledgerPdfBalanceConfirmationMessage(language = "en") {
  return language === "ar"
    ? LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE.ar
    : LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE.en;
}

/** Tally receivable shown on Customer Audit: bill pendings, else the customer total. */
export function ledgerPdfTallyReceivable({
  outstandingCustomer = null,
  outstandingInvoices = [],
} = {}) {
  const invoices = Array.isArray(outstandingInvoices) ? outstandingInvoices : [];
  const pendingTotal = roundMoney(
    invoices.reduce((total, row) => total + toNumber(row?.pending_amount), 0),
  );
  if (Math.abs(pendingTotal) > 0.009) return pendingTotal;
  return roundMoney(outstandingCustomer?.total_outstanding);
}

function sfaCompareReceivable(ledger = {}) {
  const totals = ledger?.outstandingCompareTotals || {};
  if (totals.sales_compared != null) return roundMoney(totals.sales_compared);
  if (totals.computed_open != null) return roundMoney(totals.computed_open);
  if (ledger?.totals?.computed_open != null) return roundMoney(ledger.totals.computed_open);
  return null;
}

function sfaOpenReceivable(ledger = {}) {
  if (ledger?.totals?.open_sales_amount != null) {
    return roundMoney(ledger.totals.open_sales_amount);
  }
  const invoices = Array.isArray(ledger?.invoices) ? ledger.invoices : [];
  return roundMoney(invoices.reduce((total, row) => total + toNumber(row?.remaining), 0));
}

/**
 * Block Export Ledger PDF when Tally and SFA receivable balances differ by more
 * than SAR 10 in either direction, or when the Tally outstanding load failed.
 * Invoice allocation gaps that net to the same customer total do not block.
 */
export function evaluateLedgerPdfExportBalanceGate({
  ledger = null,
  outstandingCustomer = null,
  outstandingInvoices = [],
  tallyKnown = true,
  language = "en",
} = {}) {
  const message = ledgerPdfBalanceConfirmationMessage(language);
  if (!ledger) {
    return {
      allowed: false,
      blocked: true,
      reason: "ledger_missing",
      message,
      tallyBalance: 0,
      sfaBalances: [],
      gap: null,
    };
  }

  const tallyBalance = tallyKnown
    ? ledgerPdfTallyReceivable({ outstandingCustomer, outstandingInvoices })
    : null;
  const closing = roundMoney(customerLedgerPdfClosingBalance(ledger));
  const openReceivable = sfaOpenReceivable(ledger);
  const compareReceivable = sfaCompareReceivable(ledger);
  const sfaBalances = [
    { key: "closing", amount: closing },
    { key: "open", amount: openReceivable },
  ];
  if (compareReceivable != null) {
    sfaBalances.push({ key: "compare", amount: compareReceivable });
  }

  if (!tallyKnown) {
    return {
      allowed: false,
      blocked: true,
      reason: "tally_unknown",
      message,
      tallyBalance,
      sfaBalances,
      gap: null,
    };
  }

  let worstGap = 0;
  let worstKey = "";
  sfaBalances.forEach((row) => {
    const gap = roundMoney(row.amount - tallyBalance);
    if (Math.abs(gap) > Math.abs(worstGap)) {
      worstGap = gap;
      worstKey = row.key;
    }
  });

  const blocked = Math.abs(worstGap) > LEDGER_PDF_EXPORT_BALANCE_GAP_SAR;
  return {
    allowed: !blocked,
    blocked,
    reason: blocked ? "balance_gap" : "matched",
    message: blocked ? message : "",
    tallyBalance,
    sfaBalances,
    gap: worstGap,
    gapKey: worstKey,
  };
}
