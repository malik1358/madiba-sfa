import test from "node:test";
import assert from "node:assert/strict";

import {
  isContinuousGpsUser,
  isWithinContinuousGpsWindow,
} from "../app/lib/continuousGpsUsers.js";

test("isContinuousGpsUser matches Nabil, Sohail, Abdul Rahman, and Fazlur only", () => {
  assert.equal(isContinuousGpsUser("22c23484-4bb5-413d-9038-77690b334629"), true);
  assert.equal(isContinuousGpsUser("34cf89cb-7526-498d-b735-d23f8d09496e"), true);
  assert.equal(isContinuousGpsUser("00d5223b-348a-429f-ba2e-942250040bf6"), true);
  assert.equal(isContinuousGpsUser("8eeeffe7-8af7-4326-84cd-267f30921ea0"), true);
  assert.equal(isContinuousGpsUser("00000000-0000-0000-0000-000000000000"), false);
});

test("isWithinContinuousGpsWindow allows 08:00-21:59 KSA and blocks overnight", () => {
  // 07:59 KSA = 04:59 UTC
  assert.equal(isWithinContinuousGpsWindow(new Date("2026-12-10T04:59:00Z")), false);
  // 08:00 KSA = 05:00 UTC
  assert.equal(isWithinContinuousGpsWindow(new Date("2026-12-10T05:00:00Z")), true);
  // 21:59 KSA = 18:59 UTC
  assert.equal(isWithinContinuousGpsWindow(new Date("2026-12-10T18:59:00Z")), true);
  // 22:00 KSA = 19:00 UTC
  assert.equal(isWithinContinuousGpsWindow(new Date("2026-12-10T19:00:00Z")), false);
});
