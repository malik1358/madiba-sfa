import test from "node:test";
import assert from "node:assert/strict";

import {
  buildLatestCustomerMapFromRows,
  hasRealBookSalesman,
  isOwnershipSalesVoucherType,
  isPlaceholderBookSalesman,
  laterTransactionDate,
  pickLatestCustomerRow,
  resolveImportedBookOwner,
} from "../app/lib/customerBookOwner.js";

test("a new customer takes the invoice salesman", () => {
  assert.equal(resolveImportedBookOwner({
    invoiceSalesman: "junaid",
  }), "JUNAID");
});

test("a newer real sales voucher updates the book owner to the last salesman", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "MOINUDIN KHAJA",
    existingDate: "2025-11-09",
    invoiceSalesman: "THAMER MOHAMMAD AHMED QASEM",
    invoiceDate: "2026-12-01",
    voucherType: "RIYADH W/S CREDIT",
  }), "THAMER MOHAMMAD AHMED QASEM");
});

test("same-day real sales voucher updates the book owner when not transfer-locked", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "JUNAID",
    existingDate: "2026-12-30",
    invoiceSalesman: "PARVEZ",
    invoiceDate: "2026-12-30",
    voucherType: "RIYADH CASH SALES",
  }), "PARVEZ");
});

test("an older re-uploaded invoice never rolls ownership backward", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "THAMER MOHAMMAD AHMED QASEM",
    existingDate: "2026-12-01",
    invoiceSalesman: "MOINUDIN KHAJA",
    invoiceDate: "2025-11-09",
    voucherType: "Sales",
  }), "THAMER MOHAMMAD AHMED QASEM");
});

test("credit notes, debit notes, and placeholder salesmen do not overwrite a real owner", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "MOHOMED SABRY",
    existingDate: "2026-11-17",
    invoiceSalesman: "BELAL",
    invoiceDate: "2026-12-24",
    voucherType: "Credit Note",
  }), "MOHOMED SABRY");

  assert.equal(resolveImportedBookOwner({
    existingSalesman: "MOINUDIN KHAJA",
    existingDate: "2026-11-01",
    invoiceSalesman: "NOT IN VOUCHER",
    invoiceDate: "2026-12-22",
    voucherType: "Debit Note",
  }), "MOINUDIN KHAJA");

  assert.equal(resolveImportedBookOwner({
    existingSalesman: "PARVEZ",
    existingDate: "2026-12-01",
    invoiceSalesman: "NOT ADDED IN VOUCHER",
    invoiceDate: "2026-12-17",
    voucherType: "RIYADH W/S CREDIT",
  }), "PARVEZ");
});

test("a placeholder existing owner is replaced by any real incoming salesman", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "NOT IN VOUCHER",
    existingDate: "2026-12-27",
    invoiceSalesman: "AMAZON",
    invoiceDate: "2026-12-20",
    voucherType: "SALES-NON FOOD DIVISION",
  }), "AMAZON");
});

test("an explicit transfer lock holds for same/older dates, while a strictly newer sale takes ownership", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "AHMED NABIL",
    existingDate: "2026-11-18",
    invoiceSalesman: "ABADALLA ANTHANATH",
    invoiceDate: "2026-11-18",
    voucherType: "RIYADH W/S CREDIT",
    lockedSalesman: "AHMED NABIL",
  }), "AHMED NABIL");

  assert.equal(resolveImportedBookOwner({
    existingSalesman: "OSAMA",
    invoiceSalesman: "JUNAID",
    lockedSalesman: "PARVEZ",
  }), "PARVEZ");

  assert.equal(resolveImportedBookOwner({
    existingSalesman: "AHMED NABIL",
    existingDate: "2026-11-18",
    invoiceSalesman: "THAMER MOHAMMAD AHMED QASEM",
    invoiceDate: "2026-12-15",
    voucherType: "RIYADH W/S CREDIT",
    lockedSalesman: "AHMED NABIL",
  }), "THAMER MOHAMMAD AHMED QASEM");
});

test("a blank existing owner still accepts the invoice salesman", () => {
  assert.equal(resolveImportedBookOwner({
    existingSalesman: "  ",
    invoiceSalesman: "parvez",
  }), "PARVEZ");
});

