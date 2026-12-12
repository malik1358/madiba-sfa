import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_INVOICE_UPLOAD_TIMING_EMAIL_TO,
  buildInvoiceUploadTimingUserEmail,
  invoiceUploadTimingEmailClaimKey,
  invoiceUploadTimingEmailRecipients,
} from "../app/lib/invoiceUploadTimingEmail.js";
import {
  resolveInvoiceUploadTimingEmailRouteTrigger,
  resolveInvoiceUploadTimingEmailSchedule,
  runInvoiceUploadTimingEmailCycle,
} from "../app/lib/invoiceUploadTimingEmailServer.js";

test("default To is Malik only", () => {
  assert.equal(DEFAULT_INVOICE_UPLOAD_TIMING_EMAIL_TO, "malik@pinasz.com");
  assert.deepEqual(invoiceUploadTimingEmailRecipients({}), ["malik@pinasz.com"]);
  assert.deepEqual(
    invoiceUploadTimingEmailRecipients({ INVOICE_UPLOAD_TIMING_EMAIL_TO: "a@x.com,b@y.com" }),
    ["a@x.com", "b@y.com"],
  );
  assert.deepEqual(
    invoiceUploadTimingEmailRecipients({
      INVOICE_UPLOAD_TIMING_EMAIL_TEST_TO: "test@x.com",
      INVOICE_UPLOAD_TIMING_EMAIL_TO: "a@x.com",
    }),
    ["test@x.com"],
  );
});

test("claim key and schedule use previous working day", () => {
  assert.equal(invoiceUploadTimingEmailClaimKey("2026-12-11"), "invoice_upload_timing_email:2026-12-11");

  // Saturday morning → Thursday (previous day is Friday holiday).
  const saturday = new Date("2026-12-12T05:40:00.000Z");
  const satSchedule = resolveInvoiceUploadTimingEmailSchedule("", saturday);
  assert.equal(satSchedule.skipped, false);
  assert.equal(satSchedule.date, "2026-12-10");

  // Friday morning skipped.
  const friday = new Date("2026-12-11T05:40:00.000Z");
  const friSchedule = resolveInvoiceUploadTimingEmailSchedule("", friday);
  assert.equal(friSchedule.skipped, true);
  assert.equal(friSchedule.reason, "friday_holiday");

  // Explicit date always runs.
  assert.deepEqual(resolveInvoiceUploadTimingEmailSchedule("2026-12-10", friday), {
    date: "2026-12-10",
    skipped: false,
    reason: "",
  });
});

test("route trigger prefers manual for force/to/date", () => {
  assert.equal(resolveInvoiceUploadTimingEmailRouteTrigger({ trigger: "cron" }), "cron");
  assert.equal(resolveInvoiceUploadTimingEmailRouteTrigger({ force: true }), "manual");
  assert.equal(resolveInvoiceUploadTimingEmailRouteTrigger({ to: "x@y.com" }), "manual");
  assert.equal(resolveInvoiceUploadTimingEmailRouteTrigger({ date: "2026-12-11" }), "manual");
  assert.equal(resolveInvoiceUploadTimingEmailRouteTrigger({}), "cron");
});

test("buildInvoiceUploadTimingUserEmail includes gaps and summary", () => {
  const mail = buildInvoiceUploadTimingUserEmail({
    date: "2026-12-11",
    person: {
      userId: "u1",
      uploaderName: "Jenil",
      uploaderCode: "IV001",
      uploadCount: 2,
      firstUploadAtIso: "2026-12-11T06:00:00.000Z",
      lastUploadAtIso: "2026-12-11T06:05:00.000Z",
      span: "5m 0s",
      avgGap: "5m 0s",
      medianGap: "5m 0s",
      minGap: "5m 0s",
      maxGap: "5m 0s",
      avgTimeToMake: "30m 0s",
    },
    rows: [
      {
        sequence: 1,
        uploadedAtIso: "2026-12-11T06:00:00.000Z",
        gapFromPrevious: "-",
        timeToMake: "1h 0m 0s",
        orderNumber: "MOI01",
        invoiceFileNumber: "DC-0001",
        customerCode: "1001",
        customerName: "Alpha",
        salesmanName: "Ali",
        amountExclVat: 120.5,
      },
      {
        sequence: 2,
        uploadedAtIso: "2026-12-11T06:05:00.000Z",
        gapFromPrevious: "5m 0s",
        timeToMake: "15m 0s",
        orderNumber: "MOI02",
        invoiceFileNumber: "DC-0002",
        customerCode: "1002",
        customerName: "Beta",
        salesmanName: "Sara",
        amountExclVat: 50,
      },
    ],
    env: { APP_ORIGIN: "https://madiba-sfa.vercel.app" },
  });

  assert.match(mail.subject, /Jenil/);
  assert.match(mail.subject, /2 uploads/);
  assert.match(mail.subject, /avg gap 5m 0s/);
  assert.match(mail.html, /Gap from previous/);
  assert.match(mail.html, /DC-0001/);
  assert.match(mail.html, /5m 0s/);
  assert.match(mail.text, /MOI02/);
  assert.equal(mail.uploadCount, 2);
});

