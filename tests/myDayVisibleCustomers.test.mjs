import test from "node:test";
import assert from "node:assert/strict";

import { loadMyDayVisibleCustomers } from "../app/lib/myDayVisibleCustomers.js";

test("loadMyDayVisibleCustomers keeps a preferred book when refresh returns empty", async () => {
  const preferred = [
    { customer_code: "1641", customer_name: "Naseem Al Mouj Company" },
    { customer_code: "1512", customer_name: "Other" },
  ];

  const result = await loadMyDayVisibleCustomers("token", { visibleSalesmanCodes: ["BELAL"] }, {
    preferredCustomers: preferred,
    preferredInactiveCustomers: [],
    fetchCustomers: async () => ({
      data: { customers: [], inactiveCustomers: [] },
      fromCache: false,
    }),
  });

  assert.equal(result.customers.length, 2);
  assert.equal(result.customers[0].customer_code, "1641");
  assert.equal(result.fromCache, true);
  assert.match(String(result.warning || ""), /empty/i);
});

test("loadMyDayVisibleCustomers returns the first non-empty payload", async () => {
  let calls = 0;
  const result = await loadMyDayVisibleCustomers("token", { visibleSalesmanCodes: ["BELAL"] }, {
    fetchCustomers: async (_token, _scope, attempt) => {
      calls += 1;
      if (attempt?.includeLatestNearVisit) {
        return { data: { customers: [], inactiveCustomers: [] }, fromCache: false };
      }
      return {
        data: {
          customers: [{ customer_code: "1641", customer_name: "Naseem" }],
          inactiveCustomers: [],
        },
        fromCache: false,
      };
    },
  });

  assert.equal(result.customers.length, 1);
  assert.equal(result.customers[0].customer_code, "1641");
  assert.ok(calls >= 2);
});

test("loadMyDayVisibleCustomers accepts a genuine empty book only after retries", async () => {
  let calls = 0;
  const result = await loadMyDayVisibleCustomers("token", { visibleSalesmanCodes: ["BELAL"] }, {
    fetchCustomers: async () => {
      calls += 1;
      return { data: { customers: [], inactiveCustomers: [] }, fromCache: false };
    },
  });

  assert.equal(result.customers.length, 0);
  assert.equal(calls, 5);
});
