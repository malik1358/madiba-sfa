import test from "node:test";
import assert from "node:assert/strict";
import {
  formatSettlementInvoiceDays,
  formatSettlementOpenDelta,
  isSettlementOpenDeltaDust,
  isTallyOnlySettlementInvoice,
  isTallyOnlyStatus,
  isUnbackedTallyInvoice,
  settlementInvoiceStatusLabel,
  settlementSalesBillDelta,
  settlementTransactionDelta,
  TALLY_ONLY_NO_SFA_SALE_LABEL,
} from "../app/lib/settlementOpenDelta.js";

test("a partial invoice with money open shows its open age, not the receipt days (1046C DNFD/118)", () => {
  assert.equal(
    formatSettlementInvoiceDays({ payment_days: 40, open_days: 65, remaining: 2552.38 }),
    "Open 65d",
  );
  assert.equal(formatSettlementInvoiceDays({ payment_days: 47, open_days: 0, remaining: 0 }), "47");
  assert.equal(formatSettlementInvoiceDays({ payment_days: null, open_days: 30, remaining: 0.42 }), "Open 30d");
  assert.equal(formatSettlementInvoiceDays({ payment_days: 12, open_days: 20, remaining: 0.005 }), "12");
  assert.equal(formatSettlementInvoiceDays({ payment_days: null, open_days: 0, remaining: 0 }), "—");
});

test("a sub-fil Machine vs Tally gap shows as 0", () => {
  assert.equal(formatSettlementOpenDelta(-0.006), "0");
  assert.equal(formatSettlementOpenDelta(0.009), "0");
  assert.equal(formatSettlementOpenDelta(-0.009), "0");
  assert.equal(isSettlementOpenDeltaDust(-0.006), true);
});

test("a real fil or more still shows", () => {
  assert.equal(formatSettlementOpenDelta(-0.01), "-0.01");
  assert.equal(formatSettlementOpenDelta(0.02), "+0.02");
  assert.equal(isSettlementOpenDeltaDust(-0.01), false);
});

test("Open Δ is Machine Open minus Tally Open", () => {
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 20024.32,
    outstanding_pending: 20024.33,
    remaining: 0,
  }), -20024.33);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 24150,
    outstanding_pending: 24149.19,
    remaining: 0,
  }), -24149.19);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 4600,
    outstanding_pending: 4600,
    remaining: 0,
  }), -4600);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 64975,
    outstanding_pending: 64975,
    remaining: 20599.33,
  }), -44375.67);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 55200,
    outstanding_pending: 0,
    remaining: 0,
  }), 0);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 61312.25,
    outstanding_pending: 107.6,
    remaining: 107.63,
  }), 0.03);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 39926.85,
    outstanding_pending: 33102.03,
    remaining: 0,
  }), -33102.03);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 42197.13,
    outstanding_pending: 0,
    remaining: 1,
  }), 1);
  assert.equal(settlementTransactionDelta({
    amount_incl_vat: 4088.25,
    outstanding_pending: 563.75,
    remaining: 563.05,
  }), -0.7);
  assert.equal(settlementTransactionDelta({ amount_incl_vat: 100, remaining: 100 }), null);
});

test("paid bill with matching Tally face amount keeps the full open gap on Compare", () => {
  assert.equal(settlementSalesBillDelta({
    amount_incl_vat: 20024.32,
    outstanding_pending: 20024.33,
    remaining: 0,
  }), -20024.33);
  assert.equal(settlementSalesBillDelta({
    amount_incl_vat: 4600,
    outstanding_pending: 4600,
    remaining: 0,
  }), -4600);
});

test("still-open bill keeps the one-fil sales-versus-Tally gap", () => {
  assert.equal(settlementSalesBillDelta({
    amount_incl_vat: 20024.32,
    outstanding_pending: 20024.33,
    remaining: 20024.33,
  }), -0.01);
});

test("unmatched Tally outstanding bill (open_source: outstanding) is labeled Tally only (no SFA sale)", () => {
  const rnfr001 = {
    voucher_number: "RNFR/001",
    amount_excl_vat: 0,
    amount_incl_vat: 3098.1,
    remaining: 3098.1,
    outstanding_pending: 3098.1,
    open_source: "outstanding",
    status: "Open",
  };
  assert.equal(isUnbackedTallyInvoice(rnfr001), true);
  assert.equal(isTallyOnlySettlementInvoice(rnfr001), true);
  assert.equal(settlementInvoiceStatusLabel(rnfr001), TALLY_ONLY_NO_SFA_SALE_LABEL);
  assert.equal(isTallyOnlyStatus(settlementInvoiceStatusLabel(rnfr001)), true);

  const reversedTally = {
    voucher_number: "RNFD/999",
    open_source: "outstanding_reversed",
    tally_only: true,
    status: "Tally",
  };
  assert.equal(isUnbackedTallyInvoice(reversedTally), false);
  assert.equal(isTallyOnlySettlementInvoice(reversedTally), true);
  assert.equal(settlementInvoiceStatusLabel(reversedTally), "Tally");
  assert.equal(isTallyOnlyStatus("Tally"), true);

  const normalOpen = {
    voucher_number: "RNFD/265",
    amount_excl_vat: 19425.49,
    amount_incl_vat: 22329.86,
    remaining: 16645.61,
    open_source: "fifo",
    status: "Partial",
  };
  assert.equal(isUnbackedTallyInvoice(normalOpen), false);
  assert.equal(isTallyOnlySettlementInvoice(normalOpen), false);
  assert.equal(settlementInvoiceStatusLabel(normalOpen), "Partial");
  assert.equal(isTallyOnlyStatus("Partial"), false);
});
