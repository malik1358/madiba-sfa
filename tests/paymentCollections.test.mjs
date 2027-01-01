import test from "node:test";
import assert from "node:assert/strict";

import {
  buildAdvanceCollectionQueueRecord,
  buildCollectionInvoicesFromMachineOpen,
  buildCollectionPriority,
  buildCollectionQueues,
  buildExposureScore,
  buildExposureScoreFromInvoices,
  buildMachineOpenCollectionSourceRecord,
  collectionAgingWeight,
  collectionRowMatchesCustomerQuery,
  customerMatchesCollectionScope,
  canViewerSeeScheduledRevisit,
  canViewerSeeCollectorScheduledRevisit,
  redactCollectionVisitScheduleForViewer,
  filterCollectionQueueInvoices,
  findLegalTransferCustomerCode,
  findAllLegalTransferCustomerCodes,
  findLegalTransferForCustomer,
  formatLatestCollectionVisitRemark,
  getCollectionSalesmanLabel,
  buildCollectionSalesmanOptions,
  hasCollectionVisit,
  injectAdvanceCustomerIntoQueues,
  sumCollectionReceivedInLastDays,
  addCalendarDays,
  applyFundsReceivedDefaults,
  assertCollectionVisitRemark,
  collectionVisitRequiresRemark,
  collectionVisitShowsFollowUp,
  defaultCollectionAmountReceived,
  defaultCollectionNextVisitDate,
  hasCollectionVisitRemark,
  resolveCollectionVisitCopyFiles,
  COLLECTION_VISIT_RECEIPT_REQUIRED_ERROR,
  COLLECTION_VISIT_REMARK_REQUIRED_ERROR,
  invoiceHasCashRef,
  isCashOnlyQueueCustomer,
  isCashQueueCustomer,
  isExcludedCollectionQueueSalesman,
  isScheduledRevisitQueueCustomer,
  scheduledRevisitDate,
  normalizeWhatsappNumber,
  resolveQueueReceivableAmount,
  sortCashQueueCustomers,
} from "../app/lib/paymentCollections.js";
import { buildSalesmanScopeMatchers, salesmanValueMatchesScope } from "../app/lib/mutualSalesmanGroups.js";
import { hydrateOutstandingInvoices, parseOutstandingRows } from "../app/lib/outstanding.js";

test("invoiceHasCashRef matches C in Ref. No. only", () => {
  assert.equal(invoiceHasCashRef({ ref_no: "RC/056" }), true);
  assert.equal(invoiceHasCashRef({ ref_no: "DC/008" }), true);
  assert.equal(invoiceHasCashRef({ ref_no: "CNFD/001" }), true);
  assert.equal(invoiceHasCashRef({ ref_no: "CREDIT-123" }), true);
  assert.equal(invoiceHasCashRef({ ref_no: "INV-9283" }), false);
  assert.equal(invoiceHasCashRef({ ref_no: "SI/12345" }), false);
  assert.equal(invoiceHasCashRef({ ref_no: "1098", customer_code: "1119C" }), false);
  assert.equal(invoiceHasCashRef({ ref_no: "1098", reference: "RC/001" }), false);
});

test("buildCollectionQueues includes 1468 underscore party overdue invoice from pending bills", () => {
  const invoices = hydrateOutstandingInvoices(parseOutstandingRows([
    ["Date", "Ref. No.", "Party's Name", "Sales Person", "Pending", "Due", "Overdue", "Invoice Days", "Salesman"],
    ["13-Jun-26", "NFD/986", "1468_Bahr Al-Takhfid Trading Company", "", 19315, "13-Jul-26", 51, 81, "Ahmed Nabil"],
  ], 0));

  const queues = buildCollectionQueues([{
    customer_code: "1468",
    customer_name: "Bahr Al-Takhfid Trading Company",
    invoices,
    latest_collection: null,
    legal_transfer: null,
  }], "2026-09-02T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1468");
  assert.equal(queues.dueCustomers[0].total_due_amount, 19315);
});

test("Total Receivable Amount includes not-yet-due invoices on a due customer (1081C)", () => {
  const queues = buildCollectionQueues([{
    customer_code: "1081C",
    customer_name: "AWRAQ AL MADINAH STATIONERY",
    invoices: [
      { ref_no: "NFD/100", pending_amount: 3012.69, due_date: "2026-12-01", salesman: "Ahmed Nabil" },
      { ref_no: "NFD/101", pending_amount: 1808.49, due_date: "2026-12-20", salesman: "Ahmed Nabil" },
    ],
    latest_collection: null,
    legal_transfer: null,
  }], "2026-12-07T10:00:00Z");

  const row = queues.dueCustomers[0];
  assert.equal(row.total_due_amount, 3012.69);
  assert.equal(Math.round(row.total_receivable_amount * 100) / 100, 4821.18);
  assert.equal(Math.round(resolveQueueReceivableAmount(row) * 100) / 100, 4821.18);
});

test("resolveQueueReceivableAmount falls back for rows cached before total_receivable_amount", () => {
  assert.equal(resolveQueueReceivableAmount({
    total_due_amount: 3012.69,
    invoices: [{ pending_amount: 3000 }, { pending_amount: 1800 }, { pending_amount: -50 }],
  }), 4800);
  assert.equal(resolveQueueReceivableAmount({ total_due_amount: 50 }), 50);
  assert.equal(resolveQueueReceivableAmount({ queue_kind: "not_due", total_due_amount: 9, total_not_due_amount: 70 }), 70);
});

test("buildCollectionQueues includes 1235 Rokn Al-Muhareb overdue invoices", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1235",
      customer_name: "1235 Rokn Al-Muhareb Trading Company",
      invoices: [
        {
          ref_no: "RNFD/024",
          pending_amount: 2531,
          due_date: "2026-07-20",
          overdue_days: 37,
          invoice_day: 67,
          salesman: "Ahmed Nabil",
        },
        {
          ref_no: "RNFD/105",
          pending_amount: 1542,
          due_date: "2026-08-12",
          overdue_days: 14,
          invoice_day: 44,
          salesman: "ABDALLA ANTHANATH",
        },
      ],
      latest_collection: null,
      legal_transfer: null,
    },
  ], "2026-08-27T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1235");
  assert.equal(queues.dueCustomers[0].total_due_amount, 4073);
  assert.equal(queues.dueCustomers[0].due_invoice_count, 2);
});

test("buildCollectionQueues does not treat customer code ending in C as cash without C in ref_no", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1119C",
      customer_name: "Fahd Ali Sulaiman Al Subaie Trading Est",
      invoices: [{ pending_amount: 25000, due_date: "2026-08-10", overdue_days: 12, ref_no: "SI/4501" }],
      latest_collection: null,
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].outstanding_cash, 0);
  assert.equal(isCashQueueCustomer(queues.dueCustomers[0], "2026-08-22"), false);
});

test("buildCollectionQueues keeps 1119C high-exposure credit customer in due queue", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1119C",
      customer_name: "Fahd Ali Sulaiman Al Subaie Trading Est",
      invoices: [{ pending_amount: 2805538, due_date: "2026-06-01", overdue_days: 82, invoice_day: 112, ref_no: "SI/9901" }],
      latest_collection: null,
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1119C");
  assert.ok(queues.dueCustomers[0].exposure_score > 1_000_000);
  assert.equal(isCashQueueCustomer(queues.dueCustomers[0], "2026-08-22"), false);
});

