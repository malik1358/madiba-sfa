import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPendingOrdersOrFilter,
  collectPagedRows,
  filterPendingOrdersForScope,
  pendingOrdersVisibilityFromScope,
} from "../app/lib/pendingOrdersQuery.js";

test("filterPendingOrdersForScope returns all rows for pendingOrdersHasAllAccess", () => {
  const orders = [
    { id: 1, created_by: "user-a", salesman_code: "SM001" },
    { id: 2, created_by: "user-b", salesman_code: "SM002" },
  ];

  assert.deepEqual(
    filterPendingOrdersForScope(orders, { pendingOrdersHasAllAccess: true, hasAllAccess: true }),
    orders,
  );
});

test("filterPendingOrdersForScope ignores Soyeb-style hasAllAccess without pendingOrdersHasAllAccess", () => {
  const orders = [
    { id: 1, created_by: "user-a", salesman_code: "SM001" },
    { id: 2, created_by: "user-b", salesman_code: "SM002" },
    { id: 3, created_by: "user-c", salesman_code: "SM003" },
  ];

  const filtered = filterPendingOrdersForScope(orders, {
    hasAllAccess: true,
    pendingOrdersHasAllAccess: false,
    reportingChainUserIds: ["user-a"],
    reportingChainSalesmanCodes: ["SM002"],
    // Mutual / full sales-scope peers must not leak into the queue
    visibleUserIds: ["user-a", "user-b", "user-c"],
    visibleSalesmanCodes: ["SM001", "SM002", "SM003"],
  });

  assert.deepEqual(filtered.map((row) => row.id), [1, 2]);
});

test("filterPendingOrdersForScope limits rows to reporting chain creators or salesmen", () => {
  const orders = [
    { id: 1, created_by: "user-a", salesman_code: "SM001" },
    { id: 2, created_by: "user-b", salesman_code: "SM002" },
    { id: 3, created_by: "user-c", salesman_code: "SM003" },
  ];

  const filtered = filterPendingOrdersForScope(orders, {
    hasAllAccess: false,
    pendingOrdersHasAllAccess: false,
    reportingChainUserIds: ["user-a"],
    reportingChainSalesmanCodes: ["SM002"],
  });

  assert.deepEqual(filtered.map((row) => row.id), [1, 2]);
});

test("pendingOrdersVisibilityFromScope falls back to legacy visible lists", () => {
  const visibility = pendingOrdersVisibilityFromScope({
    hasAllAccess: false,
    visibleUserIds: ["user-a"],
    visibleSalesmanCodes: ["sm002"],
  });

  assert.equal(visibility.hasAllAccess, false);
  assert.deepEqual(visibility.userIds, ["user-a"]);
  assert.deepEqual(visibility.salesmanCodes, ["SM002"]);
});

test("buildPendingOrdersOrFilter is null for company-wide and empty for no identities", () => {
  assert.equal(buildPendingOrdersOrFilter({ pendingOrdersHasAllAccess: true }), null);
  assert.equal(buildPendingOrdersOrFilter({
    pendingOrdersHasAllAccess: false,
    reportingChainUserIds: [],
    reportingChainSalesmanCodes: [],
  }), "");
});

test("collectPagedRows keeps reading past the old 500-row pending-orders window", async () => {
  const source = Array.from({ length: 1250 }, (_, index) => ({ id: index + 1 }));
  const pages = [];

  const rows = await collectPagedRows(async (from, to) => {
    pages.push([from, to]);
    return source.slice(from, to + 1);
  }, { pageSize: 500 });

  assert.equal(rows.length, 1250);
  assert.deepEqual(pages, [[0, 499], [500, 999], [1000, 1499]]);
  assert.equal(rows[0].id, 1);
  assert.equal(rows.at(-1).id, 1250);
});

test("buildPendingOrdersOrFilter includes salesman codes and creators", () => {
  const filter = buildPendingOrdersOrFilter({
    pendingOrdersHasAllAccess: false,
    reportingChainUserIds: ["aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"],
    reportingChainSalesmanCodes: ["SM001", "sm002"],
  });

  assert.match(filter, /salesman_code\.in\.\("SM001","SM002"\)/);
  assert.match(filter, /created_by\.in\.\(aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\)/);
});
