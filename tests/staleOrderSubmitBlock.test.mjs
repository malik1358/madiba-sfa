import test from "node:test";
import assert from "node:assert/strict";
import {
  STALE_ORDER_SUBMIT_BLOCK_ERROR_CODE,
  STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY,
  applyStaleOrderSubmitBlockPolicyMutation,
  buildMorningStaleVisitNoticeCopy,
  formatStaleCustomerBlockError,
  isSalesmanEnrolledInStaleOrderBlock,
  isStaleOrderBlockBypassActive,
  isStaleOrderSubmitBlockEligibleRole,
  parseStaleOrderSubmitBlockPolicy,
  staleOverdueRowMatchesSalesmanProfile,
} from "../app/lib/staleOrderSubmitBlock.js";
import { evaluateSalesmanStaleOrderSubmitBlock } from "../app/lib/staleOrderSubmitBlockServer.js";
import {
  TRANSFERRED_OUTSTANDING_TARGET_SABRY,
  applyTransferredOutstandingSalesmanMap,
  remapTransferredOutstandingSalesman,
} from "../app/lib/outstanding.js";

test("identity matching links production spelling quirks without cross-matching similar names", () => {
  const abdallaProfile = {
    id: "182e964a-ee7e-47ee-b579-873cefb7233d",
    role: "salesman",
    salesman_code: "ABADALLA ANTHANATH",
    full_name: "ABADALLA ANTHANATH",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "ABDALLA ANTHANATH", salesmanKey: "ABDALLA ANTHANATH" }, abdallaProfile),
    true,
  );
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "ABADALLA ANTHANATH" }, abdallaProfile),
    true,
  );

  const belalProfile = {
    id: "belal-1",
    role: "salesman",
    salesman_code: "BELAL",
    full_name: "Belal",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "ST107  Mr Belal", salesmanKey: "ST107 MR BELAL" }, belalProfile),
    true,
  );

  const thamerProfile = {
    id: "thamer-1",
    role: "salesman",
    salesman_code: "SM002",
    full_name: "Thamer",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "Thamer Mohammad Ahmed Qasem" }, thamerProfile),
    true,
  );

  const moinudinProfile = {
    id: "moin-1",
    role: "salesman",
    salesman_code: "MOINUDIN KHAJA",
    full_name: "Moinudin Khaja",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "Moinuddin Khaja" }, moinudinProfile),
    true,
  );

  const sabryProfile = {
    id: "ac222d40-5a25-44de-b8dc-07daaea41392",
    role: "salesman",
    salesman_code: "SM003",
    full_name: "Mohomed Sabry",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "mohomed sabry" }, sabryProfile),
    true,
  );

  const ahmedNabil = {
    id: "ahmed-nabil",
    role: "salesman",
    salesman_code: "AHMED NABIL",
    full_name: "Ahmed Nabil",
  };
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "AHMED HADIA" }, ahmedNabil),
    false,
  );
  assert.equal(
    staleOverdueRowMatchesSalesmanProfile({ salesmanName: "ST107  Mr Belal" }, ahmedNabil),
    false,
  );
});

test("role eligibility only targets salesman and product-promoter", () => {
  assert.equal(isStaleOrderSubmitBlockEligibleRole("salesman"), true);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("product-promoter"), true);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("product_promoter"), true);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("admin"), false);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("manager"), false);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("invoice-maker"), false);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("report-user"), false);
  assert.equal(isStaleOrderSubmitBlockEligibleRole("collector"), false);
});