test("hydrated aggregate-only outstanding rows place 1119C in due queue", () => {
  const invoices = hydrateOutstandingInvoices({
    invoices: [],
    rows: [{
      customer_code: "1119C  Fahd Ali Sulaiman Al Subaie Trading Est",
      customer_name: "1119C  Fahd Ali Sulaiman Al Subaie Trading Est",
      buckets: { ">120": 2805538 },
      total_outstanding: 2805538,
    }],
  });

  const queues = buildCollectionQueues([{
    customer_code: "1119C",
    customer_name: "Fahd Ali Sulaiman Al Subaie Trading Est",
    invoices,
    latest_collection: null,
    legal_transfer: null,
  }], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1119C");
});

test("buildCollectionQueues keeps scheduled revisit credit customers in due queue data", () => {
  const today = "2026-08-22T10:00:00Z";
  const queues = buildCollectionQueues([
    {
      customer_code: "1119C",
      customer_name: "Fahd Ali Sulaiman Al Subaie Trading Est",
      invoices: [{ pending_amount: 2805538, due_date: "2026-06-01", overdue_days: 82, ref_no: "SI/9901" }],
      latest_collection: {
        saved_at: "2026-08-20T10:00:00Z",
        payment_status: "PARTIAL",
        next_visit_at: "2026-08-25",
      },
      legal_transfer: null,
    },
  ], today);

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(isScheduledRevisitQueueCustomer(queues.dueCustomers[0], today), true);
  assert.equal(isCashQueueCustomer(queues.dueCustomers[0], today), false);
});

test("buildCollectionQueues keeps 1119C with future due date in not-yet-due queue", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1119C",
      customer_name: "Fahd Ali Sulaiman Al Subaie Trading Est",
      invoices: [{ pending_amount: 2805538, due_date: "2026-09-01", overdue_days: 0, ref_no: "SI/9901" }],
      latest_collection: null,
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 0);
  assert.equal(queues.notDueCustomers.length, 1);
  assert.equal(queues.notDueCustomers[0].total_not_due_amount, 2805538);
});

test("collectionAgingWeight steps up after 60, 90, and 120 invoice days", () => {
  assert.equal(collectionAgingWeight(60), 1);
  assert.equal(collectionAgingWeight(61), 2);
  assert.equal(collectionAgingWeight(90), 2);
  assert.equal(collectionAgingWeight(91), 2.5);
  assert.equal(collectionAgingWeight(120), 2.5);
  assert.equal(collectionAgingWeight(121), 3);
});

test("buildExposureScoreFromInvoices sums amount x invoice days with aging weights", () => {
  const exposure = buildExposureScoreFromInvoices([
    { pending_amount: 4132.68, invoice_day: 59, overdue_days: 29 },
    { pending_amount: 3185.5, invoice_day: 105, overdue_days: 75 },
    { pending_amount: 3811.45, invoice_day: 123, overdue_days: 93 },
  ], "2026-08-22T00:00:00Z");

  assert.equal(
    exposure,
    (4132.68 * 59 * 1) + (3185.5 * 105 * 2.5) + (3811.45 * 123 * 3),
  );
  assert.notEqual(exposure, (4132.68 * 59) + (3185.5 * 105) + (3811.45 * 123));
  assert.notEqual(exposure, (4132.68 * 29) + (3185.5 * 75) + (3811.45 * 93));
  assert.notEqual(exposure, buildExposureScore(11129.63, 123));
});

test("buildExposureScoreFromInvoices ignores overdue days when invoice days are missing", () => {
  assert.equal(buildExposureScoreFromInvoices([
    { pending_amount: 1000, overdue_days: 40, due_date: "2026-07-13" },
  ], "2026-08-22T00:00:00Z"), 0);

  assert.equal(buildExposureScoreFromInvoices([
    { pending_amount: 1000, invoice_date: "2026-07-23", overdue_days: 40 },
  ], "2026-08-22T00:00:00Z"), 30000);
});

test("buildExposureScore multiplies amount by invoice days for single-invoice shorthand", () => {
  assert.equal(buildExposureScore(13566.32, 225), 13566.32 * 225);
  assert.equal(buildExposureScore(5311, 271), 5311 * 271);
  assert.ok(buildExposureScore(13566.32, 225) > buildExposureScore(5311, 271));
});

test("normalizeWhatsappNumber converts local KSA mobile to country format", () => {
  assert.equal(normalizeWhatsappNumber("0551234567"), "966551234567");
  assert.equal(normalizeWhatsappNumber("966551234567"), "966551234567");
});

test("buildCollectionPriority favors recent due accounts over stale non-payment", () => {
  const high = buildCollectionPriority({ max_overdue_days: 2, total_due_amount: 4000, due_invoice_count: 1, latest_collection: { payment_status: "PROMISED" }, today: "2026-08-14" });
  const low = buildCollectionPriority({ max_overdue_days: 90, total_due_amount: 40000, due_invoice_count: 6, latest_collection: { payment_status: "NOT_PAID" }, today: "2026-08-14" });

  assert.equal(high.label, "Medium");
  assert.equal(low.label, "High");
  assert.ok(low.score > high.score);
});

test("findLegalTransferForCustomer matches numeric suffix variants", () => {
  const transfers = [{
    customer_code: "1468C",
    is_transferred: true,
    transferred_at: "2026-08-14T08:00:00Z",
    note: "Legal",
  }];

  assert.equal(findLegalTransferCustomerCode(transfers, "1468"), "1468C");
  assert.equal(findLegalTransferCustomerCode(transfers, "1468C"), "1468C");
  assert.equal(findLegalTransferForCustomer(transfers, "1468")?.note, "Legal");
  assert.equal(findLegalTransferCustomerCode(transfers, "1173C"), "");
});

test("findLegalTransferForCustomer ignores inactive transfer rows", () => {
  const transfers = [{
    customer_code: "1468C",
    is_transferred: false,
    note: "Cleared",
  }];

  assert.equal(findLegalTransferCustomerCode(transfers, "1468C"), "");
  assert.equal(findLegalTransferForCustomer(transfers, "1468C"), null);
});

test("findAllLegalTransferCustomerCodes returns every matching account variant", () => {
  const transfers = [
    { customer_code: "1468", is_transferred: true },
    { customer_code: "1468C", is_transferred: false },
    { customer_code: "1173C", is_transferred: true },
  ];

  assert.deepEqual(findAllLegalTransferCustomerCodes(transfers, "1468").sort(), ["1468", "1468C"]);
  assert.deepEqual(findAllLegalTransferCustomerCodes(transfers, "1173"), ["1173C"]);
  assert.deepEqual(findAllLegalTransferCustomerCodes(transfers, "9999"), []);
});

test("buildCollectionQueues lists only past-due customers and routes legal ones separately", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "C1",
      customer_name: "Due Customer",
      invoices: [{ pending_amount: 200, due_date: "2026-08-10", overdue_days: 4 }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "C2",
      customer_name: "Future Due",
      invoices: [{ pending_amount: 200, due_date: "2026-08-20", overdue_days: 0 }],
      latest_collection: null,
      legal_transfer: null,
    },
    {
      customer_code: "C3",
      customer_name: "Legal Customer",
      invoices: [{ pending_amount: 200, due_date: "2026-08-01", overdue_days: 13 }],
      latest_collection: null,
      legal_transfer: { is_transferred: true, transferred_at: "2026-08-14T08:00:00Z" },
    },
  ], "2026-08-14T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["C1"]);
  assert.deepEqual(queues.notDueCustomers.map((row) => row.customer_code), ["C2"]);
  assert.deepEqual(queues.legalCustomers.map((row) => row.customer_code), ["C3"]);
});

