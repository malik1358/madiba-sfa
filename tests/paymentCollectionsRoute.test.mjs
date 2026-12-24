import test from "node:test";
import assert from "node:assert/strict";

import {
  ensureCollectionCustomerRecord,
  resolveExistingCollectionCustomerCode,
} from "../app/lib/customerCode.js";
import { collectionCustomerAccessScope } from "../app/lib/customerAccess.js";
import { buildSalesmanScopeMatchers } from "../app/lib/mutualSalesmanGroups.js";

test("resolveExistingCollectionCustomerCode reuses suffix account variants like 1608C", () => {
  assert.equal(resolveExistingCollectionCustomerCode(["1608C"], "1608"), "1608C");
  assert.equal(resolveExistingCollectionCustomerCode(["1608", "1608C"], "1608"), "1608C");
});

test("resolveExistingCollectionCustomerCode avoids unrelated numeric prefixes", () => {
  assert.equal(resolveExistingCollectionCustomerCode(["16080", "16081"], "1608"), "");
});

function createCustomerAdmin({ exact = null, fuzzy = [], insertError = null } = {}) {
  const calls = {
    inserted: [],
    exactPattern: "",
    ilikePattern: "",
  };

  const customersQuery = {
    ilike(column, pattern) {
      assert.equal(column, "customer_code");
      if (!pattern.includes("%")) {
        calls.exactPattern = pattern;
        return {
          async maybeSingle() {
            return {
              data: exact ? { customer_code: exact } : null,
              error: null,
            };
          },
        };
      }
      calls.ilikePattern = pattern;
      return {
        async limit(limitValue) {
          assert.equal(limitValue, 25);
          return {
            data: fuzzy.map((customer_code) => ({ customer_code })),
            error: null,
          };
        },
      };
    },
  };

  return {
    calls,
    from(table) {
      assert.equal(table, "customers");
      return {
        select(fields) {
          assert.equal(fields, "customer_code");
          return customersQuery;
        },
        async insert(row) {
          calls.inserted.push(row);
          return { error: insertError };
        },
      };
    },
  };
}

test("ensureCollectionCustomerRecord reuses existing suffix account variants instead of inserting duplicates", async () => {
  const admin = createCustomerAdmin({ fuzzy: ["1608C"] });

  const customerCode = await ensureCollectionCustomerRecord(admin, "1608", "1608 TEST CUSTOMER");

  assert.equal(customerCode, "1608C");
  assert.equal(admin.calls.exactPattern, "1608");
  assert.equal(admin.calls.ilikePattern, "1608%");
  assert.equal(admin.calls.inserted.length, 0);
});

test("ensureCollectionCustomerRecord preserves the stored exact customer code casing", async () => {
  const admin = createCustomerAdmin({ exact: "1608c" });

  const customerCode = await ensureCollectionCustomerRecord(admin, "1608C", "1608 TEST CUSTOMER");

  assert.equal(customerCode, "1608c");
  assert.equal(admin.calls.exactPattern, "1608C");
  assert.equal(admin.calls.ilikePattern, "");
  assert.equal(admin.calls.inserted.length, 0);
});

test("ensureCollectionCustomerRecord inserts a new customer only when no matching variant exists", async () => {
  const admin = createCustomerAdmin();

  const customerCode = await ensureCollectionCustomerRecord(admin, "1608", "1608 TEST CUSTOMER");

  assert.equal(customerCode, "1608");
  assert.deepEqual(admin.calls.inserted, [{
    customer_code: "1608",
    customer_name: "1608 TEST CUSTOMER",
    is_active: true,
  }]);
});

test("collectionCustomerAccessScope exposes matchers from scope profiles", () => {
  const scope = collectionCustomerAccessScope({
    hasAllAccess: false,
    visibleSalesmanCodes: ["MOINUDIN KHAJA"],
    sharedCustomerCodes: ["1507"],
    scopeProfiles: [{ salesman_code: "MOINUDIN KHAJA", salesman_name: "MOINUDIN KHAJA" }],
  });

  assert.equal(scope.hasAllAccess, false);
  assert.deepEqual(scope.visibleSalesmanCodes, ["MOINUDIN KHAJA"]);
  assert.deepEqual(scope.sharedCustomerCodes, ["1507"]);
  assert.equal(
    buildSalesmanScopeMatchers(scope.visibleMembers).codes.has("MOINUDIN KHAJA"),
    true,
  );
});

test("collectionCustomerAccessScope lets Thamer (SM002) access customer 1713 booked under his full Tally name", async () => {
  const { ensureCustomerVisibleToScope } = await import("../app/lib/customerAccess.js");
  const thamerScope = collectionCustomerAccessScope({
    hasAllAccess: false,
    visibleSalesmanCodes: ["SM002"],
    sharedCustomerCodes: [],
    scopeProfiles: [{ id: "thamer-1", salesman_code: "SM002", salesman_name: "Thamer" }],
  });

  const customerRow = {
    customer_code: "1713",
    customer_name: "Khaym Al-Jazeera Home Appliances Establishment",
    current_salesman_code: "THAMER MOHAMMAD AHMED QASEM",
    previous_salesman_code: null,
  };
  const admin = {
    from(table) {
      assert.equal(table, "customers");
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: customerRow, error: null };
                },
              };
            },
            ilike() {
              return {
                async maybeSingle() {
                  return { data: customerRow, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const visible = await ensureCustomerVisibleToScope(admin, "1713", thamerScope);
  assert.equal(visible.customer_code, "1713");
});
