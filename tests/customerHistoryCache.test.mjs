import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  clearAllCustomerHistoryCaches,
  clearCustomerHistoryCacheForCode,
  customerHistoryCacheKeyPrefix,
} from "../app/lib/customerHistoryCache.js";

test("customer history cache key prefix is uppercase and scoped", () => {
  assert.equal(customerHistoryCacheKeyPrefix("1009"), "customer_history_cache:1009");
  assert.equal(customerHistoryCacheKeyPrefix(" 1009c "), "customer_history_cache:1009C");
  assert.equal(customerHistoryCacheKeyPrefix(""), "customer_history_cache:");
});

test("clearCustomerHistoryCacheForCode deletes matching settings keys", async () => {
  const deleted = [];
  const admin = {
    from(table) {
      assert.equal(table, "system_settings");
      return {
        select() {
          return {
            like(_column, pattern) {
              assert.equal(pattern, "customer_history_cache:1009%");
              return Promise.resolve({
                data: [
                  { setting_key: "customer_history_cache:1009:abc:s27" },
                  { setting_key: "customer_history_cache:1009:xyz:s27:full" },
                ],
                error: null,
              });
            },
          };
        },
        delete() {
          return {
            in(_column, keys) {
              deleted.push(...keys);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };

  const count = await clearCustomerHistoryCacheForCode(admin, "1009");
  assert.equal(count, 2);
  assert.deepEqual(deleted, [
    "customer_history_cache:1009:abc:s27",
    "customer_history_cache:1009:xyz:s27:full",
  ]);
});

test("clearAllCustomerHistoryCaches pages deletes in chunks", async () => {
  const keys = Array.from({ length: 3 }, (_, index) => `customer_history_cache:C${index}:s27`);
  const deletedChunks = [];
  const admin = {
    from(table) {
      assert.equal(table, "system_settings");
      return {
        select() {
          return {
            like(_column, pattern) {
              assert.equal(pattern, "customer_history_cache:%");
              return Promise.resolve({ data: keys.map((setting_key) => ({ setting_key })), error: null });
            },
          };
        },
        delete() {
          return {
            in(_column, chunk) {
              deletedChunks.push(chunk);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };

  const count = await clearAllCustomerHistoryCaches(admin);
  assert.equal(count, 3);
  assert.deepEqual(deletedChunks, [keys]);
});

test("import-sales clears server customer history caches after upload", () => {
  const source = readFileSync(new URL("../app/api/import-sales/route.js", import.meta.url), "utf8");
  assert.match(source, /clearAllCustomerHistoryCaches/);
  assert.match(source, /Customer history caches cleared after sales upload/);
});
