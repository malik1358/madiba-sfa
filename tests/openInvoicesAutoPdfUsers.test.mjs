import assert from "node:assert/strict";
import test from "node:test";
import {
  canAutoExportOpenInvoicesPdf,
} from "../app/lib/openInvoicesAutoPdfUsers.js";

test("Asrar and Zia identities get open-invoices auto PDF with Export Ledger PDF", () => {
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "salesman",
    salesmanCode: "ZIA",
  }), true);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "salesman",
    salesmanName: "Asrar Ahmed",
  }), true);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "salesman",
    salesmanName: "Ashrar",
  }), true);
});

test("admin and Malik get open-invoices auto PDF with Export Ledger PDF", () => {
  assert.equal(canAutoExportOpenInvoicesPdf({ role: "admin" }), true);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "manager",
    email: "malik@pinasz.com",
  }), true);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "manager",
    salesmanName: "Malik",
  }), true);
});

test("other salesmen and report-user do not get the auto open-invoices PDF", () => {
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "salesman",
    salesmanCode: "PARVEZ",
    salesmanName: "Parvez",
  }), false);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "report-user",
    salesmanCode: "RU01",
  }), false);
  assert.equal(canAutoExportOpenInvoicesPdf({
    role: "manager",
    salesmanName: "Soyeb",
  }), false);
  assert.equal(canAutoExportOpenInvoicesPdf({}), false);
});
