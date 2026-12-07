import test from "node:test";
import assert from "node:assert/strict";

import { resolveCustomerAuditSalesmanFilter } from "../app/management/customer-audit/lib/helpers.js";

test("customer audit salesman filter keeps all (empty) and in-list picks", () => {
  assert.deepEqual(resolveCustomerAuditSalesmanFilter([], ["OSAMA"]), []);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter("ALL", ["OSAMA"]), []);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["OSAMA"], ["OSAMA", "ZIA"]), ["OSAMA"]);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["OSAMA", "ZIA"], ["OSAMA", "ZIA"]), ["OSAMA", "ZIA"]);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter("OSAMA", ["OSAMA", "ZIA"]), ["OSAMA"]);
});

test("customer audit salesman filter drops stale picks missing from current results", () => {
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["AHMED NABIL"], ["OSAMA"]), []);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["AHMED NABIL", "OSAMA"], ["OSAMA"]), ["OSAMA"]);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["AHMED NABIL"], []), []);
  assert.deepEqual(resolveCustomerAuditSalesmanFilter(["AHMED NABIL"], null), []);
});