test("buildCollectionQueues places not-yet-due customers in notDueCustomers queue", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1538",
      customer_name: "Eastern Fallcon Llc",
      outstanding_0_30: 1000,
      outstanding_30_60: 0,
      outstanding_61_90: 0,
      outstanding_91_120: 0,
      outstanding_above_120: 0,
      invoices: [{ pending_amount: 1000, due_date: "2026-08-20", overdue_days: 0, ref_no: "INV-9283" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-14T10:00:00Z");

  assert.deepEqual(queues.dueCustomers, []);
  assert.equal(queues.notDueCustomers.length, 1);
  assert.equal(queues.notDueCustomers[0].customer_code, "1538");
  assert.equal(queues.notDueCustomers[0].total_not_due_amount, 1000);
  assert.equal(queues.notDueCustomers[0].invoices.length, 1);
});

test("Machine Open receivables enter the due queue when Tally OS omitted the customer", () => {
  const invoices = buildCollectionInvoicesFromMachineOpen([
    {
      voucher_number: "DNFD/120",
      invoice_date: "2026-10-05",
      remaining: 5697.75,
      open_days: 33,
      status: "Open",
    },
  ], {
    customerCode: "1640",
    customerName: "Al-Munazah Al-Jamil Trading Company",
    salesmanName: "Moinudin Khaja",
  });

  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].ref_no, "DNFD/120");
  assert.equal(invoices[0].pending_amount, 5697.75);
  assert.equal(invoices[0].open_source, "machine_open");

  const source = buildMachineOpenCollectionSourceRecord({
    customer: {
      customer_code: "1640",
      customer_name: "Al-Munazah Al-Jamil Trading Company",
      current_salesman_code: "MOINUDIN KHAJA",
    },
    salesmanName: "Moinudin Khaja",
    salesmanCode: "MOINUDIN KHAJA",
    invoices,
  });
  assert.equal(source.is_machine_open_entry, true);
  assert.equal(source.is_advance_entry, false);

  const queues = buildCollectionQueues([source], "2026-11-07T10:00:00Z");
  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1640");
  assert.equal(queues.dueCustomers[0].is_machine_open_entry, true);
  assert.equal(queues.notDueCustomers.length, 0);

  const merged = injectAdvanceCustomerIntoQueues({
    dueCustomers: [],
    notDueCustomers: [],
    legalCustomers: [],
  }, queues.dueCustomers[0]);
  assert.equal(merged.dueCustomers[0].customer_code, "1640");
});

test("buildCollectionQueues ranks exposure before cash bucket tie-breaker", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "NONCASH",
      customer_name: "Non Cash Customer",
      outstanding_cash: 0,
      invoices: [{ pending_amount: 800, due_date: "2026-08-10", overdue_days: 4, invoice_day: 4, ref_no: "INV-100" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "CASH",
      customer_name: "Cash Customer",
      outstanding_cash: 500,
      invoices: [{ pending_amount: 500, due_date: "2026-08-12", overdue_days: 2, invoice_day: 2, ref_no: "DC/008" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-14T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["NONCASH", "CASH"]);
});

test("buildCollectionQueues treats cash ref invoices as immediately due even with zero overdue days", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1011C",
      customer_name: "Cash Customer",
      invoices: [{ pending_amount: 13185, due_date: "2026-08-24", overdue_days: 0, ref_no: "RC/056" }],
      latest_collection: null,
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.notDueCustomers.length, 0);
  assert.equal(queues.dueCustomers[0].outstanding_cash, 13185);
});

test("buildCollectionQueues ranks cash by exposure when cash exposure is higher", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "NONCASH",
      customer_name: "Non Cash Customer",
      outstanding_cash: 0,
      invoices: [{ pending_amount: 500, due_date: "2026-08-10", overdue_days: 2, invoice_day: 2, ref_no: "INV-100" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "CASH",
      customer_name: "Cash Customer",
      outstanding_cash: 5000,
      invoices: [{ pending_amount: 5000, due_date: "2026-08-12", overdue_days: 20, invoice_day: 20, ref_no: "RC/001" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-14T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["CASH", "NONCASH"]);
});

test("buildCollectionQueues ranks 1115C above 1416 when exposure is higher", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1416",
      customer_name: "Zuhour Al Madina Trading Company",
      invoices: [{ pending_amount: 6375, overdue_days: 12, invoice_day: 12, ref_no: "SI/1416" }],
      latest_collection: {
        payment_status: "NOT_PAID",
        saved_at: "2026-08-20T10:00:00Z",
        next_visit_at: "2026-08-15",
      },
      legal_transfer: null,
    },
    {
      customer_code: "1115C",
      customer_name: "Ealam Almanzil Trading Establishment",
      invoices: [
        { pending_amount: 5416.5, overdue_days: 45, invoice_day: 45, ref_no: "SI/2001" },
        { pending_amount: 5580, overdue_days: 154, invoice_day: 154, ref_no: "SI/2002" },
      ],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.ok(queues.dueCustomers[0].exposure_score > queues.dueCustomers[1].exposure_score);
  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["1115C", "1416"]);
});

test("buildCollectionQueues keeps unscheduled customers ahead of a future scheduled revisit", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "CASHNOW",
      customer_name: "Cash Now",
      invoices: [{ pending_amount: 5000, due_date: "2026-08-24", overdue_days: 0, ref_no: "RC/001" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "SCHEDULED",
      customer_name: "Scheduled Revisit",
      invoices: [{ pending_amount: 300, due_date: "2026-08-01", overdue_days: 17, ref_no: "INV-200" }],
      latest_collection: { payment_status: "PROMISED", next_visit_at: "2026-08-25" },
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["CASHNOW", "SCHEDULED"]);
});

test("buildCollectionQueues ranks higher exposure (amount x invoice days) first", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1164C",
      customer_name: "Khaled Waleed",
      outstanding_cash: 0,
      invoices: [{ pending_amount: 5311, due_date: "2025-12-25", overdue_days: 241, invoice_day: 241 }],
      latest_collection: { payment_status: "NOT_PAID", saved_at: "2026-08-20T10:00:00Z" },
      legal_transfer: null,
    },
    {
      customer_code: "1209C",
      customer_name: "NOON SAVING",
      outstanding_cash: 0,
      invoices: [{ pending_amount: 13566.32, due_date: "2026-02-08", overdue_days: 195, invoice_day: 195 }],
      latest_collection: { payment_status: "NOT_PAID", saved_at: "2026-08-20T10:00:00Z" },
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["1209C", "1164C"]);
});

