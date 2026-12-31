import { loadCollectionStaleOverdueReport } from "./collectionStaleOverdueEmailServer.js";
import { getCollectionSalesmanLabel } from "./paymentCollections.js";
import {
  STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY,
  applyStaleOrderSubmitBlockPolicyMutation,
  isSalesmanEnrolledInStaleOrderBlock,
  isStaleOrderBlockBypassActive,
  isStaleOrderSubmitBlockEligibleRole,
  parseStaleOrderSubmitBlockPolicy,
  staleOverdueRowMatchesSalesmanProfile,
} from "./staleOrderSubmitBlock.js";
import { getKsaDateString } from "./workdayActivity.js";

export async function loadStaleOrderSubmitBlockPolicy(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY)
    .maybeSingle();
  if (error) {
    const message = String(error?.message || error?.details || "").toLowerCase();
    if (error?.code === "42P01" || message.includes("does not exist")) {
      return parseStaleOrderSubmitBlockPolicy(null);
    }
    throw error;
  }
  return parseStaleOrderSubmitBlockPolicy(data?.setting_value);
}

export async function saveStaleOrderSubmitBlockPolicy(admin, policy) {
  const normalized = parseStaleOrderSubmitBlockPolicy(policy);
  const { error } = await admin
    .from("system_settings")
    .upsert({
      setting_key: STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY,
      setting_value: JSON.stringify(normalized),
    }, { onConflict: "setting_key" });
  if (error) throw error;
  return normalized;
}

export async function mutateStaleOrderSubmitBlockPolicy(admin, mutation, { actor = "", now = new Date() } = {}) {
  const current = await loadStaleOrderSubmitBlockPolicy(admin);
  const todayKsa = getKsaDateString(now);
  const next = applyStaleOrderSubmitBlockPolicyMutation(current, mutation, {
    actor,
    nowIso: now.toISOString(),
    todayKsa,
  });
  return saveStaleOrderSubmitBlockPolicy(admin, next);
}

function summarizeStaleCustomerRow(row = {}) {
  return {
    customerCode: String(row?.customerCode || row?.customer_code || "").trim(),
    customerName: String(row?.customerName || row?.customer_name || "").trim(),
    city: String(row?.city || "-").trim() || "-",
    area: String(row?.area || "-").trim() || "-",
    dueAmount: Number(row?.dueAmount || 0) || 0,
    overdueAmount: Number(row?.overdueAmount || 0) || 0,
    agingLabel: String(row?.agingLabel || "Over 60").trim() || "Over 60",
    maxOverdueDays: Number(row?.maxOverdueDays || 0) || 0,
    lastVisitDate: String(row?.lastVisitDate || "Never").trim() || "Never",
    lastVisitIsFar: Boolean(row?.lastVisitIsFar),
    lastVisitWithoutOrderDate: String(row?.lastVisitWithoutOrderDate || "Never").trim() || "Never",
    lastVisitWithoutOrderIsFar: Boolean(row?.lastVisitWithoutOrderIsFar),
  };
}

/**
 * Evaluate whether a specific user is currently blocked from submitting sales orders
 * (Save Draft stays allowed) because they have unvisited stale overdue customers.
 *
 * Fast path: if the user's role is exempt or they are not enrolled in the rollout
 * policy, returns immediately with zero outstanding/visit queries.
 */
