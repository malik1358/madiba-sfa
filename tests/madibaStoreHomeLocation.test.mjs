import test from "node:test";
import assert from "node:assert/strict";

import {
  MADIBA_STORE_HOME_LOCATION_ERROR,
  MADIBA_STORE_LATITUDE,
  MADIBA_STORE_LONGITUDE,
  assertNotMadibaStoreHomeLocation,
} from "../app/lib/madibaStoreLocation.js";

test("salesman home cannot be the MADIBA store pin", () => {
  assert.throws(
    () => assertNotMadibaStoreHomeLocation({
      latitude: MADIBA_STORE_LATITUDE,
      longitude: MADIBA_STORE_LONGITUDE,
    }),
    (error) => error instanceof Error && error.message === MADIBA_STORE_HOME_LOCATION_ERROR,
  );

  assert.throws(
    () => assertNotMadibaStoreHomeLocation({
      latitude: MADIBA_STORE_LATITUDE + 0.0002,
      longitude: MADIBA_STORE_LONGITUDE,
    }),
    /MADIBA store/i,
  );

  assert.doesNotThrow(() => assertNotMadibaStoreHomeLocation({
    latitude: 24.63,
    longitude: 46.70,
  }));
});
