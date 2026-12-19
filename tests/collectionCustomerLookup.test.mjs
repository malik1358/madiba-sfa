import test from "node:test";
import assert from "node:assert/strict";

import {
  COLLECTION_NAME_AMBIGUOUS,
  COLLECTION_NAME_NOT_FOUND,
  collectionLookupLooksLikeCode,
  collectionRowsMatchingQuery,
  resolveCollectionLookupCustomerCode,
  shouldAutoLookupCollectionCustomer,
} from "../app/lib/collectionCustomerLookup.js";

test("collection name filters are not treated as customer codes", () => {
  assert.equal(collectionLookupLooksLikeCode("Union"), false);
  assert.equal(shouldAutoLookupCollectionCustomer("Union"), false);
  assert.equal(shouldAutoLookupCollectionCustomer("art mart"), false);
  assert.equal(shouldAutoLookupCollectionCustomer("1071"), true);
  assert.equal(shouldAutoLookupCollectionCustomer("1071C"), true);
  assert.equal(collectionLookupLooksLikeCode("1071C ART MART"), true);
});

test("collectionRowsMatchingQuery finds a queued customer by name", () => {
  const rows = [
    { customer_code: "1501", customer_name: "UNION TRADING EST" },
    { customer_code: "1502", customer_name: "OTHER SHOP" },
  ];
  assert.deepEqual(
    collectionRowsMatchingQuery(rows, "Union").map((row) => row.customer_code),
    ["1501"],
  );
});

test("name lookup opens the only in-scope customer instead of treating the name as a code", async () => {
  const code = await resolveCollectionLookupCustomerCode(
    {},
    { hasAllAccess: true, visibleSalesmanCodes: [], scopeProfiles: [] },
    "Union",
    [],
    {
      async ensureCustomerVisibleToScope(_admin, customerCode) {
        if (String(customerCode).toUpperCase() === "1501") {
          return { customer_code: "1501", customer_name: "UNION TRADING EST" };
        }
        throw new Error("Customer not found.");
      },
      async findCustomersForSettlementSearch() {
        return [{ customer_code: "1501", customer_name: "UNION TRADING EST" }];
      },
    },
  );

  assert.equal(code, "1501");
});

test("missing name lookup does not report Customer not found", async () => {
  await assert.rejects(
    () => resolveCollectionLookupCustomerCode(
      {},
      { hasAllAccess: true, visibleSalesmanCodes: [], scopeProfiles: [] },
      "Union",
      [],
      {
        async ensureCustomerVisibleToScope() {
          throw new Error("Customer not found.");
        },
        async findCustomersForSettlementSearch() {
          return [];
        },
      },
    ),
    (error) => error.message === COLLECTION_NAME_NOT_FOUND,
  );
});

test("ambiguous name lookup asks for the customer code", async () => {
  await assert.rejects(
    () => resolveCollectionLookupCustomerCode(
      {},
      { hasAllAccess: true, visibleSalesmanCodes: [], scopeProfiles: [] },
      "Union",
      [],
      {
        async ensureCustomerVisibleToScope() {
          throw new Error("Customer not found.");
        },
        async findCustomersForSettlementSearch() {
          return [
            { customer_code: "1501", customer_name: "UNION TRADING EST" },
            { customer_code: "1502", customer_name: "UNION STAR" },
          ];
        },
      },
    ),
    (error) => error.message === COLLECTION_NAME_AMBIGUOUS,
  );
});

test("unknown customer codes still fail as Customer not found", async () => {
  await assert.rejects(
    () => resolveCollectionLookupCustomerCode(
      {},
      { hasAllAccess: true, visibleSalesmanCodes: [], scopeProfiles: [] },
      "9999",
      [],
      {
        async ensureCustomerVisibleToScope() {
          throw new Error("Customer not found.");
        },
        async findCustomersForSettlementSearch() {
          return [{ customer_code: "1501", customer_name: "UNION TRADING EST" }];
        },
      },
    ),
    /Customer not found/,
  );
});
