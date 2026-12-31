import { normalizeAccessRole } from "./moduleAccess.js";
import { applySalesmanSpellingAliases } from "./salesmanSpellingAliases.js";
import { reportSalesmanCodeAliases } from "./salesmanReportIdentity.js";
import { getKsaDateString } from "./workdayActivity.js";

export const STALE_ORDER_SUBMIT_BLOCK_SETTING_KEY = "stale_customer_order_submit_block_v1";
export const STALE_ORDER_SUBMIT_BLOCK_ERROR_CODE = "STALE_CUSTOMERS_SUBMIT_BLOCKED";
export const STALE_ORDER_SUBMIT_BLOCK_REFRESH_EVENT = "madiba-stale-order-block-refresh";

const CACHE_STORAGE_PREFIX = "madiba.staleOrderSubmitBlock.v1:";
const MORNING_POPUP_STORAGE_PREFIX = "madiba.staleOrderMorningPopup.v1:";

const EXTRA_SPELLING_CANONICAL = {
  ABADALLA: "ABDALLA",
  MOINUDDIN: "MOINUDIN",
};

const STAFF_CODE_PREFIX_RE = /^(?:ST|SM|CL|IV|MG|PP)\d+$/i;
const HONORIFIC_TOKENS = new Set(["MR", "MRS", "MS", "MISS", "DR", "ENG"]);

