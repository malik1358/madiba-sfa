import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPromoterSalesmanOverlapEmail,
  promoterSalesmanOverlapEmailRecipients,
} from "../app/lib/promoterSalesmanOverlapEmail.js";
import {
  resolvePromoterSalesmanOverlapEmailSchedule,
  runPromoterSalesmanOverlapEmailCycle,
} from "../app/lib/promoterSalesmanOverlapEmailServer.js";
import {
  findPromoterSalesmanOverlaps,
  extractCustomerFromNote,
} from "../app/lib/promoterSalesmanOverlap.js";

function note({ customerCode, customerName, outcome, lat, lng }) {
  return JSON.stringify({
    customer_code: customerCode,
    customer_name: customerName,
    outcome,
    location: { latitude: lat, longitude: lng },
  });
}

function event(overrides = {}) {
  return {
    userId: "u1",
    role: "product-promoter",
    salesmanCode: "PP001",
    salesmanName: "Promoter",
    entryType: "VISIT_REPORT",
    createdAt: "2026-12-05T07:37:00.000Z",
    note: note({
      customerCode: "1546",
      customerName: "Musisat",
      outcome: "COME_BACK_LATER",
      lat: 24.7,
      lng: 46.7,
    }),
    ...overrides,
  };
}

test("extractCustomerFromNote reads code name outcome and GPS", () => {
  const parsed = extractCustomerFromNote(note({
    customerCode: "1099c",
    customerName: "Daem",
    outcome: "COME_BACK_LATER",
    lat: 24.1,
    lng: 46.2,
  }));
  assert.equal(parsed.customerCode, "1099C");
  assert.equal(parsed.customerName, "Daem");
  assert.equal(parsed.outcome, "COME_BACK_LATER");
  assert.equal(parsed.latitude, 24.1);
  assert.equal(parsed.longitude, 46.2);
});

test("findPromoterSalesmanOverlaps keeps closest same-customer pair within 60 minutes", () => {
  const rows = findPromoterSalesmanOverlaps([
    event(),
    event({
      userId: "u2",
      role: "salesman",
      salesmanCode: "BELAL",
      salesmanName: "BELAL",
      entryType: "ORDER_SUBMITTED",
      createdAt: "2026-12-05T07:54:00.000Z",
      note: note({
        customerCode: "1546",
        customerName: "Musisat",
        outcome: "",
        lat: 24.70005,
        lng: 46.70005,
      }),
    }),
    event({
      userId: "u2",
      role: "salesman",
      salesmanCode: "BELAL",
      salesmanName: "BELAL",
      entryType: "VISIT_REPORT",
      createdAt: "2026-12-05T09:00:00.000Z",
      note: note({
        customerCode: "1546",
        customerName: "Musisat",
        outcome: "COME_BACK_LATER",
        lat: 24.70005,
        lng: 46.70005,
      }),
    }),
    event({
      userId: "u3",
      role: "salesman",
      salesmanCode: "GEORGE",
      salesmanName: "GEORGE",
      createdAt: "2026-12-05T10:00:00.000Z",
      note: note({
        customerCode: "9999",
        customerName: "Other",
        outcome: "COME_BACK_LATER",
        lat: 24.8,
        lng: 46.8,
      }),
    }),
  ]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].customerCode, "1546");
  assert.equal(rows[0].salesmanCode, "BELAL");
  assert.equal(rows[0].gapMinutes, 17);
  assert.ok(rows[0].distanceMeters != null && rows[0].distanceMeters < 50);
});

test("findPromoterSalesmanOverlaps ignores gaps over 60 minutes", () => {
  const rows = findPromoterSalesmanOverlaps([
    event(),
    event({
      userId: "u2",
      role: "salesman",
      salesmanCode: "BELAL",
      salesmanName: "BELAL",
      createdAt: "2026-12-05T09:00:00.000Z",
    }),
  ]);
  assert.equal(rows.length, 0);
});

test("email defaults to Malik and Fazlur and lists overlap fields", () => {
  assert.deepEqual(promoterSalesmanOverlapEmailRecipients({}), [
    "malik@pinasz.com",
    "fazlur.rahiman@noorshukran.com",
  ]);
  assert.deepEqual(promoterSalesmanOverlapEmailRecipients({
    PROMOTER_SALESMAN_OVERLAP_EMAIL_TEST_TO: "checker@example.com",
  }), ["checker@example.com"]);

  const rows = findPromoterSalesmanOverlaps([
    event(),
    event({
      userId: "u2",
      role: "salesman",
      salesmanCode: "BELAL",
      salesmanName: "BELAL",
      createdAt: "2026-12-05T07:54:00.000Z",
    }),
  ]);
  const message = buildPromoterSalesmanOverlapEmail({ date: "2026-12-05", rows });
  assert.match(message.subject, /Promoter \+ salesman same-customer visits/);
  assert.match(message.html, /BELAL/);
  assert.match(message.html, /1546/);
  assert.match(message.html, /Gap \(min\)/);
  assert.match(message.text, /17/);
});

test("schedule skips Friday unless forced or dated", () => {
  const fridayMorning = new Date("2026-12-04T05:40:00.000Z");
  assert.equal(resolvePromoterSalesmanOverlapEmailSchedule(fridayMorning).skipped, true);
  assert.equal(resolvePromoterSalesmanOverlapEmailSchedule(fridayMorning, { force: true }).skipped, false);
  assert.equal(resolvePromoterSalesmanOverlapEmailSchedule(fridayMorning, { date: "2026-12-03" }).date, "2026-12-03");
});

test("email cycle skips send when no overlaps and finishes claim", async () => {
  const sent = [];
  const finished = [];
  const result = await runPromoterSalesmanOverlapEmailCycle({}, {
    date: "2026-12-05",
    force: false,
    env: {
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
      SMTP_FROM: "noreply@example.com",
    },
    send: async (message) => { sent.push(message); },
    loadReport: async () => ({ date: "2026-12-05", rows: [] }),
    claimSend: async () => ({ settingKey: "promoter_salesman_overlap_email:2026-12-05", claim: "{}" }),
    finishSend: async (_admin, claim, counts) => { finished.push({ claim, counts }); },
    releaseSend: async () => {},
  });

  assert.equal(result.skipped, true);
  assert.equal(result.reason, "no_overlaps");
  assert.equal(sent.length, 0);
  assert.equal(finished.length, 1);
  assert.equal(finished[0].counts.lineCount, 0);
});

test("email cycle sends when overlaps exist", async () => {
  const rows = findPromoterSalesmanOverlaps([
    event(),
    event({
      userId: "u2",
      role: "salesman",
      salesmanCode: "BELAL",
      salesmanName: "BELAL",
      createdAt: "2026-12-05T07:54:00.000Z",
    }),
  ]);
  const sent = [];
  const result = await runPromoterSalesmanOverlapEmailCycle({}, {
    date: "2026-12-05",
    force: true,
    env: {
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
      SMTP_FROM: "noreply@example.com",
    },
    send: async (message) => { sent.push(message); },
    loadReport: async () => ({ date: "2026-12-05", rows }),
    claimSend: async () => null,
    finishSend: async () => {},
    releaseSend: async () => {},
  });

  assert.equal(result.skipped, false);
  assert.equal(result.sentCount, 1);
  assert.equal(result.lineCount, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^\[TEST\]/);
  assert.deepEqual(sent[0].to, [
    "malik@pinasz.com",
    "fazlur.rahiman@noorshukran.com",
  ]);
});
