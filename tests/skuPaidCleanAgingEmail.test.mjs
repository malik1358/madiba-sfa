import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SKU_PAID_CLEAN_AGING_EMAIL_TO,
  buildSkuPaidCleanAgingEmail,
  skuPaidCleanAgingEmailCc,
  skuPaidCleanAgingEmailClaimKey,
  skuPaidCleanAgingEmailRecipients,
  skuPaidCleanAgingEmailWeekMonday,
} from "../app/lib/skuPaidCleanAgingEmail.js";
import { resolveSkuPaidCleanAgingEmailSchedule } from "../app/lib/skuPaidCleanAgingEmailServer.js";

const REPORT = {
  asOfDate: "2026-12-28",
  months: [
    { label: "Jul", live: 343, sku: 87, paid2: 61, clean2: 38, clean3: 34, current: false },
    { label: "Aug", live: 377, sku: 109, paid2: 74, clean2: 47, clean3: 39, current: false },
    { label: "Sep", live: 423, sku: 124, paid2: 82, clean2: 60, clean3: 52, current: false },
    { label: "Oct", live: 457, sku: 147, paid2: 90, clean2: 69, clean3: 61, current: false },
    { label: "Nov", live: 501, sku: 166, paid2: 102, clean2: 77, clean3: 71, current: false },
    {
      label: "Dec MTD",
      live: 534,
      sku: 179,
      paid2: 111,
      clean2: 87,
      clean3: 79,
      current: true,
      outstandingAged: true,
      outstandingFileDate: "2026-12-27",
    },
  ],
  latest: { live: 534, sku: 179, paid2: 111, clean2: 87, clean3: 79 },
};

test("funnel email defaults to Malik", () => {
  assert.deepEqual(skuPaidCleanAgingEmailRecipients({}), [DEFAULT_SKU_PAID_CLEAN_AGING_EMAIL_TO]);
});

test("funnel test override replaces recipients and skips CC", () => {
  const env = {
    SKU_PAID_CLEAN_AGING_EMAIL_TEST_TO: "qa@example.com",
    SKU_PAID_CLEAN_AGING_EMAIL_CC: "copy@example.com",
  };
  const to = skuPaidCleanAgingEmailRecipients(env);
  assert.deepEqual(to, ["qa@example.com"]);
  assert.deepEqual(skuPaidCleanAgingEmailCc(env, to), []);
});

test("week claim uses Monday of the KSA week", () => {
  assert.equal(skuPaidCleanAgingEmailWeekMonday("2026-12-27"), "2026-12-21");
  assert.equal(
    skuPaidCleanAgingEmailClaimKey("2026-12-27"),
    "sku_paid_clean_aging_email:2026-12-21",
  );
});

test("weekly email body shows the BM-excluded funnel table", () => {
  const message = buildSkuPaidCleanAgingEmail({
    date: "2026-12-28",
    report: REPORT,
    previous: { clean2: 84 },
  });
  assert.match(message.subject, /28\/12\/2026/);
  assert.match(message.subject, /87 clean/);
  assert.match(message.html, /#0f4c5c/);
  assert.match(message.html, /Bought more than 15 SKUs/);
  assert.match(message.html, /Dec MTD/);
  assert.match(message.html, />87</);
  assert.match(message.html, />79</);
  assert.match(message.html, /Building-material customers are left out/);
  assert.match(message.html, /27\/12\/2026/);
  assert.equal(message.clean2, 87);
  assert.equal(message.clean3, 79);
});

test("scheduled weekly email skips Friday unless forced", () => {
  const friday = new Date("2026-12-25T05:32:00.000Z");
  const sunday = new Date("2026-12-27T05:32:00.000Z");
  assert.equal(resolveSkuPaidCleanAgingEmailSchedule(friday).skipped, true);
  assert.equal(resolveSkuPaidCleanAgingEmailSchedule(sunday).skipped, false);
  assert.equal(resolveSkuPaidCleanAgingEmailSchedule(sunday).date, "2026-12-27");
  assert.equal(resolveSkuPaidCleanAgingEmailSchedule(friday, { force: true }).skipped, false);
});