test("placeholder and voucher-type helpers classify non-sales and placeholders", () => {
  assert.equal(isPlaceholderBookSalesman("NOT IN VOUCHER"), true);
  assert.equal(isPlaceholderBookSalesman("NOT ADDED IN VOUCHER"), true);
  assert.equal(isPlaceholderBookSalesman(" "), true);
  assert.equal(hasRealBookSalesman("SM002"), true);
  assert.equal(isOwnershipSalesVoucherType("Credit Note"), false);
  assert.equal(isOwnershipSalesVoucherType("Debit Note"), false);
  assert.equal(isOwnershipSalesVoucherType("RIYADH W/S CREDIT"), true);
  assert.equal(isOwnershipSalesVoucherType(""), true);
});

test("buildLatestCustomerMapFromRows prefers the latest real sales row for owner metadata when a later Credit Note exists", () => {
  const map = buildLatestCustomerMapFromRows([
    {
      customer_code: "1042",
      customer_name: "Al-Khamsa",
      salesman_code: "MOHOMED SABRY",
      transaction_date: "2026-11-17",
      voucher_type: "RIYADH W/S CREDIT",
      source_row_number: 1,
    },
    {
      customer_code: "1042",
      customer_name: "Al-Khamsa",
      salesman_code: "BELAL",
      transaction_date: "2026-12-24",
      voucher_type: "Credit Note",
      source_row_number: 2,
    },
  ]);

  const entry = map.get("1042");
  assert.equal(entry.transaction_date, "2026-12-24");
  assert.equal(entry.owner_salesman_code, "MOHOMED SABRY");
  assert.equal(entry.owner_transaction_date, "2026-11-17");
});

test("latest transaction date never moves backward", () => {
  assert.equal(laterTransactionDate("2026-03-10", "2025-12-02"), "2026-03-10");
  assert.equal(laterTransactionDate("2025-12-02", "2026-03-10"), "2026-03-10");
  assert.equal(laterTransactionDate("", "2026-03-10"), "2026-03-10");
  assert.equal(laterTransactionDate("2026-03-10", ""), "2026-03-10");
});

test("pickLatestCustomerRow prefers the newer transaction date", () => {
  const older = { customer_code: "1704", transaction_date: "2026-11-10", source_row_number: 99 };
  const newer = { customer_code: "1704", transaction_date: "2026-11-16", source_row_number: 1 };
  assert.equal(pickLatestCustomerRow(older, newer), newer);
  assert.equal(pickLatestCustomerRow(newer, older), newer);
});

test("pickLatestCustomerRow uses source_row_number when dates tie", () => {
  const first = { customer_code: "1704", transaction_date: "2026-11-16", source_row_number: 2 };
  const laterRow = { customer_code: "1704", transaction_date: "2026-11-16", source_row_number: 10 };
  assert.equal(pickLatestCustomerRow(first, laterRow), laterRow);
});

test("buildLatestCustomerMapFromRows keeps one latest row per customer code", () => {
  const map = buildLatestCustomerMapFromRows([
    {
      customer_code: "1704",
      customer_name: "Fahad Ali",
      salesman_code: "THAMER MOHAMMAD AHMED QASEM",
      transaction_date: "2026-11-10",
      source_row_number: 1,
    },
    {
      customer_code: "1704",
      customer_name: "Fahad Ali Hamad Al-Harbi Home Appliances Establishment",
      salesman_code: "THAMER MOHAMMAD AHMED QASEM",
      transaction_date: "2026-11-16",
      source_row_number: 2,
    },
    {
      customer_code: "1707",
      customer_name: "Zahrat Al-Khazzan",
      salesman_code: "BELAL",
      transaction_date: "2026-11-18",
      source_row_number: 3,
    },
    {
      customer_code: "  ",
      customer_name: "ignored",
      salesman_code: "BELAL",
      transaction_date: "2026-11-18",
      source_row_number: 4,
    },
  ]);

  assert.equal(map.size, 2);
  assert.equal(map.get("1704").customer_name, "Fahad Ali Hamad Al-Harbi Home Appliances Establishment");
  assert.equal(map.get("1704").transaction_date, "2026-11-16");
  assert.equal(map.get("1707").salesman_code, "BELAL");
});
