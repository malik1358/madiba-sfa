import test from "node:test";
import assert from "node:assert/strict";
import { buildTallyVsComputedOutstanding } from "../app/lib/paymentBehavior.js";
import { buildOutstandingReconcileRow } from "../app/lib/outstandingReconcile.js";

// Regression: King Perfumes (1708) had Tally bill JNFD/022 open at 40,621.24 with no SFA sale.
// The Tally-only line used to carry its pending amount as sales, so the customer difference was 0
// and the customer never reached the Outstanding Compare difference list.
test("a Tally bill with no SFA sale shows as a customer difference equal to its pending amount", () => {
  const invoiceRows = [
    {
      invoice_date: "2026-11-21",
      voucher_number: "JNFD/022",
      amount_excl_vat: 0,
      amount_incl_vat: 40621.24,
      gross_amount_incl_vat: 40621.24,
      fifo_paid: 0,
      fifo_remaining: null,
      credit_note_settled: 0,
      fifo_credit_notes: [],
      credit_notes: [],
      remaining: 40621.24,
      outstanding_pending: 40621.24,
      open_source: "outstanding",
    },
    {
      invoice_date: "2026-11-02",
      voucher_number: "1001",
      amount_excl_vat: 1000,
      amount_incl_vat: 1150,
      gross_amount_incl_vat: 1150,
      fifo_paid: 0,
      fifo_remaining: 1150,
      credit_note_settled: 0,
      fifo_credit_notes: [],
      credit_notes: [],
      remaining: 1150,
      outstanding_pending: 1150,
    },
  ];

  const { totals, rows } = buildTallyVsComputedOutstanding(invoiceRows, { hasOutstandingRows: true });

  assert.equal(totals.tally_open, 41771.24);
  assert.equal(totals.sales_compared, 1150);
  assert.equal(totals.open_delta, -40621.24);
  assert.equal(totals.discrepancy_count, 1);
  assert.equal(totals.sales_incl_vat, 1150);

  const billRow = rows.find((row) => row.voucher_number === "JNFD/022");
  assert.ok(billRow, "the Tally-only bill must appear as a gap row");
  assert.equal(billRow.computed_open, 0);
  assert.equal(billRow.open_delta, -40621.24);
  assert.match(billRow.note, /SFA has no matching sale/);

  const customerRow = buildOutstandingReconcileRow({
    customer: { customer_code: "1708", customer_name: "King Perfumes" },
    totals,
    tallyOutstanding: totals.tally_open,
  });
  assert.equal(customerRow.difference, -40621.24);
  assert.equal(customerRow.has_difference, true);
});

test("a matched open bill with the same amount in SFA and Tally still shows no difference", () => {
  const invoiceRows = [
    {
      invoice_date: "2026-11-02",
      voucher_number: "1001",
      amount_excl_vat: 1000,
      amount_incl_vat: 1150,
      gross_amount_incl_vat: 1150,
      fifo_paid: 0,
      fifo_remaining: 1150,
      credit_note_settled: 0,
      fifo_credit_notes: [],
      credit_notes: [],
      remaining: 1150,
      outstanding_pending: 1150,
    },
  ];

  const { totals } = buildTallyVsComputedOutstanding(invoiceRows, { hasOutstandingRows: true });

  assert.equal(totals.open_delta, 0);
  assert.equal(totals.discrepancy_count, 0);
});