test("buildCollectionQueues ranks by invoice days even when overdue days would reverse the order", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "OVERDUE",
      customer_name: "High overdue short invoice age",
      invoices: [{ pending_amount: 10000, overdue_days: 80, invoice_day: 90, due_date: "2026-06-03" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "INVOICE",
      customer_name: "Low overdue long invoice age",
      invoices: [{ pending_amount: 10000, overdue_days: 5, invoice_day: 200, due_date: "2026-08-17" }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.equal(queues.dueCustomers[0].exposure_score, 10000 * 200 * 3);
  assert.equal(queues.dueCustomers[1].exposure_score, 10000 * 90 * 2);
  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["INVOICE", "OVERDUE"]);
});

test("buildCollectionQueues ranks older medium balances above large fresh balances", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "FRESH",
      customer_name: "Large recent balance",
      invoices: [{ pending_amount: 50000, invoice_day: 40, overdue_days: 10 }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "AGED",
      customer_name: "Older medium balance",
      invoices: [{ pending_amount: 8000, invoice_day: 121, overdue_days: 91 }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
  ], "2026-08-29T10:00:00Z");

  assert.ok(8000 * 121 * 3 > 50000 * 40);
  assert.ok(8000 * 121 < 50000 * 40);
  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["AGED", "FRESH"]);
});

test("buildCollectionQueues ranks 1162C above 1042 when invoice-level exposure is higher", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1042",
      customer_name: "Al-Khamsa Al-Mumayaza Trading Company",
      invoices: [
        { pending_amount: 4132.68, overdue_days: 29, invoice_day: 29 },
        { pending_amount: 3185.5, overdue_days: 75, invoice_day: 75 },
        { pending_amount: 3811.45, overdue_days: 93, invoice_day: 93 },
      ],
      latest_collection: { payment_status: "NOT_PAID", saved_at: "2026-08-20T10:00:00Z" },
      legal_transfer: null,
    },
    {
      customer_code: "1162C",
      customer_name: "Kanooz Al-Rayan Trading Establishment",
      invoices: [
        { pending_amount: 3134.74, overdue_days: 160, invoice_day: 160 },
        { pending_amount: 3134.74, overdue_days: 112, invoice_day: 112 },
      ],
      latest_collection: { payment_status: "NOT_PAID", saved_at: "2026-08-20T10:00:00Z" },
      legal_transfer: null,
    },
  ], "2026-08-22T10:00:00Z");

  assert.ok(queues.dueCustomers[0].exposure_score > queues.dueCustomers[1].exposure_score);
  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["1162C", "1042"]);
});

test("buildCollectionQueues puts never-visited customers ahead of future schedules, then sorts those by date", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "LATE",
      customer_name: "No Schedule",
      invoices: [{ pending_amount: 900, due_date: "2026-08-01", overdue_days: 17, invoice_day: 17 }],
      latest_collection: { payment_status: "NOT_PAID" },
      legal_transfer: null,
    },
    {
      customer_code: "SOON",
      customer_name: "Future Revisit",
      invoices: [{ pending_amount: 500, due_date: "2026-08-01", overdue_days: 17, invoice_day: 17 }],
      latest_collection: { payment_status: "PROMISED", next_visit_at: "2026-08-25" },
      legal_transfer: null,
    },
    {
      customer_code: "NEXT",
      customer_name: "Earlier Future Revisit",
      invoices: [{ pending_amount: 300, due_date: "2026-08-05", overdue_days: 13, invoice_day: 13 }],
      latest_collection: { payment_status: "PROMISED", next_visit_at: "2026-08-20" },
      legal_transfer: null,
    },
  ], "2026-08-18T10:00:00Z");

  assert.deepEqual(
    queues.dueCustomers.map((row) => row.customer_code),
    ["LATE", "NEXT", "SOON"],
  );
});

test("buildCollectionQueues keeps today's schedule with unscheduled work and parks later dates at the bottom", () => {
  const today = "2026-08-31T10:00:00Z";
  const queues = buildCollectionQueues([
    {
      customer_code: "FUTURE_HIGH",
      customer_name: "Huge but later",
      invoices: [{ pending_amount: 80000, due_date: "2026-03-01", overdue_days: 180, invoice_day: 180 }],
      latest_collection: {
        payment_status: "PROMISED",
        saved_at: "2026-08-20T10:00:00Z",
        next_visit_at: "2026-09-10",
      },
      legal_transfer: null,
    },
    {
      customer_code: "NEVER",
      customer_name: "Never visited",
      invoices: [{ pending_amount: 4000, due_date: "2026-08-01", overdue_days: 30, invoice_day: 30 }],
      latest_collection: null,
      legal_transfer: null,
    },
    {
      customer_code: "TODAY",
      customer_name: "Scheduled today",
      invoices: [{ pending_amount: 2000, due_date: "2026-07-15", overdue_days: 47, invoice_day: 47 }],
      latest_collection: {
        payment_status: "PROMISED",
        saved_at: "2026-08-28T10:00:00Z",
        next_visit_at: "2026-08-31",
      },
      legal_transfer: null,
    },
    {
      customer_code: "FUTURE_SOON",
      customer_name: "Scheduled next week",
      invoices: [{ pending_amount: 60000, due_date: "2026-04-01", overdue_days: 150, invoice_day: 150 }],
      latest_collection: {
        payment_status: "PROMISED",
        saved_at: "2026-08-21T10:00:00Z",
        next_visit_at: "2026-09-03",
      },
      legal_transfer: null,
    },
  ], today);

  assert.deepEqual(
    queues.dueCustomers.map((row) => row.customer_code),
    ["NEVER", "TODAY", "FUTURE_SOON", "FUTURE_HIGH"],
  );
});

test("buildCollectionQueues prioritizes higher exposure over visit status", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "UNVISITED_LOW",
      customer_name: "Unvisited Customer",
      outstanding_cash: 0,
      invoices: [{ pending_amount: 300, due_date: "2026-08-05", overdue_days: 13, invoice_day: 13 }],
      latest_collection: null,
      legal_transfer: null,
    },
    {
      customer_code: "1423",
      customer_name: "Al-Haram Plaza Company Limited",
      outstanding_cash: 0,
      invoices: [
        { pending_amount: 45581.07, overdue_days: 91, invoice_day: 91 },
        { pending_amount: 1695.5, overdue_days: 120, invoice_day: 120 },
      ],
      latest_collection: {
        payment_status: "NOT_PAID",
        visit_outcome: "COME_LATER",
        saved_at: "2026-08-18T10:00:00Z",
      },
      legal_transfer: null,
    },
  ], "2026-08-19T10:00:00Z");

  assert.equal(hasCollectionVisit(queues.dueCustomers[0]), true);
  assert.equal(hasCollectionVisit(queues.dueCustomers[1]), false);
  assert.deepEqual(
    queues.dueCustomers.map((row) => row.customer_code),
    ["1423", "UNVISITED_LOW"],
  );
});

test("isCashQueueCustomer separates cash due customers from the normal due queue", () => {
  const today = "2026-08-22";
  const cashDue = {
    customer_code: "1011C",
    invoices: [{ pending_amount: 5000, ref_no: "RC/001" }],
    latest_collection: null,
  };
  const scheduledCash = {
    customer_code: "1011C",
    invoices: [{ pending_amount: 5000, ref_no: "RC/001" }],
    latest_collection: {
      payment_status: "PROMISED",
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: "2026-08-25",
    },
  };
  const creditOnly = {
    customer_code: "1416",
    invoices: [{ pending_amount: 6375, ref_no: "SI/1416" }],
    latest_collection: null,
  };

  assert.equal(isCashQueueCustomer(cashDue, today), true);
  assert.equal(isCashQueueCustomer(scheduledCash, today), false);
  assert.equal(isCashQueueCustomer(creditOnly, today), false);
});

