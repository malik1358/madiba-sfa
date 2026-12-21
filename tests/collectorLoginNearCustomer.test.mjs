import test from "node:test";
import assert from "node:assert/strict";

import {
  COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
  customerGpsBoundingBox,
  findNearestCustomerPinWithinMeters,
  isNearAnyCustomerPin,
  shouldKeepCollectorAwayFromCustomerBanner,
  shouldWarnCollectorLoginAwayFromCustomer,
} from "../app/lib/collectorLoginNearCustomer.js";

const LOGIN = { latitude: 24.7136, longitude: 46.6753 };

test("collector login near-customer threshold is 500 m", () => {
  assert.equal(COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS, 500);
});

test("a customer pin within 500 m counts as near", () => {
  const nearby = [{
    customer_code: "1224",
    customer_name: "Near shop",
    latitude: 24.7137,
    longitude: 46.6754,
  }];
  const far = [{
    customer_code: "1300",
    customer_name: "Far shop",
    latitude: 24.8,
    longitude: 46.8,
  }];

  assert.equal(isNearAnyCustomerPin(nearby, LOGIN), true);
  assert.equal(isNearAnyCustomerPin(far, LOGIN), false);
  assert.equal(findNearestCustomerPinWithinMeters(nearby, LOGIN)?.customerCode, "1224");
});

test("collector warning is only for a far login with GPS", () => {
  assert.equal(shouldWarnCollectorLoginAwayFromCustomer({
    collectionOnly: true,
    loginLocation: LOGIN,
    nearCustomer: false,
  }), true);
  assert.equal(shouldWarnCollectorLoginAwayFromCustomer({
    collectionOnly: true,
    loginLocation: LOGIN,
    nearCustomer: true,
  }), false);
  assert.equal(shouldWarnCollectorLoginAwayFromCustomer({
    collectionOnly: false,
    loginLocation: LOGIN,
    nearCustomer: false,
  }), false);
  assert.equal(shouldWarnCollectorLoginAwayFromCustomer({
    collectionOnly: true,
    loginLocation: null,
    nearCustomer: false,
  }), false);
  assert.equal(shouldWarnCollectorLoginAwayFromCustomer({
    collectionOnly: true,
    loginLocation: LOGIN,
    nearCustomer: null,
  }), false);
});

test("away-from-customer banner stays until the collector is near a client", () => {
  assert.equal(shouldKeepCollectorAwayFromCustomerBanner({
    collectionOnly: true,
    warningActive: true,
    currentlyNearCustomer: false,
  }), true);
  assert.equal(shouldKeepCollectorAwayFromCustomerBanner({
    collectionOnly: true,
    warningActive: true,
    currentlyNearCustomer: null,
  }), true);
  assert.equal(shouldKeepCollectorAwayFromCustomerBanner({
    collectionOnly: true,
    warningActive: true,
    currentlyNearCustomer: true,
  }), false);
});

test("bounding box covers the 500 m search window", () => {
  const box = customerGpsBoundingBox(LOGIN.latitude, LOGIN.longitude, 500);
  assert.ok(box.minLat < LOGIN.latitude);
  assert.ok(box.maxLat > LOGIN.latitude);
  assert.ok(box.minLng < LOGIN.longitude);
  assert.ok(box.maxLng > LOGIN.longitude);
});
