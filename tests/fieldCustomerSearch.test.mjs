import test from "node:test";
import assert from "node:assert/strict";

import {
  customerMatchesFieldSearch,
  rankFieldSearchRows,
} from "../app/lib/fieldCustomerSearch.js";
import { customerMatchesVisitSearch, filterAndRankVisitCustomers } from "../app/management/my-day/visitPriority.js";
import { matchesCollectionCustomerQuery } from "../app/lib/collectionQueueSearch.js";

const customer = {
  customer_code: "2003",
  customer_name: "Prompt Payer Trading",
  city: "Riyadh",
  area: "Olaya",
  mobile: "0501234567",
  latest_transaction_date: "2026-12-14",
};

test("field search matches phone, city, and area", () => {
  assert.equal(customerMatchesFieldSearch(customer, "0501234567"), true);
  assert.equal(customerMatchesFieldSearch(customer, "501234567"), true);
  assert.equal(customerMatchesFieldSearch(customer, "Olaya"), true);
  assert.equal(customerMatchesFieldSearch(customer, "Riyadh"), true);
  assert.equal(customerMatchesFieldSearch(customer, "Jeddah"), false);
  assert.equal(customerMatchesVisitSearch(customer, "0501234567"), true);
  assert.equal(matchesCollectionCustomerQuery(customer, "Olaya"), true);
  assert.equal(matchesCollectionCustomerQuery(customer, "0501234567"), true);
});

test("search ranking puts nearby customers first, then the most recent", () => {
  const ranked = rankFieldSearchRows([
    { customer_code: "1", customer_name: "Older", latest_transaction_date: "2026-01-01" },
    { customer_code: "2", customer_name: "Nearby", latest_transaction_date: "2026-02-01" },
    { customer_code: "3", customer_name: "Recent", latest_transaction_date: "2026-12-01" },
  ], { nearestCodes: ["2"] });
  assert.deepEqual(ranked.map((row) => row.customer_code), ["2", "3", "1"]);
});

test("My Day keeps outstanding order until a search is typed", () => {
  const rows = [
    { customer_code: "A", customer_name: "Alpha", outstanding_above_90: 10, recent_sales_value: 1 },
    { customer_code: "B", customer_name: "Beta", outstanding_0_30: 10, recent_sales_value: 9 },
  ];
  assert.deepEqual(filterAndRankVisitCustomers(rows, "").map((row) => row.customer_code), ["B", "A"]);
});
