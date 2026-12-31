import test from "node:test";
import assert from "node:assert/strict";

import { isSalesTeamRole, profileHasCompanyWideSalesScope } from "../app/lib/salesScopeAccess.js";

test("company-wide sales scope includes management and invoice makers", () => {
  assert.equal(profileHasCompanyWideSalesScope({ role: "admin" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "manager" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "report-user" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "report_user" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "invoice-maker" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "invoice_maker" }), true);
});

test("company-wide sales scope includes collectors so customer search is not empty", () => {
  assert.equal(profileHasCompanyWideSalesScope({ role: "collector", salesmanCode: "SM001" }), true);
  assert.equal(profileHasCompanyWideSalesScope({ role: "salesman", salesmanCode: "CL12" }), true);
  assert.equal(profileHasCompanyWideSalesScope({
    role: "salesman",
    salesmanCode: "PARVEZ",
    collectionOnlyMetadata: true,
  }), true);
});

test("ordinary salesmen stay book-scoped", () => {
  assert.equal(profileHasCompanyWideSalesScope({ role: "salesman", salesmanCode: "OSAMA" }), false);
  assert.equal(profileHasCompanyWideSalesScope({ role: "product-promoter", salesmanCode: "PP01" }), false);
});

test("isSalesTeamRole includes product promoters so bosses and promoters keep customer-history access", () => {
  for (const role of [
    "salesman",
    "manager",
    "admin",
    "report-user",
    "report_user",
    "invoice-maker",
    "invoice_maker",
    "product-promoter",
    "product_promoter",
    " Product-Promoter ",
  ]) {
    assert.equal(isSalesTeamRole(role), true, `expected ${role} to be in sales team`);
  }

  for (const role of ["collector", "guest", ""]) {
    assert.equal(isSalesTeamRole(role), false, `expected ${role || "<empty>"} to be excluded`);
  }
});
