import test from "node:test";
import assert from "node:assert/strict";
import {
  BILL_MISMATCH_EMAIL_KEY_PREFIX,
  DEFAULT_BILL_MISMATCH_EMAIL_TO,
  billMismatchEmailRecipients,
  buildBillMismatchEmail,
  summarizeBillMismatches,
} from "../app/lib/billMismatchEmail.js";
import {
  resolveBillMismatchEmailSchedule,
  runBillMismatchEmailCycle,
} from "../app/lib/billMismatchEmailServer.js";

const ROWS = [
  {
    customer_code: "1708",
    customer_name: "King Perfumes Trading Establishment",
    salesman_name: "Basheer Karuval",
    bill_ref: "JNFD/022",
    bill_date: "2026-11-23",
    pending_amount: 40621.24,
    invoice_days: 17,
    mismatch_type: "ref_missing",
    note: "This reference does not appear anywhere in the sales data.",
  },
  {
    customer_code: "1724",
    customer_name: "Dawar Al Basem Trading Company",
    salesman_name: "Basheer Karuval",
    bill_ref: "JNFD/028",
    bill_date: "2026-11-30",
    pending_amount: 3573.38,
    invoice_days: 10,
    mismatch_type: "ref_missing",
    note: "This reference does not appear anywhere in the sales data.",
  },
];

test("default recipients are Badrish, Vinit, Chaina (kewlani) and Malik", () => {
  assert.deepEqual(billMismatchEmailRecipients({}), DEFAULT_BILL_MISMATCH_EMAIL_TO);
  assert.ok(DEFAULT_BILL_MISMATCH_EMAIL_TO.includes("kewlani@noorshukran.com"));
  assert.ok(DEFAULT_BILL_MISMATCH_EMAIL_TO.includes("badrish.thapliyal@noorshukran.com"));
  assert.ok(DEFAULT_BILL_MISMATCH_EMAIL_TO.includes("vinit.kulkarni@noorshukran.com"));
  assert.ok(DEFAULT_BILL_MISMATCH_EMAIL_TO.includes("malik@pinasz.com"));
});

test("test-send override replaces the default list", () => {
  assert.deepEqual(
    billMismatchEmailRecipients({ BILL_MISMATCH_EMAIL_TEST_TO: "malik@pinasz.com" }),
    ["malik@pinasz.com"],
  );
});

test("summary totals count and pending amount", () => {
  const totals = summarizeBillMismatches(ROWS);
  assert.equal(totals.count, 2);
  assert.equal(totals.pending, 44194.62);
  assert.equal(totals.byType.ref_missing.count, 2);
});

test("email subject, body and totals list each bill with a total footer", () => {
  const message = buildBillMismatchEmail({
    rows: ROWS,
    builtAt: "2026-12-11T05:57:10.597Z",
    now: new Date("2026-12-12T06:00:00Z"),
    env: { APP_ORIGIN: "https://madiba-sfa.vercel.app" },
  });
  assert.match(message.subject, /Bill mismatch · 12\/12\/2026 · 2 bills · 44,194\.62 SAR/);
  assert.match(message.html, /JNFD\/022/);
  assert.match(message.html, /JNFD\/028/);
  assert.match(message.html, /Total \(2 bills\)/);
  assert.match(message.html, /#0f4c5c/);
  assert.match(message.text, /JNFD\/022/);
});

test("empty dataset renders a no-mismatch message", () => {
  const message = buildBillMismatchEmail({ rows: [], now: new Date("2026-12-12T06:00:00Z") });
  assert.match(message.html, /No bill mismatches/);
  assert.equal(message.totals.count, 0);
});

test("Friday is skipped on the schedule, forced sends still run", () => {
  const friday = new Date("2026-12-11T06:00:00Z");
  assert.equal(resolveBillMismatchEmailSchedule(friday).skipped, true);
  assert.equal(resolveBillMismatchEmailSchedule(friday, { force: true }).skipped, false);
  const saturday = new Date("2026-12-12T06:00:00Z");
  assert.equal(resolveBillMismatchEmailSchedule(saturday).skipped, false);
});

function fakeAdmin() {
  return { id: "admin" };
}

test("cycle sends once to the default list with no CC and claims the KSA day", async () => {
  const sent = [];
  const claims = [];
  const finished = [];
  const result = await runBillMismatchEmailCycle(fakeAdmin(), {
    now: new Date("2026-12-12T06:00:00Z"),
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" },
    readDataset: async () => ({ mismatchRows: ROWS, builtAt: "2026-12-11T05:57:10.597Z" }),
    send: async (message) => { sent.push(message); },
    claimSend: async (_admin, date) => {
      claims.push(date);
      return { settingKey: `${BILL_MISMATCH_EMAIL_KEY_PREFIX}${date}`, claim: "tok" };
    },
    finishSend: async (_admin, claim, counts) => { finished.push({ claim, counts }); },
  });

  assert.equal(result.skipped, false);
  assert.equal(result.sentCount, 1);
  assert.equal(result.lineCount, 2);
  assert.deepEqual(claims, ["2026-12-12"]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, DEFAULT_BILL_MISMATCH_EMAIL_TO);
  assert.deepEqual(sent[0].cc, []);
  assert.equal(finished[0].counts.lineCount, 2);
});

test("cycle sends nothing when there are no mismatches but marks the day", async () => {
  let sendCount = 0;
  let finishedCounts = null;
  const result = await runBillMismatchEmailCycle(fakeAdmin(), {
    now: new Date("2026-12-12T06:00:00Z"),
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" },
    readDataset: async () => ({ mismatchRows: [] }),
    send: async () => { sendCount += 1; },
    claimSend: async () => ({ settingKey: "k", claim: "tok" }),
    finishSend: async (_admin, _claim, counts) => { finishedCounts = counts; },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "no_mismatches");
  assert.equal(sendCount, 0);
  assert.equal(finishedCounts.lineCount, 0);
});

test("cycle returns already_claimed without sending a second digest", async () => {
  let sendCount = 0;
  const result = await runBillMismatchEmailCycle(fakeAdmin(), {
    now: new Date("2026-12-12T06:00:00Z"),
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" },
    readDataset: async () => ({ mismatchRows: ROWS }),
    send: async () => { sendCount += 1; },
    claimSend: async () => null,
  });
  assert.equal(result.reason, "already_claimed_or_sent");
  assert.equal(sendCount, 0);
});

test("a failed send releases the claim so the next run can retry", async () => {
  let released = false;
  await assert.rejects(runBillMismatchEmailCycle(fakeAdmin(), {
    now: new Date("2026-12-12T06:00:00Z"),
    env: { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" },
    readDataset: async () => ({ mismatchRows: ROWS }),
    send: async () => { throw new Error("smtp down"); },
    claimSend: async () => ({ settingKey: "k", claim: "tok" }),
    releaseSend: async () => { released = true; },
  }), /smtp down/);
  assert.equal(released, true);
});
