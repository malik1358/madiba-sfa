import test from "node:test";
import assert from "node:assert/strict";

import { buildPaymentSettlementLedger } from "../app/lib/paymentBehavior.js";
import {
  canSaveLateCashQuotation,
  evaluateLateCashOrderBlock,
  isCashOrderBlockedByLatePayment,
  lateCashOrderBlockMessage,
} from "../app/lib/lateCashOrderBlock.js";

function cashInvoice({
  voucher = "RC/10",
  invoiceDate = "2026-12-01",
  receiptDate = "2026-12-08",
  amount = 1150,
} = {}) {
  return buildPaymentSettlementLedger({
    transactions: [{
      transaction_date: invoiceDate,
      voucher_number: voucher,
      voucher_type: "RIYADH CASH SALES",
      item_code: "A1",
      quantity: 1,
      sales_amount: 1000,
    }],
    receipts: receiptDate ? [{ receipt_date: receiptDate, amount, vch_no: "R1" }] : [],
    todayIso: "2026-12-20",
  });
}

test("cash receipt more than five days after the cash invoice blocks a cash order", () => {
  const ledger = cashInvoice({ receiptDate: "2026-12-08" });
  const status = evaluateLateCashOrderBlock({
    invoices: ledger.invoices,
    todayKsa: "2026-12-20",
  });
  assert.equal(status.blocked, true);
  assert.equal(status.reason, "late_receipt");
  assert.equal(status.voucherNumber, "RC/10");
  assert.equal(status.days, 7);
  assert.equal(isCashOrderBlockedByLatePayment(status, "cash"), true);
  assert.equal(isCashOrderBlockedByLatePayment(status, "credit"), false);
  assert.equal(canSaveLateCashQuotation({ lateCashStatus: status, paymentType: "cash" }), true);
  assert.match(lateCashOrderBlockMessage(status, "en"), /not paying cash within three days/);
  assert.match(lateCashOrderBlockMessage(status, "en"), /cash quotation/);
  assert.match(lateCashOrderBlockMessage(status, "ar"), /عرض سعر/);
});

test("a cash receipt on day five does not block", () => {
  const ledger = cashInvoice({ receiptDate: "2026-12-06" });
  const status = evaluateLateCashOrderBlock({
    invoices: ledger.invoices,
    todayKsa: "2026-12-20",
  });
  assert.equal(status.blocked, false);
  assert.equal(status.days, 5);
});

test("a later cash invoice paid within five days clears an older late cash payment", () => {
  const ledger = buildPaymentSettlementLedger({
    transactions: [
      {
        transaction_date: "2026-11-01",
        voucher_number: "RC/1",
        voucher_type: "CASH SALES",
        item_code: "A1",
        quantity: 1,
        sales_amount: 1000,
      },
      {
        transaction_date: "2026-12-10",
        voucher_number: "RC/2",
        voucher_type: "CASH SALES",
        item_code: "A1",
        quantity: 1,
        sales_amount: 1000,
      },
    ],
    receipts: [
      { receipt_date: "2026-11-10", amount: 1150, vch_no: "R1" },
      { receipt_date: "2026-12-12", amount: 1150, vch_no: "R2" },
    ],
    todayIso: "2026-12-20",
  });
  const status = evaluateLateCashOrderBlock({
    invoices: ledger.invoices,
    todayKsa: "2026-12-20",
  });
  assert.equal(status.blocked, false);
  assert.equal(status.voucherNumber, "RC/2");
  assert.equal(status.days, 2);
});

test("an unpaid cash invoice older than five days blocks a cash order", () => {
  const ledger = cashInvoice({ receiptDate: "" });
  const status = evaluateLateCashOrderBlock({
    invoices: ledger.invoices,
    todayKsa: "2026-12-20",
  });
  assert.equal(status.blocked, true);
  assert.equal(status.reason, "unpaid");
  assert.match(lateCashOrderBlockMessage(status, "en"), /still unpaid/);
});

test("a credit invoice paid late does not block a cash order", () => {
  const ledger = buildPaymentSettlementLedger({
    transactions: [{
      transaction_date: "2026-12-01",
      voucher_number: "NFD/10",
      voucher_type: "SALES",
      item_code: "A1",
      quantity: 1,
      sales_amount: 1000,
    }],
    receipts: [{ receipt_date: "2026-12-20", amount: 1150, vch_no: "R1" }],
    todayIso: "2026-12-20",
  });
  const status = evaluateLateCashOrderBlock({
    invoices: ledger.invoices,
    todayKsa: "2026-12-20",
  });
  assert.equal(status.blocked, false);
  assert.equal(status.reason, "no_cash_invoice");
});

test("settlement invoice rows mark cash vouchers", () => {
  const ledger = cashInvoice();
  const cash = ledger.invoices.find((row) => row.voucher_number === "RC/10");
  assert.equal(cash.is_cash, true);
});
