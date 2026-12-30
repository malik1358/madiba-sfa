import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildCustomerDocumentCompliance, relinkCustomerDocuments } from "../app/lib/customerDocumentParse.js";
import { shouldKeepRetryingQueueItem } from "../app/lib/offlineSyncQueue.js";
import {
  buildProspectDocumentRow,
  mergeProspectRows,
  normalizeProspectDocumentType,
  prospectDocumentSubmissionId,
  toClientProspectDocument,
} from "../app/lib/prospectDocuments.js";
import { authorizeAttachmentRead } from "../app/lib/storage/attachmentAccess.js";

const pending = (documentType, extra = {}) => ({
  id: 9,
  created_at: "2026-12-30T10:00:00Z",
  ...buildProspectDocumentRow({
    prospect: { id: 5, converted_customer_code: "1301" },
    documentType,
    filePath: "PROSPECT-5/x.jpg",
    fileName: "x.jpg",
    submissionId: "sub-1",
  }),
  ...extra,
});

test("a salesman photo never counts as an approved document", () => {
  const compliance = buildCustomerDocumentCompliance([
    pending("CR"),
    pending("VAT"),
    pending("CREDIT_APPLICATION", { issue_date: "2026-12-01", expiry_date: "2027-12-01" }),
  ], {}, "2026-12-30");
  assert.equal(compliance.creditApplication.present, false);
  assert.ok(compliance.missingCompulsory.includes("CR"));
  assert.ok(compliance.missingCompulsory.includes("VAT"));
});

test("a newer salesman photo does not hide the office's approved credit application", () => {
  const office = { id: 1, document_type: "CREDIT_APPLICATION", issue_date: "2026-06-01", expiry_date: "2027-06-01", created_at: "2026-06-01T10:00:00Z" };
  const compliance = buildCustomerDocumentCompliance([office, pending("CREDIT_APPLICATION")], {}, "2026-12-30");
  assert.equal(compliance.creditApplication.present, true);
  assert.equal(compliance.creditApplication.expired, false);
  assert.equal(relinkCustomerDocuments([pending("CR")], "7043111504")[0].link_status, "PENDING_REVIEW");
});

test("document rows keep the prospect, and storage paths stay on the server", () => {
  const row = pending("CR");
  assert.equal(row.prospect_id, 5);
  assert.equal(row.customer_code, "1301");
  assert.equal(prospectDocumentSubmissionId(row), "sub-1");
  assert.equal("file_path" in toClientProspectDocument(row), false);
  assert.equal(normalizeProspectDocumentType("vat"), "VAT");
  assert.equal(normalizeProspectDocumentType("script"), "");
});

test("document uploads stay on the phone until they are sent", () => {
  assert.equal(shouldKeepRetryingQueueItem({ url: "/api/prospect-documents" }), true);
  assert.equal(shouldKeepRetryingQueueItem({ url: "/api/prospects" }), false);
});

test("an unlinked document follows prospect access, a linked one follows the customer", async () => {
  const calls = [];
  const deps = {
    canSeeProspect: async (_admin, _userId, id) => { calls.push(`prospect:${id}`); return id === 5; },
    getSalesScope: async () => ({ hasAllAccess: false }),
    customerVisibleToSalesScope: async (_admin, _scope, code) => { calls.push(`customer:${code}`); return false; },
  };
  const read = (owner) => authorizeAttachmentRead({}, { user: { id: "u" }, token: "t", target: { category: "customer_document", owner }, deps });
  assert.equal((await read({ customer_code: null, prospect_id: 5 })).allowed, true);
  assert.equal((await read({ customer_code: null, prospect_id: 6 })).allowed, false);
  assert.equal((await read({ customer_code: "1301", prospect_id: 5 })).allowed, false);
  assert.deepEqual(calls, ["prospect:5", "prospect:6", "customer:1301"]);
});

test("New Customer sends the files and no longer writes file names into remarks", () => {
  const page = fs.readFileSync(new URL("../app/management/new-customer/page.js", import.meta.url), "utf8");
  assert.match(page, /\/api\/prospect-documents/);
  assert.doesNotMatch(page, /Documents: \$\{JSON/);
});

test("queue runs never overlap, and a waiting run is shared", async () => {
  const source = fs.readFileSync(new URL("../app/lib/offlineSyncQueue.js", import.meta.url), "utf8");
  const start = source.indexOf("let activeQueueRun");
  const wrapper = source.slice(start, source.indexOf("async function runOfflineQueue")).replace("export function", "function");
  let running = 0;
  let maxRunning = 0;
  let runs = 0;
  const runOfflineQueue = async () => {
    runs += 1;
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    if (runs === 1) throw new Error("first run failed");
    return { processed: runs };
  };
  const process = new Function("runOfflineQueue", `${wrapper}; return processOfflineQueue;`)(runOfflineQueue);
  const first = process(() => "t");
  const second = process(() => "t");
  const third = process(() => "t");
  assert.equal(second, third);
  await assert.rejects(first, /first run failed/);
  assert.deepEqual(await third, { processed: 2 });
  assert.equal(maxRunning, 1);
  assert.equal(runs, 2);
  assert.deepEqual(await process(() => "t"), { processed: 3 });
});

test("the prospect list shows the saved record and keeps a waiting follow-up", () => {
  const local = [
    { id: null, offline_id: "a1", company_name: "A", status: "FOLLOW_UP", follow_up_date: "2027-01-02" },
    { id: null, offline_id: "b2", company_name: "B", status: "NEW" },
  ];
  // Production keeps the offline id only in remarks.
  const rows = mergeProspectRows(local, [
    { id: 7, company_name: "A", status: "NEW", remarks: "OfflineId: a1" },
    { id: 8, company_name: "C", status: "NEW" },
  ]);
  assert.deepEqual(rows.map((row) => [row.id, row.company_name, row.status]), [
    [null, "B", "NEW"], [7, "A", "FOLLOW_UP"], [8, "C", "NEW"],
  ]);
  assert.equal(mergeProspectRows(local, [{ id: 7, status: "CONVERTED", remarks: "OfflineId: a1" }])[1].status, "CONVERTED");
});
