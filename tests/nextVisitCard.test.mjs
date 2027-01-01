import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("Home promotes the nearest customer into a next-visit card", () => {
  const source = fs.readFileSync(new URL("../app/components/DashboardNearestCustomers.jsx", import.meta.url), "utf8");
  assert.match(source, /NextVisitCard/);
  assert.match(source, /suggestions\.slice\(1\)/);
  assert.match(source, /Check in/);
  assert.match(source, /Collect/);
});