function normalizeKsaDate(value) {
  const raw = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

export function normalizeStaleBlockSalesmanCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizeUserId(value) {
  return String(value || "").trim().toLowerCase();
}

/**
 * Canonical comparable string for matching stale-overdue rows to profiles:
 * - Uppercase alphanumeric tokens
 * - Applies spelling aliases (MOINUDDIN -> MOINUDIN, ABADALLA -> ABDALLA)
 */
export function canonicalStaleBlockText(value) {
  const cleaned = applySalesmanSpellingAliases(
    String(value || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .filter(Boolean)
    .map((token) => EXTRA_SPELLING_CANONICAL[token] || token)
    .join(" ");
}

/**
 * Strip leading payroll/staff codes (`ST107`, `SM003`, `PP001`, ...) and honorifics (`Mr`)
 * so `ST107 Mr Belal` resolves to `BELAL` while multi-word names like `AHMED NABIL`
 * stay intact (never reduced to `AHMED`).
 */
export function stripSalesmanStaffPrefix(value) {
  const canonical = canonicalStaleBlockText(value);
  if (!canonical) return "";
  const tokens = canonical.split(" ").filter(Boolean);
  let start = 0;
  while (start < tokens.length) {
    const token = tokens[start];
    if (STAFF_CODE_PREFIX_RE.test(token) || HONORIFIC_TOKENS.has(token)) {
      start += 1;
      continue;
    }
    break;
  }
  return tokens.slice(start).join(" ").trim();
}

function addValueIdentities(targetSet, rawValue) {
  const raw = String(rawValue || "").trim();
  if (!raw) return;

  const addOne = (candidate) => {
    const canonical = canonicalStaleBlockText(candidate);
    if (canonical) targetSet.add(canonical);
    const stripped = stripSalesmanStaffPrefix(candidate);
    if (stripped) targetSet.add(stripped);
  };

  addOne(raw);

  // Also include parenthetical alias e.g. "Thamer (SM002)"
  const parenMatch = raw.match(/\(([^)]+)\)/);
  if (parenMatch) {
    addOne(parenMatch[1]);
    addOne(raw.replace(/\([^)]*\)/g, " "));
  }

  // Include explicit report aliases (e.g. SM002 <-> THAMER <-> THAMER MOHAMMAD AHMED QASEM)
  reportSalesmanCodeAliases(raw).forEach((alias) => addOne(alias));
}

export function collectStaleBlockProfileIdentities(source = {}) {
  const identities = new Set();
  [
    source?.salesman_code,
    source?.salesmanCode,
    source?.salesman_name,
    source?.salesmanName,
    source?.salesman,
    source?.current_salesman_code,
    source?.full_name,
    source?.fullName,
    source?.userName,
  ].forEach((value) => addValueIdentities(identities, value));
  return identities;
}

/**
 * Match a stale-overdue collection row (either raw queue row or formatted report row)
 * to a salesman profile, handling spelling variants (`ABADALLA` <-> `ABDALLA`,
 * `MOINUDDIN` <-> `MOINUDIN`), staff prefixes (`ST107 Mr Belal` <-> `BELAL`),
 * and report aliases (`SM002` <-> `Thamer` <-> `Thamer Mohammad Ahmed Qasem`).
 */
export function staleOverdueRowMatchesSalesmanProfile(row = {}, profile = {}) {
  const profileIds = collectStaleBlockProfileIdentities(profile);
  if (!profileIds.size) return false;

  const rowIds = collectStaleBlockProfileIdentities({
    salesman: row?.salesman,
    salesmanName: row?.salesmanName,
    salesmanCode: row?.salesmanCode,
    salesman_code: row?.salesman_code,
    salesman_name: row?.salesman_name,
    current_salesman_code: row?.current_salesman_code,
  });
  for (const id of rowIds) {
    if (profileIds.has(id)) return true;
  }
  return false;
}

/** Only field salesmen / promoters can be blocked; office & management roles stay exempt. */
export function isStaleOrderSubmitBlockEligibleRole(role) {
  const normalized = normalizeAccessRole(role);
  return normalized === "salesman" || normalized === "product-promoter";
}

export function defaultStaleOrderSubmitBlockPolicy() {
  return {
    enabledForAll: false,
    enabledUserIds: [],
    enabledSalesmanCodes: [],
    sameDayBypassByUserId: {},
    updatedAt: "",
    updatedBy: "",
  };
}

export function parseStaleOrderSubmitBlockPolicy(raw) {
  const fallback = defaultStaleOrderSubmitBlockPolicy();
  if (!raw) return fallback;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return fallback;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fallback;
  }

  const enabledUserIds = [...new Set(
    (Array.isArray(parsed.enabledUserIds) ? parsed.enabledUserIds : [])
      .map(normalizeUserId)
      .filter(Boolean),
  )];
  const enabledSalesmanCodes = [...new Set(
    (Array.isArray(parsed.enabledSalesmanCodes) ? parsed.enabledSalesmanCodes : [])
      .map(normalizeStaleBlockSalesmanCode)
      .filter(Boolean),
  )];

  const rawBypass = parsed.sameDayBypassByUserId && typeof parsed.sameDayBypassByUserId === "object"
    ? parsed.sameDayBypassByUserId
    : {};
  const sameDayBypassByUserId = {};
  Object.entries(rawBypass).forEach(([userId, entry]) => {
    const uid = normalizeUserId(userId);
    const ksaDate = normalizeKsaDate(entry?.ksaDate || entry?.ksa_date);
    if (!uid || !ksaDate) return;
    sameDayBypassByUserId[uid] = {
      ksaDate,
      by: String(entry?.by || "").trim(),
      note: String(entry?.note || "").trim(),
      updatedAt: String(entry?.updatedAt || entry?.updated_at || "").trim(),
    };
  });

  return {
    enabledForAll: parsed.enabledForAll === true,
    enabledUserIds,
    enabledSalesmanCodes,
    sameDayBypassByUserId,
    updatedAt: String(parsed.updatedAt || "").trim(),
    updatedBy: String(parsed.updatedBy || "").trim(),
  };
}

export function isSalesmanEnrolledInStaleOrderBlock(policy, profile = {}) {
  if (!isStaleOrderSubmitBlockEligibleRole(profile?.role)) return false;
  const normalizedPolicy = parseStaleOrderSubmitBlockPolicy(policy);
  if (normalizedPolicy.enabledForAll) return true;

  const uid = normalizeUserId(profile?.id);
  if (uid && normalizedPolicy.enabledUserIds.includes(uid)) return true;

  if (normalizedPolicy.enabledSalesmanCodes.length > 0) {
    const profileIds = collectStaleBlockProfileIdentities(profile);
    for (const enrolledCode of normalizedPolicy.enabledSalesmanCodes) {
      const enrolledIds = collectStaleBlockProfileIdentities({ salesman_code: enrolledCode });
      for (const id of enrolledIds) {
        if (profileIds.has(id)) return true;
      }
    }
  }

  return false;
}

