import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUnclassifiedItemRows,
  buildUnclassifiedItemsEmail,
  isUnclassifiedSalesCategory,
  unclassifiedItemsEmailCc,
  unclassifiedItemsEmailRecipients,
} from "../app/lib/unclassifiedItemsEmail.js";
import { runUnclassifiedItemsEmailCycle } from "../app/lib/unclassifiedItemsEmailServer.js";

const env = { SMTP_HOST: "test.invalid", SMTP_FROM: "reports@example.com" };

// Newest first, as loadUnclassifiedSalesRows returns them.
const sourceRows = [
  { id: 9, item_code: "lp00381", item_name: "Leather Gloves <Red>", category: null, transaction_date: "2026-11-30" },
  { id: 8, item_code: "A006294", item_name: "  MADIBA   GLUE STICK  ", category: null, transaction_date: "2026-12-07" },
  { id: 7, item_code: "A006294", item_name: "MADIBA GLUE STICK old", category: "", transaction_date: "2026-10-01" },
  { id: 6, item_code: "A000100", item_name: "Classified item", category: "Stationery", transaction_date: "2026-12-07" },
  { id: 5, item_code: "A000200", item_name: "Unclassified text", category: "unclassified", transaction_date: "2026-12-06" },
  { id: 4, item_code: "A000300", item_name: "", category: null, transaction_date: "2026-12-05" },
];

test("unclassified category means null, blank, or Unclassified text", () => {
  assert.equal(isUnclassifiedSalesCategory(null), true);
  assert.equal(isUnclassifiedSalesCategory("   "), true);
  assert.equal(isUnclassifiedSalesCategory("unclassified"), true);
  assert.equal(isUnclassifiedSalesCategory("Stationery"), false);
});

test("unclassified rows aggregate per item code with the newest raw name", () => {
  const rows = buildUnclassifiedItemRows(sourceRows);
  assert.deepEqual(rows.map((row) => row.code), ["A000200", "A000300", "A006294", "LP00381"]);

  const glue = rows.find((row) => row.code === "A006294");
  assert.equal(glue.name, "MADIBA GLUE STICK");
  assert.equal(glue.lines, 2);
  assert.equal(glue.lastSaleDate, "2026-12-07");

  const blankName = rows.find((row) => row.code === "A000300");
  assert.equal(blankName.name, "A000300");
});

test("classified items are never listed", () => {
  const codes = buildUnclassifiedItemRows(sourceRows).map((row) => row.code);
  assert.equal(codes.includes("A000100"), false);
});

test("recipients default to Malik, Vinit, Jenil and Shreyans and honour overrides", () => {
  assert.deepEqual(unclassifiedItemsEmailRecipients({}), [
    "malik@pinasz.com",
    "vinit.kulkarni@noorshukran.com",
    "jenil.modi@noorshukran.com",
    "shreyansh.sharma@noorshukran.com",
  ]);
  assert.deepEqual(
    unclassifiedItemsEmailRecipients({ UNCLASSIFIED_ITEMS_EMAIL_TEST_TO: "ops@example.com" }),
    ["ops@example.com"],
  );
});

test("cc defaults to Badrish, skips on a test send, and drops addresses already on To", () => {
  assert.deepEqual(unclassifiedItemsEmailCc({}, [
    "malik@pinasz.com",
    "vinit.kulkarni@noorshukran.com",
    "jenil.modi@noorshukran.com",
    "shreyansh.sharma@noorshukran.com",
  ]), ["badrish.thapliyal@noorshukran.com"]);
  assert.deepEqual(
    unclassifiedItemsEmailCc({ UNCLASSIFIED_ITEMS_EMAIL_CC: "ops@example.com" }, ["malik@pinasz.com"]),
    ["badrish.thapliyal@noorshukran.com", "ops@example.com"],
  );
  assert.deepEqual(
    unclassifiedItemsEmailCc({}, ["badrish.thapliyal@noorshukran.com"]),
    [],
  );
  assert.deepEqual(
    unclassifiedItemsEmailCc({ UNCLASSIFIED_ITEMS_EMAIL_TEST_TO: "ops@example.com" }, ["ops@example.com"]),
    [],
  );
});

test("email lists raw names, escapes HTML, and shows the total footer", () => {
  const rows = buildUnclassifiedItemRows(sourceRows);
  const email = buildUnclassifiedItemsEmail({ date: "2026-12-10", rows });
  assert.equal(email.subject, "Unclassified items - 2026-12-10 (4)");
  assert.match(email.html, /#0f4c5c/);
  assert.match(email.html, /#f4fafa/);
  assert.match(email.html, /Leather Gloves &lt;Red&gt;/);
  assert.match(email.html, />Total items</);
  assert.match(email.text, /A006294 \| MADIBA GLUE STICK \| 2 \| 2026-12-07/);
  assert.match(email.text, /Total items: 4 \(sales lines: 5\)/);
});

test("daily cycle sends to both recipients when items exist", async () => {
  const messages = [];
  const result = await runUnclassifiedItemsEmailCycle({}, {
    now: new Date("2026-12-10T05:45:00Z"),
    env,
    loadRows: async () => sourceRows,
    claimSend: async () => ({ settingKey: "k", claim: "c" }),
    finishSend: async () => {},
    releaseSend: async () => {},
    send: async (message) => messages.push(message),
  });
  assert.equal(result.sentCount, 1);
  assert.equal(result.items, 4);
  assert.deepEqual(messages[0].to, [
    "malik@pinasz.com",
    "vinit.kulkarni@noorshukran.com",
    "jenil.modi@noorshukran.com",
    "shreyansh.sharma@noorshukran.com",
  ]);
  assert.deepEqual(messages[0].cc, ["badrish.thapliyal@noorshukran.com"]);
  assert.equal(messages[0].subject, "Unclassified items - 2026-12-10 (4)");
});

test("daily cycle sends nothing and claims nothing when the list is empty", async () => {
  let claimed = 0;
  const result = await runUnclassifiedItemsEmailCycle({}, {
    env,
    loadRows: async () => [{ item_code: "A1", item_name: "Classified", category: "Stationery" }],
    claimSend: async () => { claimed += 1; return { settingKey: "k", claim: "c" }; },
    send: async () => { throw new Error("should not send"); },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "no_unclassified_items");
  assert.equal(claimed, 0);
});

test("a second run the same day is skipped by the claim", async () => {
  const result = await runUnclassifiedItemsEmailCycle({}, {
    env,
    loadRows: async () => sourceRows,
    claimSend: async () => null,
    send: async () => { throw new Error("should not send"); },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "already_claimed_or_sent");
});

test("a failed send releases the claim", async () => {
  let released = 0;
  await assert.rejects(
    runUnclassifiedItemsEmailCycle({}, {
      env,
      loadRows: async () => sourceRows,
      claimSend: async () => ({ settingKey: "k", claim: "c" }),
      releaseSend: async () => { released += 1; },
      send: async () => { throw new Error("send failed"); },
    }),
    /send failed/,
  );
  assert.equal(released, 1);
});
