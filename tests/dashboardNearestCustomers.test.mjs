import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNearestCustomerActionLinks,
  buildNearestCustomerActions,
  buildNearestCustomerNavigateHandlers,
} from "../app/lib/dashboardNearestCustomers.js";

const customer = {
  customer_code: "C100",
  customer_name: "Al Madina",
  current_salesman_code: "S12",
};

const fullAccess = {
  modules: {
    visitWithoutOrder: true,
    productCatalogue: true,
    paymentCollections: true,
  },
};

test("salesman sees visit, new order, and payment-collections links", () => {
  const actions = buildNearestCustomerActionLinks(customer, fullAccess);

  assert.deepEqual(actions.map((action) => action.key), ["visit", "order", "collection"]);
  assert.equal(actions[0].href, "/management/visit-without-order?customer_code=C100&customer_name=Al+Madina&salesman_code=S12");
  assert.equal(actions[1].href, "/management/product-catalogue?customer_code=C100&customer_name=Al+Madina&salesman_code=S12");
  assert.equal(actions[2].href, "/management/payment-collections?customer=C100");
});

test("manager sees payment-collections instead of my-collections", () => {
  const actions = buildNearestCustomerActionLinks(customer, {
    canAccess: (key) => ["visitWithoutOrder", "productCatalogue", "paymentCollections"].includes(key),
  });

  assert.equal(actions.at(-1).href, "/management/payment-collections?customer=C100");
});

test("legacy myCollections access still links to my-collections", () => {
  const actions = buildNearestCustomerActionLinks(customer, {
    canAccess: (key) => key === "myCollections",
  });

  assert.equal(actions.at(-1).href, "/management/my-collections?customer=C100");
});

test("skips modules the user cannot access", () => {
  const actions = buildNearestCustomerActionLinks(customer, {
    modules: { productCatalogue: true },
  });

  assert.deepEqual(actions.map((action) => action.key), ["order"]);
});

test("returns no actions without a customer code", () => {
  assert.deepEqual(buildNearestCustomerActionLinks({ customer_name: "Al Madina" }, { modules: { productCatalogue: true } }), []);
});

test("replaces visit link with onClick when a visit handler is provided", () => {
  const selected = [];
  const actions = buildNearestCustomerActions(customer, fullAccess, {}, {
    visit: (row) => selected.push(row.customer_code),
  });

  assert.equal(actions[0].href, undefined);
  assert.equal(typeof actions[0].onClick, "function");
  assert.equal(actions[1].href, "/management/product-catalogue?customer_code=C100&customer_name=Al+Madina&salesman_code=S12");
  assert.equal(actions[2].href, "/management/payment-collections?customer=C100");

  actions[0].onClick();
  assert.deepEqual(selected, ["C100"]);
});

test("navigate handlers push visit-without-order with the customer query", () => {
  const pushed = [];
  const handlers = buildNearestCustomerNavigateHandlers(
    { push: (href) => pushed.push(href) },
    fullAccess,
  );
  const actions = buildNearestCustomerActions(customer, fullAccess, {}, handlers);

  assert.equal(actions.every((action) => typeof action.onClick === "function"), true);
  actions[0].onClick();
  actions[1].onClick();
  actions[2].onClick();

  assert.deepEqual(pushed, [
    "/management/visit-without-order?customer_code=C100&customer_name=Al+Madina&salesman_code=S12",
    "/management/product-catalogue?customer_code=C100&customer_name=Al+Madina&salesman_code=S12",
    "/management/payment-collections?customer=C100",
  ]);
});