test("policy mutations handle stage-wise enrollment, all-mode, and KSA same-day bypass expiry", () => {
  let policy = parseStaleOrderSubmitBlockPolicy(null);
  assert.equal(policy.enabledForAll, false);
  assert.deepEqual(policy.enabledUserIds, []);

  policy = applyStaleOrderSubmitBlockPolicyMutation(policy, {
    action: "set_salesman",
    userId: "u-abdalla",
    salesmanCode: "ABADALLA ANTHANATH",
    enabled: true,
    actorId: "admin-1",
    nowIso: "2026-12-31T08:00:00Z",
  });
  const abdalla = { id: "u-abdalla", role: "salesman", salesman_code: "ABADALLA ANTHANATH" };
  const sabry = { id: "u-sabry", role: "salesman", salesman_code: "SM003" };
  assert.equal(isSalesmanEnrolledInStaleOrderBlock(policy, abdalla), true);
  assert.equal(isSalesmanEnrolledInStaleOrderBlock(policy, sabry), false);

  policy = applyStaleOrderSubmitBlockPolicyMutation(policy, {
    action: "set_same_day_bypass",
    userId: "u-abdalla",
    bypass: true,
    actorId: "admin-1",
  }, { todayKsa: "2026-12-31" });
  assert.equal(isStaleOrderBlockBypassActive(policy, "u-abdalla", "2026-12-31"), true);
  assert.equal(isStaleOrderBlockBypassActive(policy, "u-abdalla", "2027-01-01"), false);

  policy = applyStaleOrderSubmitBlockPolicyMutation(policy, {
    action: "set_all",
    enabledForAll: true,
    actorId: "admin-1",
  });
  assert.equal(isSalesmanEnrolledInStaleOrderBlock(policy, sabry), true);

  policy = applyStaleOrderSubmitBlockPolicyMutation(policy, {
    action: "set_salesman",
    userId: "u-abdalla",
    salesmanCode: "ABADALLA ANTHANATH",
    enabled: false,
    actorId: "admin-1",
  });
  assert.equal(policy.enabledUserIds.includes("u-abdalla"), false);
});

test("evaluateSalesmanStaleOrderSubmitBlock short-circuits unenrolled salesmen and blocks enrolled salesmen with stale rows", async () => {
  const policy = parseStaleOrderSubmitBlockPolicy({
    enabledForAll: false,
    enabledUserIds: ["u-abdalla"],
    enabledSalesmanCodes: ["ABADALLA ANTHANATH"],
    sameDayBypassByUserId: {},
  });

  let reportCalls = 0;
  const loadReport = async () => {
    reportCalls += 1;
    return {
      date: "2026-12-31",
      asOf: "2026-12-31",
      rows: [
        {
          customerCode: "C100",
          customerName: "Al Noor Trading",
          salesmanName: "ABDALLA ANTHANATH",
          area: "Riyadh",
          dueAmount: 12000,
          overdueAmount: 8500,
          maxOverdueDays: 95,
          lastVisitDate: "",
          lastReceiptDate: "",
          legal: false,
        },
        {
          customerCode: "C200",
          customerName: "Sabry Client",
          salesmanName: "mohomed sabry",
          area: "Jeddah",
          dueAmount: 5000,
          overdueAmount: 5000,
          maxOverdueDays: 70,
          legal: false,
        },
      ],
    };
  };

  // Unenrolled salesman never invokes heavy report load
  const sabryEval = await evaluateSalesmanStaleOrderSubmitBlock(null, {
    profile: { id: "u-sabry", role: "salesman", salesman_code: "SM003", salesman_name: "Mohomed Sabry" },
    policy,
    loadReport,
    now: new Date("2026-12-31T08:00:00Z"),
  });
  assert.equal(sabryEval.blocked, false);
  assert.equal(sabryEval.enforced, false);
  assert.equal(reportCalls, 0);

  // Admin role is always exempt
  const adminEval = await evaluateSalesmanStaleOrderSubmitBlock(null, {
    profile: { id: "u-abdalla", role: "admin", salesman_code: "ABADALLA ANTHANATH" },
    policy,
    loadReport,
    now: new Date("2026-12-31T08:00:00Z"),
  });
  assert.equal(adminEval.blocked, false);
  assert.equal(adminEval.enforced, false);
  assert.equal(reportCalls, 0);

  // Enrolled salesman with 1 matching stale customer is blocked
  const abdallaEval = await evaluateSalesmanStaleOrderSubmitBlock(null, {
    profile: { id: "u-abdalla", role: "salesman", salesman_code: "ABADALLA ANTHANATH", salesman_name: "ABADALLA ANTHANATH" },
    policy,
    loadReport,
    now: new Date("2026-12-31T08:00:00Z"),
  });
  assert.equal(reportCalls, 1);
  assert.equal(abdallaEval.blocked, true);
  assert.equal(abdallaEval.enforced, true);
  assert.equal(abdallaEval.remainingCount, 1);
  assert.equal(abdallaEval.staleCustomers[0].customerCode, "C100");
  assert.equal(abdallaEval.staleCustomers[0].overdueAmount, 8500);
  const msgEn = formatStaleCustomerBlockError({
    staleCustomers: abdallaEval.staleCustomers,
    remainingCount: abdallaEval.remainingCount,
    language: "en",
  });
  assert.match(msgEn, /Save Draft/);
  assert.match(msgEn, /C100/);
  const msgAr = formatStaleCustomerBlockError({
    staleCustomers: abdallaEval.staleCustomers,
    remainingCount: abdallaEval.remainingCount,
    language: "ar",
  });
  assert.match(msgAr, /مسودة/);
  assert.match(msgAr, /C100/);

  const morningEn = buildMorningStaleVisitNoticeCopy({
    staleCustomers: abdallaEval.staleCustomers,
    remainingCount: abdallaEval.remainingCount,
    language: "en",
  });
  assert.match(morningEn.title, /Visit/);
  assert.match(morningEn.subtitle, /saved as Draft/i);

  // Same-day bypass unlocks submit without blocking
  const bypassedPolicy = applyStaleOrderSubmitBlockPolicyMutation(policy, {
    action: "set_same_day_bypass",
    userId: "u-abdalla",
    bypass: true,
  }, { todayKsa: "2026-12-31" });
  const bypassedEval = await evaluateSalesmanStaleOrderSubmitBlock(null, {
    profile: { id: "u-abdalla", role: "salesman", salesman_code: "ABADALLA ANTHANATH" },
    policy: bypassedPolicy,
    loadReport,
    now: new Date("2026-12-31T08:00:00Z"),
  });
  assert.equal(bypassedEval.blocked, false);
  assert.equal(bypassedEval.bypassActive, true);
  assert.equal(STALE_ORDER_SUBMIT_BLOCK_ERROR_CODE, "STALE_CUSTOMERS_SUBMIT_BLOCKED");
  assert.equal(STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY, "stale_customer_order_submit_block_v1");
});