test("isCashOnlyQueueCustomer keeps mixed cash and overdue credit customers in both queues", () => {
  const today = "2026-08-22";
  const mixed = {
    customer_code: "1041",
    customer_name: "AL KHAMIS ARABIYA TRADING Co.",
    outstanding_cash: 4186,
    invoices: [
      { pending_amount: 4186, ref_no: "RC/058", due_date: "2026-09-05", overdue_days: 0 },
      { pending_amount: 2347, ref_no: "NFD/593", due_date: "2026-05-30", overdue_days: 82 },
      { pending_amount: 653, ref_no: "NFD/800", due_date: "2026-06-16", overdue_days: 65 },
    ],
    latest_collection: null,
  };
  const cashOnly = {
    customer_code: "1011C",
    invoices: [{ pending_amount: 5000, ref_no: "RC/001", due_date: "2026-08-24", overdue_days: 0 }],
    latest_collection: null,
  };

  assert.equal(isCashQueueCustomer(mixed, today), true);
  assert.equal(isCashOnlyQueueCustomer(mixed, today), false);
  assert.equal(isCashOnlyQueueCustomer(cashOnly, today), true);
});

test("sortCashQueueCustomers ranks higher cash due amount first", () => {
  const sorted = sortCashQueueCustomers([
    { customer_code: "LOW", outstanding_cash: 500, exposure_score: 1000 },
    { customer_code: "HIGH", outstanding_cash: 5000, exposure_score: 100 },
  ]);

  assert.deepEqual(sorted.map((row) => row.customer_code), ["HIGH", "LOW"]);
});

test("scheduledRevisitDate drops an old slot after a later collection visit", () => {
  assert.equal(scheduledRevisitDate({
    latest_collection: {
      saved_at: "2026-09-05T08:00:00Z",
      next_visit_at: "2026-08-25",
    },
  }), "");
  assert.equal(isScheduledRevisitQueueCustomer({
    latest_collection: {
      payment_status: "ASKED_COME_LATER",
      saved_at: "2026-09-05T08:00:00Z",
      next_visit_at: "2026-08-25",
    },
  }, "2026-09-10"), false);
  assert.equal(scheduledRevisitDate({
    latest_collection: {
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: "2026-08-25",
    },
  }), "2026-08-25");
});

test("isScheduledRevisitQueueCustomer includes overdue revisit dates not yet visited", () => {
  const today = "2026-08-24";
  const overdue = {
    customer_code: "1005",
    latest_collection: {
      payment_status: "NOT_PAID",
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: "2026-08-22",
    },
  };

  assert.equal(isScheduledRevisitQueueCustomer(overdue, today), true);
});

test("isScheduledRevisitQueueCustomer moves visited partial visits with future revisit out of due queue", () => {
  const today = "2026-08-22";
  const scheduled = {
    customer_code: "1423",
    latest_collection: {
      payment_status: "PARTIAL",
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: "2026-08-25",
    },
  };
  const missingRevisit = {
    customer_code: "1423",
    latest_collection: {
      payment_status: "NOT_PAID",
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: null,
    },
  };
  const paid = {
    customer_code: "9999",
    latest_collection: {
      payment_status: "PAID",
      saved_at: "2026-08-20T10:00:00Z",
      next_visit_at: "2026-08-25",
    },
  };

  assert.equal(isScheduledRevisitQueueCustomer(scheduled, today), true);
  assert.equal(isScheduledRevisitQueueCustomer(missingRevisit, today), false);
  assert.equal(isScheduledRevisitQueueCustomer(paid, today), false);
});

test("isExcludedCollectionQueueSalesman matches only names in the active exclusion list", () => {
  assert.equal(isExcludedCollectionQueueSalesman("Zia"), false);
  assert.equal(isExcludedCollectionQueueSalesman("Asrar Ahmed"), false);
  assert.equal(isExcludedCollectionQueueSalesman("PARVEZ"), false);
  assert.equal(
    isExcludedCollectionQueueSalesman("Zia", { excludedNames: ["Zia", "Asrar Ahmed"] }),
    true,
  );
  assert.equal(
    isExcludedCollectionQueueSalesman("ASRAR  AHMED", { excludedNames: ["Zia", "Asrar Ahmed"] }),
    true,
  );
});

test("filterCollectionQueueInvoices keeps Zia and Asrar Ahmed invoices by default", () => {
  const filtered = filterCollectionQueueInvoices([
    { pending_amount: 100, salesman: "Zia" },
    { pending_amount: 200, salesman: "PARVEZ" },
    { pending_amount: 300, salesman: "Asrar Ahmed" },
  ]);

  assert.equal(filtered.length, 3);
  assert.deepEqual(filtered.map((row) => row.salesman), ["Zia", "PARVEZ", "Asrar Ahmed"]);
});

test("buildCollectionQueues keeps building-material (Zia / Asrar) customers for collectors", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "C-ZIA",
      customer_name: "Zia Customer",
      invoices: [{ pending_amount: 200, due_date: "2026-08-01", salesman: "Zia" }],
    },
    {
      customer_code: "C-ASRAR",
      customer_name: "Asrar Customer",
      invoices: [{ pending_amount: 150, due_date: "2026-08-01", salesman: "Asrar Ahmed" }],
    },
    {
      customer_code: "C-KEEP",
      customer_name: "Other Customer",
      invoices: [{ pending_amount: 200, due_date: "2026-08-01", salesman: "PARVEZ" }],
    },
  ], "2026-08-14T10:00:00Z");

  assert.deepEqual(
    queues.dueCustomers.map((row) => row.customer_code).sort(),
    ["C-ASRAR", "C-KEEP", "C-ZIA"],
  );
});

test("buildCollectionQueues includes Abdalla overdue invoices with Excel month-name dates", () => {
  const queues = buildCollectionQueues([
    {
      customer_code: "1435",
      customer_name: "Toot Al-Noor Trading Establishment",
      salesman_name: "ABDALLA ANTHANATH",
      invoices: [
        { ref_no: "NFD/478", pending_amount: 2031, due_date: "23-May-26", salesman: "ABDALLA ANTHANATH" },
        { ref_no: "RNFD/055", pending_amount: 1140, due_date: "29-Jul-26", salesman: "ABDALLA ANTHANATH" },
      ],
    },
  ], "2026-08-27T10:00:00Z");

  assert.deepEqual(queues.dueCustomers.map((row) => row.customer_code), ["1435"]);
  assert.equal(queues.dueCustomers[0].due_invoice_count, 2);
  assert.equal(queues.dueCustomers[0].total_due_amount, 3171);
});

test("collectionRowMatchesCustomerQuery finds 1435 in code, name prefix, and 1435C", () => {
  assert.equal(collectionRowMatchesCustomerQuery({
    customer_code: "1435",
    customer_name: "Toot Al-Noor Trading Establishment",
  }, "1435"), true);
  assert.equal(collectionRowMatchesCustomerQuery({
    customer_code: "1435C",
    customer_name: "Toot Al-Noor Trading Establishment",
  }, "1435"), true);
  assert.equal(collectionRowMatchesCustomerQuery({
    customer_code: "",
    customer_name: "1435 Toot Al-Noor Trading Establishment",
  }, "1435"), true);
  assert.equal(collectionRowMatchesCustomerQuery({
    customer_code: "1209",
    customer_name: "Other Customer",
  }, "1435"), false);
});