export function isStaleOrderBlockBypassActive(policy, userId, todayKsa = getKsaDateString()) {
  const uid = normalizeUserId(userId);
  if (!uid) return false;
  const normalizedPolicy = parseStaleOrderSubmitBlockPolicy(policy);
  const entry = normalizedPolicy.sameDayBypassByUserId[uid];
  if (!entry) return false;
  const today = normalizeKsaDate(todayKsa) || getKsaDateString();
  return entry.ksaDate === today;
}

export function applyStaleOrderSubmitBlockPolicyMutation(policy, mutation = {}, {
  actor = "",
  nowIso = new Date().toISOString(),
  todayKsa = getKsaDateString(),
} = {}) {
  const current = parseStaleOrderSubmitBlockPolicy(policy);
  const action = String(mutation?.action || "").trim().toLowerCase();
  const next = {
    ...current,
    enabledUserIds: [...current.enabledUserIds],
    enabledSalesmanCodes: [...current.enabledSalesmanCodes],
    sameDayBypassByUserId: { ...current.sameDayBypassByUserId },
    updatedAt: String(nowIso || new Date().toISOString()),
    updatedBy: String(actor || "").trim(),
  };

  if (action === "set_all") {
    next.enabledForAll = Boolean(mutation.enabledForAll);
    return next;
  }

  if (action === "set_salesman") {
    const uid = normalizeUserId(mutation.userId);
    const code = normalizeStaleBlockSalesmanCode(mutation.salesmanCode);
    const enabled = Boolean(mutation.enabled);
    const userSet = new Set(next.enabledUserIds);
    const codeSet = new Set(next.enabledSalesmanCodes);

    if (enabled) {
      if (uid) userSet.add(uid);
      if (code) codeSet.add(code);
    } else {
      if (uid) userSet.delete(uid);
      if (code) {
        const targetIds = collectStaleBlockProfileIdentities({ salesman_code: code });
        [...codeSet].forEach((existingCode) => {
          const existingIds = collectStaleBlockProfileIdentities({ salesman_code: existingCode });
          for (const id of existingIds) {
            if (targetIds.has(id)) {
              codeSet.delete(existingCode);
              break;
            }
          }
        });
      }
    }

    next.enabledUserIds = [...userSet];
    next.enabledSalesmanCodes = [...codeSet];
    return next;
  }

  if (action === "set_same_day_bypass") {
    const uid = normalizeUserId(mutation.userId);
    if (!uid) return next;
    const today = normalizeKsaDate(todayKsa) || getKsaDateString();
    if (mutation.bypass) {
      next.sameDayBypassByUserId[uid] = {
        ksaDate: today,
        by: String(actor || "").trim(),
        note: String(mutation.note || "").trim(),
        updatedAt: next.updatedAt,
      };
    } else {
      delete next.sameDayBypassByUserId[uid];
    }
    return next;
  }

  return next;
}

export function formatStaleCustomerShortLabel(customer = {}) {
  const code = String(customer?.customerCode || customer?.customer_code || "").trim();
  const name = String(customer?.customerName || customer?.customer_name || "").trim();
  if (code && name) return `${code} — ${name}`;
  return code || name || "-";
}