test("George and Promoter outstanding uploads automatically remap to mohomed sabry", () => {
  assert.equal(remapTransferredOutstandingSalesman("ST106  Mr George"), TRANSFERRED_OUTSTANDING_TARGET_SABRY);
  assert.equal(remapTransferredOutstandingSalesman("GEORGE"), TRANSFERRED_OUTSTANDING_TARGET_SABRY);
  assert.equal(remapTransferredOutstandingSalesman("Promoter"), TRANSFERRED_OUTSTANDING_TARGET_SABRY);
  assert.equal(remapTransferredOutstandingSalesman("PP001"), TRANSFERRED_OUTSTANDING_TARGET_SABRY);
  assert.equal(remapTransferredOutstandingSalesman("ABDALLA ANTHANATH"), "ABDALLA ANTHANATH");

  const remapped = applyTransferredOutstandingSalesmanMap({
    sourceFileName: "outstanding.xlsx",
    rows: [
      { customer_code: "1001", salesman: "ST106  Mr George", total_outstanding: 500 },
      { customer_code: "1002", salesman: "Promoter", total_outstanding: 250 },
      { customer_code: "1003", salesman: "ABDALLA ANTHANATH", total_outstanding: 900 },
    ],
    invoices: [
      { customer_code: "1001", ref_no: "B1", salesman: "ST106  Mr George", pending_amount: 500 },
      { customer_code: "1002", ref_no: "B2", salesman: "Promoter", pending_amount: 250 },
      { customer_code: "1003", ref_no: "B3", salesman: "ABDALLA ANTHANATH", pending_amount: 900 },
    ],
  });
  assert.equal(remapped.rows[0].salesman, "mohomed sabry");
  assert.equal(remapped.invoices[0].salesman, "mohomed sabry");
  assert.equal(remapped.rows[1].salesman, "mohomed sabry");
  assert.equal(remapped.invoices[1].salesman, "mohomed sabry");
  assert.equal(remapped.rows[2].salesman, "ABDALLA ANTHANATH");
  assert.equal(remapped.invoices[2].salesman, "ABDALLA ANTHANATH");
});