test("customerMatchesCollectionScope lets Soyeb see Abdalla invoices when hasAllAccess", () => {
  const soyebScope = buildSalesmanScopeMatchers([
    { salesman_code: "ST103", salesman_name: "SOYEB" },
    { salesman_code: "JUNAID", salesman_name: "Junaid" },
    { salesman_code: "PARVEZ", salesman_name: "Parvez" },
  ]);
  const abdallaCustomer = {
    customer: { current_salesman_code: "ABDALLA" },
    customerInvoices: [{ salesman: "ABDALLA ANTHANATH", pending_amount: 2031 }],
    scopeMatchers: soyebScope,
    normalizedScopeCodes: ["ST103", "JUNAID", "PARVEZ", "SOYEB"],
  };

  assert.equal(customerMatchesCollectionScope({
    ...abdallaCustomer,
    hasAllAccess: false,
  }), false);
  assert.equal(customerMatchesCollectionScope({
    ...abdallaCustomer,
    hasAllAccess: true,
  }), true);
});

test("riyadh collector queue keeps Mom/Dammam and Jeddah cities off even under Osama", () => {
  assert.equal(customerMatchesCollectionScope({
    customer: { customer_code: "1507", city: "DAMMAM" },
    customerInvoices: [{ salesman: "Osama", pending_amount: 2841 }],
    hasAllAccess: true,
    riyadhCollectorBookOnly: true,
  }), false);
  assert.equal(customerMatchesCollectionScope({
    customer: { customer_code: "1460", city: "Jeddah" },
    customerInvoices: [{ salesman: "Osama", pending_amount: 963 }],
    hasAllAccess: true,
    riyadhCollectorBookOnly: true,
  }), false);
  assert.equal(customerMatchesCollectionScope({
    customer: { customer_code: "1110", city: "Riyadh" },
    customerInvoices: [{ salesman: "Osama", pending_amount: 500 }],
    hasAllAccess: true,
    riyadhCollectorBookOnly: true,
  }), true);
  // Building material stays on the collector queue (city Riyadh).
  assert.equal(customerMatchesCollectionScope({
    customer: { customer_code: "Z1", city: "Riyadh" },
    customerInvoices: [{ salesman: "Zia", pending_amount: 100 }],
    hasAllAccess: true,
    riyadhCollectorBookOnly: true,
  }), true);
  // Admin/manager full access still sees Dammam.
  assert.equal(customerMatchesCollectionScope({
    customer: { customer_code: "1507", city: "DAMMAM" },
    customerInvoices: [{ salesman: "Osama", pending_amount: 2841 }],
    hasAllAccess: true,
    riyadhCollectorBookOnly: false,
  }), true);
});

test("customerMatchesCollectionScope prefers outstanding invoice salesman over customer master", () => {
  const abdulScope = buildSalesmanScopeMatchers([
    { salesman_code: "ABDUL REHMAN", salesman_name: "ABDUL REHMAN" },
  ]);

  assert.equal(customerMatchesCollectionScope({
    customer: { current_salesman_code: "ABDUL REHMAN" },
    customerInvoices: [{ salesman: "Parvez", pending_amount: 1000 }],
    scopeMatchers: abdulScope,
    normalizedScopeCodes: ["ABDUL REHMAN"],
    hasAllAccess: false,
  }), false);

  const parvezScope = buildSalesmanScopeMatchers([
    { salesman_code: "PARVEZ", salesman_name: "Parvez (PARVEZ)" },
  ]);

  assert.equal(customerMatchesCollectionScope({
    customer: { current_salesman_code: "ABDUL REHMAN" },
    customerInvoices: [{ salesman: "Parvez", pending_amount: 1000 }],
    scopeMatchers: parvezScope,
    normalizedScopeCodes: ["PARVEZ"],
    hasAllAccess: false,
  }), true);
});

test("customerMatchesCollectionScope lets Belal keep ST107 Mr Belal outstanding rows", () => {
  const belalScope = buildSalesmanScopeMatchers([
    { salesman_code: "BELAL", salesman_name: "BELAL" },
  ]);
  const customer = { customer_code: "1583", current_salesman_code: "BELAL" };
  const invoices = [{ salesman: "ST107 Mr Belal", pending_amount: 5192.67 }];

  assert.equal(customerMatchesCollectionScope({
    customer,
    customerInvoices: invoices,
    scopeMatchers: belalScope,
    normalizedScopeCodes: ["BELAL"],
    aggregateRowSalesman: "ST107 Mr Belal",
    hasAllAccess: false,
  }), true);

  // Codes present but matchers empty (scopeProfiles missed) — master still owns the ST-prefix upload name.
  assert.equal(customerMatchesCollectionScope({
    customer,
    customerInvoices: invoices,
    scopeMatchers: buildSalesmanScopeMatchers([]),
    normalizedScopeCodes: ["BELAL"],
    aggregateRowSalesman: "ST107 Mr Belal",
    hasAllAccess: false,
  }), true);

  assert.equal(customerMatchesCollectionScope({
    customer,
    customerInvoices: invoices,
    scopeMatchers: buildSalesmanScopeMatchers([
      { salesman_code: "BASHEER KARUVAL", salesman_name: "BASHEER KARUVAL" },
    ]),
    normalizedScopeCodes: ["BASHEER KARUVAL"],
    aggregateRowSalesman: "ST107 Mr Belal",
    hasAllAccess: false,
  }), false);
});

test("customerMatchesCollectionScope falls back to customer master when invoice salesman is missing", () => {
  const abdulScope = buildSalesmanScopeMatchers([
    { salesman_code: "ABDUL REHMAN", salesman_name: "ABDUL REHMAN" },
  ]);

  assert.equal(customerMatchesCollectionScope({
    customer: { current_salesman_code: "ABDUL REHMAN" },
    customerInvoices: [{ salesman: "", pending_amount: 1000 }],
    scopeMatchers: abdulScope,
    normalizedScopeCodes: ["ABDUL REHMAN"],
    hasAllAccess: false,
  }), true);
});

test("direct boss customers stay visible to the reporting salesman", () => {
  const fatimaWithBoss = buildSalesmanScopeMatchers([
    { salesman_code: "SM004", salesman_name: "Fatima" },
    { salesman_code: "OSAMA", salesman_name: "Osama" },
  ]);
  const fatimaOnly = buildSalesmanScopeMatchers([
    { salesman_code: "SM004", salesman_name: "Fatima" },
  ]);
  const osamaCustomer = {
    customer: { customer_code: "1027C", current_salesman_code: "OSAMA" },
    customerInvoices: [{ salesman: "OSAMA", pending_amount: 1000 }],
    normalizedScopeCodes: ["SM004", "FATIMA", "OSAMA"],
    hasAllAccess: false,
  };

  assert.equal(customerMatchesCollectionScope({ ...osamaCustomer, scopeMatchers: fatimaWithBoss }), true);
  assert.equal(customerMatchesCollectionScope({
    ...osamaCustomer,
    scopeMatchers: fatimaOnly,
    normalizedScopeCodes: ["SM004", "FATIMA"],
  }), false);
});

