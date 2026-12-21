import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateLedgerPdfExportBalanceGate,
  LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE,
  LEDGER_PDF_EXPORT_BALANCE_GAP_SAR,
  ledgerPdfTallyReceivable,
} from "../app/lib/ledgerPdfBalanceGate.js";

function ledgerWithBalance(amount) {
  return {
    datewise: [
      {
        date: "2026-01-01",
        invoices: [
          {
            voucher_number: "NFD/1",
            amount_excl_vat: amount,
            amount_incl_vat: amount,
            remaining: amount,
            status: "Open",
          },
        ],
        credit_notes: [],
        receipts: [],
        purchases: [],
      },
    ],
    invoices: [
      {
        invoice_date: "2026-01-01",
        voucher_number: "NFD/1",
        remaining: amount,
        status: "Open",
      },
    ],
    totals: {
      open_sales_amount: amount,
      computed_open: amount,
    },
    outstandingCompareTotals: {
      sales_compared: amount,
      computed_open: amount,
    },
  };
}

test("ledger PDF export stays open when Tally and SFA receivable match within 10 SAR", () => {
  assert.equal(LEDGER_PDF_EXPORT_BALANCE_GAP_SAR, 10);

  const matched = evaluateLedgerPdfExportBalanceGate({
    ledger: ledgerWithBalance(1500),
    outstandingCustomer: { total_outstanding: 1500 },
    outstandingInvoices: [{ pending_amount: 1500 }],
  });
  assert.equal(matched.allowed, true);
  assert.equal(matched.blocked, false);

  const tenSar = evaluateLedgerPdfExportBalanceGate({
    ledger: ledgerWithBalance(1510),
    outstandingCustomer: { total_outstanding: 1500 },
    outstandingInvoices: [{ pending_amount: 1500 }],
  });
  assert.equal(tenSar.allowed, true);
});

test("ledger PDF export is blocked when Tally and SFA receivable differ by more than 10 SAR", () => {
  const higher = evaluateLedgerPdfExportBalanceGate({
    ledger: ledgerWithBalance(1510.01),
    outstandingCustomer: { total_outstanding: 1500 },
    outstandingInvoices: [{ pending_amount: 1500 }],
  });
  assert.equal(higher.blocked, true);
  assert.equal(higher.reason, "balance_gap");
  assert.equal(higher.message, LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE.en);

  const lower = evaluateLedgerPdfExportBalanceGate({
    ledger: ledgerWithBalance(1489.99),
    outstandingCustomer: { total_outstanding: 1500 },
    outstandingInvoices: [{ pending_amount: 1500 }],
    language: "ar",
  });
  assert.equal(lower.blocked, true);
  assert.equal(lower.message, LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE.ar);
});

test("ledger PDF export is blocked when the Tally outstanding load failed", () => {
  const result = evaluateLedgerPdfExportBalanceGate({
    ledger: ledgerWithBalance(0),
    outstandingCustomer: null,
    outstandingInvoices: [],
    tallyKnown: false,
  });
  assert.equal(result.blocked, true);
  assert.equal(result.reason, "tally_unknown");
  assert.equal(result.message, LEDGER_PDF_BALANCE_CONFIRMATION_MESSAGE.en);
});

test("ledger PDF export uses Outstanding Compare SFA total when it disagrees with Tally", () => {
  const ledger = ledgerWithBalance(1500);
  ledger.outstandingCompareTotals.sales_compared = 1200;
  const result = evaluateLedgerPdfExportBalanceGate({
    ledger,
    outstandingCustomer: { total_outstanding: 1500 },
    outstandingInvoices: [{ pending_amount: 1500 }],
  });
  assert.equal(result.blocked, true);
  assert.equal(result.gapKey, "compare");
});

test("Tally receivable prefers outstanding bill pendings over a blank customer total", () => {
  assert.equal(
    ledgerPdfTallyReceivable({
      outstandingCustomer: { total_outstanding: 0 },
      outstandingInvoices: [{ pending_amount: 80 }, { pending_amount: 20.5 }],
    }),
    100.5,
  );
});