export async function evaluateSalesmanStaleOrderSubmitBlock(admin, {
  userId = "",
  profile = null,
  now = new Date(),
  policy = null,
  loadReport = loadCollectionStaleOverdueReport,
} = {}) {
  const asOf = now instanceof Date ? now : new Date(now);
  const todayKsa = getKsaDateString(asOf);

  let resolvedProfile = profile;
  if (!resolvedProfile && userId) {
    const { data, error } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,is_active")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw error;
    resolvedProfile = data;
  }

  const effectiveProfile = {
    ...(resolvedProfile || {}),
    id: resolvedProfile?.id || userId || "",
  };

  if (!isStaleOrderSubmitBlockEligibleRole(effectiveProfile.role)) {
    return {
      enforced: false,
      blocked: false,
      bypassActive: false,
      date: todayKsa,
      remainingCount: 0,
      staleCustomers: [],
    };
  }

  const activePolicy = policy || await loadStaleOrderSubmitBlockPolicy(admin);
  const enrolled = isSalesmanEnrolledInStaleOrderBlock(activePolicy, effectiveProfile);
  if (!enrolled) {
    return {
      enforced: false,
      blocked: false,
      bypassActive: false,
      date: todayKsa,
      remainingCount: 0,
      staleCustomers: [],
    };
  }

  const bypassActive = isStaleOrderBlockBypassActive(activePolicy, effectiveProfile.id, todayKsa);
  if (bypassActive) {
    const bypassEntry = activePolicy.sameDayBypassByUserId[String(effectiveProfile.id || "").trim().toLowerCase()] || null;
    return {
      enforced: true,
      blocked: false,
      bypassActive: true,
      bypassDate: todayKsa,
      bypassNote: bypassEntry?.note || "",
      date: todayKsa,
      remainingCount: 0,
      staleCustomers: [],
    };
  }

  const report = await loadReport(admin, {
    now: asOf,
    candidateFilter: (candidateRow) => staleOverdueRowMatchesSalesmanProfile({
      salesman: getCollectionSalesmanLabel(candidateRow),
      salesman_code: candidateRow?.salesman_code,
      salesman_name: candidateRow?.salesman_name,
      current_salesman_code: candidateRow?.current_salesman_code,
    }, effectiveProfile),
  });

  const matchingRows = (report?.rows || [])
    .filter((row) => staleOverdueRowMatchesSalesmanProfile(row, effectiveProfile))
    .map(summarizeStaleCustomerRow)
    .sort((left, right) => (
      (right.overdueAmount - left.overdueAmount)
      || (right.dueAmount - left.dueAmount)
      || left.customerName.localeCompare(right.customerName)
    ));

  return {
    enforced: true,
    blocked: matchingRows.length > 0,
    bypassActive: false,
    date: report?.date || todayKsa,
    remainingCount: matchingRows.length,
    staleCustomers: matchingRows,
  };
}

/**
 * Admin rollout overview: every active field salesman/promoter with their live
 * stale overdue count, SAR, enrollment toggle, and same-day bypass state.
 */
export async function loadStaleOrderSubmitBlockAdminOverview(admin, {
  now = new Date(),
  loadReport = loadCollectionStaleOverdueReport,
} = {}) {
  const asOf = now instanceof Date ? now : new Date(now);
  const todayKsa = getKsaDateString(asOf);

  const [policy, profilesRes, report] = await Promise.all([
    loadStaleOrderSubmitBlockPolicy(admin),
    admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,is_active")
      .eq("is_active", true)
      .order("salesman_name"),
    loadReport(admin, { now: asOf }),
  ]);

  if (profilesRes.error) throw profilesRes.error;

  const reportRows = Array.isArray(report?.rows) ? report.rows : [];
  const activeFieldProfiles = (profilesRes.data || []).filter(
    (profile) => isStaleOrderSubmitBlockEligibleRole(profile.role),
  );

  const salesmen = activeFieldProfiles.map((profile) => {
    const matched = reportRows.filter((row) => staleOverdueRowMatchesSalesmanProfile(row, profile));
    const staleOverdueAmount = matched.reduce((sum, row) => sum + Number(row?.overdueAmount || 0), 0);
    const staleDueAmount = matched.reduce((sum, row) => sum + Number(row?.dueAmount || 0), 0);
    const enrolled = isSalesmanEnrolledInStaleOrderBlock(policy, profile);
    const bypassActiveToday = isStaleOrderBlockBypassActive(policy, profile.id, todayKsa);
    const bypassEntry = policy.sameDayBypassByUserId[String(profile.id || "").trim().toLowerCase()] || null;

    return {
      userId: profile.id,
      salesmanCode: String(profile.salesman_code || "").trim(),
      salesmanName: String(profile.salesman_name || profile.salesman_code || "").trim(),
      role: String(profile.role || "").trim(),
      staleCount: matched.length,
      staleOverdueAmount: Math.round(staleOverdueAmount * 100) / 100,
      staleDueAmount: Math.round(staleDueAmount * 100) / 100,
      enrolled,
      enrolledIndividually: policy.enabledUserIds.includes(String(profile.id || "").trim().toLowerCase()),
      bypassActiveToday,
      bypassNote: bypassActiveToday ? (bypassEntry?.note || "") : "",
      currentlyBlocked: enrolled && !bypassActiveToday && matched.length > 0,
    };
  }).sort((left, right) => (
    (right.staleCount - left.staleCount)
    || (right.staleOverdueAmount - left.staleOverdueAmount)
    || left.salesmanName.localeCompare(right.salesmanName)
  ));

  return {
    date: report?.date || todayKsa,
    policy,
    salesmen,
  };
}