test("scoped salesman matchers exclude other salesmen such as Ahmed Nabil", () => {
  const abdulScope = buildSalesmanScopeMatchers([
    { salesman_code: "ABDUL REHMAN", salesman_name: "ABDUL REHMAN" },
  ]);

  assert.equal(salesmanValueMatchesScope("ABDUL REHMAN", abdulScope), true);
  assert.equal(salesmanValueMatchesScope("Ahmed Nabil", abdulScope), false);
  assert.equal(customerMatchesCollectionScope({
    customer: { current_salesman_code: "ABDUL REHMAN" },
    customerInvoices: [{ salesman: "Ahmed Nabil", pending_amount: 4186 }],
    scopeMatchers: abdulScope,
    normalizedScopeCodes: ["ABDUL REHMAN"],
    hasAllAccess: false,
  }), false);
});

test("customerMatchesCollectionScope honors aggregate outstanding row salesman for team salesmen", () => {
  const parvezScope = buildSalesmanScopeMatchers([
    { salesman_code: "PARVEZ", salesman_name: "Parvez (PARVEZ)" },
    { salesman_code: "JUNAID", salesman_name: "Junaid (JUNAID)" },
    { salesman_code: "SOYEB", salesman_name: "Soyeb (SOYEB)" },
  ]);

  assert.equal(customerMatchesCollectionScope({
    customer: { current_salesman_code: "ABDUL REHMAN" },
    customerInvoices: [{ salesman: "Ahmed Nabil", pending_amount: 5000 }],
    aggregateRowSalesman: "Parvez",
    scopeMatchers: parvezScope,
    normalizedScopeCodes: ["PARVEZ", "JUNAID", "SOYEB"],
    hasAllAccess: false,
  }), true);
});

test("canViewerSeeScheduledRevisit hides other users schedules from salesmen", () => {
  const visit = {
    created_by: "collector-user-1",
    scheduled_by_id: "collector-user-1",
    next_visit_at: "2026-08-20",
  };

  assert.equal(canViewerSeeScheduledRevisit(visit, null, {
    userId: "collector-user-1",
    visibleSchedulerUserIds: ["collector-user-1"],
  }), true);

  assert.equal(canViewerSeeScheduledRevisit(visit, null, {
    userId: "abdul-user",
    visibleSchedulerUserIds: ["abdul-user"],
  }), false);

  assert.equal(canViewerSeeScheduledRevisit(visit, null, {
    userId: "manager-user",
    canSeeAllSchedulers: true,
  }), true);
});

test("canViewerSeeCollectorScheduledRevisit delegates to scheduled revisit visibility", () => {
  const collectorProfile = { role: "collector", salesman_code: "SM001" };
  const visit = {
    created_by: "collector-user-1",
    next_visit_at: "2026-08-20",
  };

  assert.equal(canViewerSeeCollectorScheduledRevisit(visit, collectorProfile, {
    userId: "salesman-user",
    visibleSchedulerUserIds: ["salesman-user"],
  }), false);
});

test("redactCollectionVisitScheduleForViewer removes next visit date for unauthorized viewers", () => {
  const collectorProfile = { role: "collector", salesman_code: "SM001" };
  const visit = {
    created_by: "collector-user-1",
    next_visit_at: "2026-08-20",
    payment_status: "PROMISED",
  };

  const redacted = redactCollectionVisitScheduleForViewer(visit, collectorProfile, {
    userId: "salesman-user",
    visibleSchedulerUserIds: ["salesman-user"],
  });

  assert.equal(redacted.next_visit_at, null);
  assert.equal(redacted.payment_status, "PROMISED");
});

test("formatLatestCollectionVisitRemark joins Arabic and English remarks", () => {
  assert.equal(formatLatestCollectionVisitRemark(null), "");
  assert.equal(formatLatestCollectionVisitRemark({ remark_arabic: "غداً" }), "غداً");
  assert.equal(formatLatestCollectionVisitRemark({
    remark_arabic: "غداً",
    remark_english: "Tomorrow",
  }), "غداً / Tomorrow");
  assert.equal(formatLatestCollectionVisitRemark({
    remark_arabic: "Tomorrow",
    remark_english: "Tomorrow",
  }), "Tomorrow");
});

test("collection visit remark is required when full overdue is not received", () => {
  assert.equal(collectionVisitRequiresRemark("PAID", "FUNDS_RECEIVED"), false);
  assert.equal(collectionVisitRequiresRemark("PARTIAL", "FUNDS_RECEIVED"), true);
  assert.equal(collectionVisitRequiresRemark("PROMISED", "ASKED_COME_LATER"), true);
  assert.equal(collectionVisitRequiresRemark("NOT_PAID", "RESPONSIBLE_NOT_AVAILABLE"), true);
  assert.equal(collectionVisitRequiresRemark("NOT_PAID", "TRANSFER_TO_LEGAL"), false);

  assert.equal(hasCollectionVisitRemark(" غداً ", ""), true);
  assert.equal(hasCollectionVisitRemark("", "Tomorrow"), true);
  assert.equal(hasCollectionVisitRemark("  ", ""), false);

  assert.doesNotThrow(() => assertCollectionVisitRemark({
    paymentStatus: "PAID",
    visitOutcome: "FUNDS_RECEIVED",
    remarkArabic: "",
    remarkEnglish: "",
  }));
  assert.doesNotThrow(() => assertCollectionVisitRemark({
    paymentStatus: "PARTIAL",
    visitOutcome: "FUNDS_RECEIVED",
    remarkArabic: "دفع جزئي",
    remarkEnglish: "",
  }));
  assert.throws(
    () => assertCollectionVisitRemark({
      paymentStatus: "PARTIAL",
      visitOutcome: "FUNDS_RECEIVED",
      remarkArabic: "",
      remarkEnglish: "",
    }),
    { message: COLLECTION_VISIT_REMARK_REQUIRED_ERROR },
  );
});

test("funds received form defaults amount, cash, and a 7-day follow-up only when partial", () => {
  assert.equal(defaultCollectionAmountReceived({ total_receivable_amount: 12450 }), "12450");
  assert.equal(defaultCollectionAmountReceived({ total_receivable_amount: 0 }), "");
  assert.equal(addCalendarDays("2027-01-01", 7), "2027-01-08");
  assert.equal(defaultCollectionNextVisitDate("2027-01-01"), "2027-01-08");

  assert.equal(collectionVisitShowsFollowUp("FUNDS_RECEIVED", "12450", 5000), false);
  assert.equal(collectionVisitShowsFollowUp("FUNDS_RECEIVED", "2000", 5000), true);
  assert.equal(collectionVisitShowsFollowUp("FUNDS_RECEIVED", "", 5000), false);
  assert.equal(collectionVisitShowsFollowUp("ASKED_COME_LATER", "", 5000), true);
  assert.equal(collectionVisitShowsFollowUp("TRANSFER_TO_LEGAL", "", 5000), false);

  const paid = applyFundsReceivedDefaults({}, { total_receivable_amount: 12450, total_due_amount: 5000 }, "2027-01-01");
  assert.equal(paid.amountReceived, "12450");
  assert.equal(paid.receiptMode, "CASH");
  assert.equal(paid.nextVisitAt, undefined);

  const partial = applyFundsReceivedDefaults(
    { amountReceived: "2000" },
    { total_receivable_amount: 12450, total_due_amount: 5000 },
    "2027-01-01",
  );
  assert.equal(partial.receiptMode, "CASH");
  assert.equal(partial.nextVisitAt, "2027-01-08");
});