test("runInvoiceUploadTimingEmailCycle sends one email per uploader to Malik only", async () => {
  const sent = [];
  const result = await runInvoiceUploadTimingEmailCycle({}, {
    date: "2026-12-11",
    force: true,
    trigger: "manual",
    env: {
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
      SMTP_FROM: "noreply@example.com",
      APP_ORIGIN: "https://madiba-sfa.vercel.app",
    },
    send: async (message) => {
      sent.push(message);
      return { ok: true };
    },
    loadReport: async () => ({
      people: [
        {
          userId: "u-jenil",
          uploaderName: "Jenil",
          uploaderCode: "IV001",
          uploadCount: 1,
          firstUploadAtIso: "2026-12-11T06:00:00.000Z",
          lastUploadAtIso: "2026-12-11T06:00:00.000Z",
          span: "-",
          avgGap: "-",
          medianGap: "-",
          minGap: "-",
          maxGap: "-",
          avgTimeToMake: "10m 0s",
        },
        {
          userId: "u-shreyans",
          uploaderName: "Shreyans",
          uploaderCode: "IV002",
          uploadCount: 1,
          firstUploadAtIso: "2026-12-11T07:00:00.000Z",
          lastUploadAtIso: "2026-12-11T07:00:00.000Z",
          span: "-",
          avgGap: "-",
          medianGap: "-",
          minGap: "-",
          maxGap: "-",
          avgTimeToMake: "5m 0s",
        },
      ],
      rows: [
        {
          uploadedBy: "u-jenil",
          sequence: 1,
          uploadedAtIso: "2026-12-11T06:00:00.000Z",
          gapFromPrevious: "-",
          timeToMake: "10m 0s",
          orderNumber: "A1",
          invoiceFileNumber: "DC-1",
          customerCode: "1",
          customerName: "A",
          salesmanName: "S",
          amountExclVat: 1,
        },
        {
          uploadedBy: "u-shreyans",
          sequence: 1,
          uploadedAtIso: "2026-12-11T07:00:00.000Z",
          gapFromPrevious: "-",
          timeToMake: "5m 0s",
          orderNumber: "B1",
          invoiceFileNumber: "DC-2",
          customerCode: "2",
          customerName: "B",
          salesmanName: "T",
          amountExclVat: 2,
        },
      ],
    }),
  });

  assert.equal(result.skipped, false);
  assert.equal(result.sentCount, 2);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].to, ["malik@pinasz.com"]);
  assert.deepEqual(sent[1].to, ["malik@pinasz.com"]);
  assert.match(sent[0].subject, /Jenil/);
  assert.match(sent[1].subject, /Shreyans/);
  assert.equal(sent[0].to.includes("jenil"), false);
});

test("runInvoiceUploadTimingEmailCycle skips when no uploads", async () => {
  const result = await runInvoiceUploadTimingEmailCycle({}, {
    date: "2026-12-11",
    force: true,
    env: {
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
      SMTP_FROM: "noreply@example.com",
    },
    send: async () => {
      throw new Error("should not send");
    },
    loadReport: async () => ({ people: [], rows: [] }),
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "no_uploads");
  assert.equal(result.sentCount, 0);
});