export function formatStaleCustomerBlockError({
  remainingCount = 0,
  staleCustomers = [],
  language = "en",
} = {}) {
  const list = Array.isArray(staleCustomers) ? staleCustomers : [];
  const count = Math.max(Number(remainingCount || 0) || 0, list.length);
  const preview = list.slice(0, 5).map(formatStaleCustomerShortLabel).join(", ");
  const more = list.length > 5 ? (language === "ar" ? ` و+${list.length - 5} آخرين` : ` (+${list.length - 5} more)`) : "";

  if (language === "ar") {
    const base = `لا يمكنك إرسال الطلب الآن — يمكنك الحفظ كمسودة فقط حتى تزور عملاءك المتأخرين (${count}) بزيارة GPS قريبة (≤ 500 م).`;
    return preview ? `${base} العملاء المطلوب زيارتهم: ${preview}${more}.` : base;
  }

  const base = `You cannot submit this order yet — you can only Save Draft until you visit your ${count} stale overdue customer${count === 1 ? "" : "s"} with a near GPS visit (≤ 500 m).`;
  return preview ? `${base} Visit first: ${preview}${more}.` : base;
}

export function buildMorningStaleVisitNoticeCopy({
  remainingCount = 0,
  staleCustomers = [],
  language = "en",
} = {}) {
  const list = Array.isArray(staleCustomers) ? staleCustomers : [];
  const count = Math.max(Number(remainingCount || 0) || 0, list.length);
  if (language === "ar") {
    return {
      title: `قم بزيارة ${count} عملاء متأخرين أولاً اليوم`,
      subtitle: "يجب إتمام زيارة قريبة (GPS ≤ 500 م) لهؤلاء العملاء عبر التحصيلات أو زيارة بدون طلب قبل إرسال أي طلب اليوم. حتى إتمام الزيارات، يمكنك حفظ الطلبات كمسودة فقط ولن يتم إرسالها كطلبات نهائية.",
      banner: `إرسال الطلبات محظور: لديك ${count} عميل متأخر يجب زيارته أولاً اليوم (يمكنك حفظ المسودة فقط) — اضغط لعرض القائمة`,
      okButton: "فهمت، سأزورهم أولاً",
    };
  }
  return {
    title: `Visit ${count} stale overdue customer${count === 1 ? "" : "s"} first today`,
    subtitle: "You must visit these customers first (near GPS ≤ 500 m via Payment Collections or Visit Without Order) in order to submit orders today. Until you finish visiting them, your orders can only be saved as Draft.",
    banner: `Order submit blocked: ${count} stale customer${count === 1 ? "" : "s"} to visit first today (Draft only) — Tap to view list`,
    okButton: "I understand",
  };
}

export function notifyStaleOrderSubmitBlockRefresh() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STALE_ORDER_SUBMIT_BLOCK_REFRESH_EVENT));
}

export function readCachedStaleOrderBlockStatus(userId, todayKsa = getKsaDateString()) {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${CACHE_STORAGE_PREFIX}${normalizeUserId(userId)}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const today = normalizeKsaDate(todayKsa) || getKsaDateString();
    if (normalizeKsaDate(parsed.date) !== today) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedStaleOrderBlockStatus(userId, status) {
  if (typeof window === "undefined" || !userId || !status) return;
  try {
    window.localStorage.setItem(
      `${CACHE_STORAGE_PREFIX}${normalizeUserId(userId)}`,
      JSON.stringify({
        ...status,
        cachedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // Ignore storage quota / private-browsing failures.
  }
}

export function hasShownMorningStalePopupToday(userId, todayKsa = getKsaDateString()) {
  if (typeof window === "undefined" || !userId) return false;
  try {
    const today = normalizeKsaDate(todayKsa) || getKsaDateString();
    return window.localStorage.getItem(`${MORNING_POPUP_STORAGE_PREFIX}${normalizeUserId(userId)}`) === today;
  } catch {
    return false;
  }
}

export function markMorningStalePopupShownToday(userId, todayKsa = getKsaDateString()) {
  if (typeof window === "undefined" || !userId) return;
  try {
    const today = normalizeKsaDate(todayKsa) || getKsaDateString();
    window.localStorage.setItem(`${MORNING_POPUP_STORAGE_PREFIX}${normalizeUserId(userId)}`, today);
  } catch {
    // Ignore storage failures.
  }
}