test("funds received promotes a payment-only photo to the compulsory receipt copy", () => {
  const paymentOnly = { name: "Screenshot.jpg" };
  const promoted = resolveCollectionVisitCopyFiles({
    visitOutcome: "FUNDS_RECEIVED",
    paymentCopy: paymentOnly,
  });
  assert.equal(promoted.receiptCopy, paymentOnly);
  assert.equal(promoted.paymentCopy, null);
  assert.equal(promoted.promotedPaymentToReceipt, true);

  const both = resolveCollectionVisitCopyFiles({
    visitOutcome: "FUNDS_RECEIVED",
    receiptCopy: { name: "receipt.jpg" },
    paymentCopy: paymentOnly,
  });
  assert.equal(both.receiptCopy?.name, "receipt.jpg");
  assert.equal(both.paymentCopy, paymentOnly);
  assert.equal(both.promotedPaymentToReceipt, false);

  assert.throws(
    () => resolveCollectionVisitCopyFiles({ visitOutcome: "FUNDS_RECEIVED" }),
    { message: COLLECTION_VISIT_RECEIPT_REQUIRED_ERROR },
  );

  // A prior visit's stored receipt must not skip the new-save attachment.
  assert.throws(
    () => resolveCollectionVisitCopyFiles({
      visitOutcome: "FUNDS_RECEIVED",
      latestCollection: { has_receipt_copy: true, receipt_attachment_id: "att-1" },
    }),
    { message: COLLECTION_VISIT_RECEIPT_REQUIRED_ERROR },
  );

  const nonFunds = resolveCollectionVisitCopyFiles({
    visitOutcome: "ASKED_COME_LATER",
    paymentCopy: paymentOnly,
  });
  assert.equal(nonFunds.receiptCopy, null);
  assert.equal(nonFunds.paymentCopy, paymentOnly);
  assert.equal(nonFunds.promotedPaymentToReceipt, false);
});

test("sumCollectionReceivedInLastDays totals amounts within the inclusive window", () => {
  const total = sumCollectionReceivedInLastDays([
    { saved_at: "2026-09-20T08:00:00Z", amount_received: 1000 },
    { saved_at: "2026-09-12T08:00:00Z", amount_received: 500 },
    { saved_at: "2026-09-11T08:00:00Z", amount_received: 250 },
    { saved_at: "2026-09-21T08:00:00Z", amount_received: 50 },
    { saved_at: "2026-09-15T08:00:00Z", amount_received: 0 },
  ], { todayIso: "2026-09-21T12:00:00Z", days: 10 });

  assert.equal(total, 1550);
});

test("buildCollectionQueues exposes received_last_10_days from collection history", () => {
  const queues = buildCollectionQueues([{
    customer_code: "1586",
    customer_name: "AL BAYT AL ALAMY TRADING EST",
    invoices: [{
      ref_no: "NFD/1",
      pending_amount: 1000,
      due_date: "2026-08-01",
      overdue_days: 51,
      salesman: "Abdul Rehman",
    }],
    collection_history: [
      { saved_at: "2026-09-18T10:00:00Z", amount_received: 400 },
      { saved_at: "2026-09-14T10:00:00Z", amount_received: 200 },
      { saved_at: "2026-08-01T10:00:00Z", amount_received: 900 },
    ],
    latest_collection: { saved_at: "2026-09-18T10:00:00Z", amount_received: 400 },
    legal_transfer: null,
  }], "2026-09-21T12:00:00Z");

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].received_last_10_days, 600);
});

test("getCollectionSalesmanLabel falls back to invoice salesman and current code", () => {
  assert.equal(getCollectionSalesmanLabel({
    salesman_name: "Abdul Rehman",
    salesman_code: "SM01",
  }), "SM01 - Abdul Rehman");

  assert.equal(getCollectionSalesmanLabel({
    salesman_name: "",
    invoices: [{ salesman: "Ahmed Nabil", pending_amount: 100 }],
  }), "Ahmed Nabil");

  assert.equal(getCollectionSalesmanLabel({
    salesman_name: "",
    current_salesman_code: "SM99",
    invoices: [],
  }), "SM99");

  assert.equal(getCollectionSalesmanLabel({
    salesman_name: "",
    invoices: [{ salesman: "--" }],
  }), "");
});

test("buildCollectionSalesmanOptions lists unique salesman labels from queue rows", () => {
  const options = buildCollectionSalesmanOptions([
    { salesman_name: "Abdul Rehman" },
    { salesman_name: "", invoices: [{ salesman: "Ahmed Nabil" }] },
    { salesman_name: "Abdul Rehman" },
    { salesman_name: "", current_salesman_code: "SM99" },
  ]);

  assert.deepEqual(options.map((option) => option.label).sort(), [
    "Abdul Rehman",
    "Ahmed Nabil",
    "SM99",
  ]);
});

test("buildAdvanceCollectionQueueRecord makes a zero-outstanding queue row for advance upload", () => {
  const row = buildAdvanceCollectionQueueRecord({
    customer: {
      customer_code: "1605",
      customer_name: "Best Energy Company Ltd.",
      current_salesman_code: "MOINUDIN KHAJA",
      city: "Al Khobar",
      area: "Al Khubar Al Janubiyah",
    },
    salesmanCode: "MOINUDIN KHAJA",
    salesmanName: "MOINUDIN KHAJA",
  });

  assert.equal(row.is_advance_entry, true);
  assert.equal(row.customer_code, "1605");
  assert.equal(row.total_due_amount, 0);
  assert.equal(row.due_invoice_count, 0);
  assert.deepEqual(row.invoices, []);
  assert.equal(row.recommended_visit, true);
});

test("injectAdvanceCustomerIntoQueues prepends advance rows that are not already queued", () => {
  const advance = buildAdvanceCollectionQueueRecord({
    customer: { customer_code: "1605", customer_name: "Best Energy Company Ltd." },
  });
  const queues = injectAdvanceCustomerIntoQueues({
    dueCustomers: [{ customer_code: "1017", total_due_amount: 100, invoices: [{ pending_amount: 100 }] }],
    notDueCustomers: [],
    legalCustomers: [],
  }, advance);

  assert.equal(queues.dueCustomers[0].customer_code, "1605");
  assert.equal(queues.dueCustomers[0].is_advance_entry, true);
  assert.equal(queues.dueCustomers.length, 2);

  const again = injectAdvanceCustomerIntoQueues(queues, advance);
  assert.equal(again.dueCustomers.length, 2);
});

test("buildCollectionQueues keeps explicit advance entries with no invoices", () => {
  const queues = buildCollectionQueues([
    {
      is_advance_entry: true,
      customer_code: "1605",
      customer_name: "Best Energy Company Ltd.",
      current_salesman_code: "MOINUDIN KHAJA",
      salesman_name: "MOINUDIN KHAJA",
      invoices: [],
    },
  ]);

  assert.equal(queues.dueCustomers.length, 1);
  assert.equal(queues.dueCustomers[0].customer_code, "1605");
  assert.equal(queues.dueCustomers[0].is_advance_entry, true);
  assert.equal(queues.dueCustomers[0].total_due_amount, 0);
});
