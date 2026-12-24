import {
  applySalesmanSpellingAliases,
  applySalesmanSpellingAliasesToUpper,
} from "./salesmanSpellingAliases.js";
import { explicitReportSalesmanCodeAliases } from "./salesmanReportIdentity.js";

export const MUTUAL_SALESMAN_GROUPS = [["JUNAID", "PARVEZ", "SOYEB"]];

// One-way: the viewer can see the source salesman's customers, not the reverse.
export const SHARED_CUSTOMER_BOOKS = [
  {
    source: ["AHMED NABIL", "AHMED.NABIL"],
    viewers: [
      "ABDALLA",
      "ABADALLA",
      "ABDALLA ANTHANATH",
      "ABADALLA ANTHANATH",
      "ABDALLA.ANTHANATH",
      "ABADALLA.ANTHANATH",
    ],
  },
  // One-way: Moinudin Khaja and Junaid see Mohammed Mubeen's customers on
  // My Day, Collection, Visit without order, and New order (via sales-scope).
  // Moinuddin (double-d upload spelling) is the same person as Moinudin.
  {
    source: [
      "MOHAMMED MUBEEN",
      "MOHAMMAD MUBEEN",
      "MOHAMMED.MUBEEN",
      "MOHAMMAD.MUBEEN",
      "MUBEEN",
    ],
    viewers: [
      "MOINUDIN",
      "MOINUDDIN",
      "MOINUDIN KHAJA",
      "MOINUDDIN KHAJA",
      "MOINUDIN.KHAJA",
      "MOINUDDIN.KHAJA",
      "JUNAID",
    ],
  },
];

export function normalizeSalesmanName(value) {
  return applySalesmanSpellingAliasesToUpper(String(value || "").trim()).replace(/\s+/g, " ");
}

export function normalizeSalesmanCode(value) {
  return applySalesmanSpellingAliasesToUpper(String(value || "").trim());
}

export function isSoyebProfile(profile) {
  const tokens = new Set([
    ...comparableSalesmanName(profile?.salesman_name).split(/\s+/).filter(Boolean),
    ...comparableSalesmanName(profile?.salesman_code).split(/\s+/).filter(Boolean),
  ]);
  return tokens.has("SOYEB");
}

function comparableSalesmanName(value) {
  return applySalesmanSpellingAliases(
    normalizeSalesmanName(value).replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim(),
  );
}

function looseSalesmanName(value) {
  return comparableSalesmanName(value)
    .replace(/[^A-Z]/g, "")
    .replace(/[AEIOU]/g, "")
    .replace(/(.)\1+/g, "$1");
}

function profileGroupKeys(profile) {
  const name = normalizeSalesmanName(profile?.salesman_name);
  const code = normalizeSalesmanCode(profile?.salesman_code);
  const firstName = name.split(/[\s(]/)[0] || "";
  const parenthetical = String(profile?.salesman_name || "").match(/\(([^)]+)\)/);
  const alias = parenthetical ? normalizeSalesmanCode(parenthetical[1]) : "";

  return [...new Set([name, code, firstName, alias].filter(Boolean))];
}

function nameTokens(value) {
  const comparable = comparableSalesmanName(value);
  if (!comparable) return [];

  return [...new Set(
    comparable
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3),
  )];
}

function matchesMutualGroup(profile, group) {
  const keys = [
    ...profileGroupKeys(profile),
    ...nameTokens(profile?.salesman_name),
    ...nameTokens(profile?.salesman_code),
  ];
  return keys.some((key) => group.includes(key));
}

function normalizeShareIdentity(value) {
  return normalizeSalesmanName(value).replace(/[._-]+/g, " ").trim();
}

function profileShareIdentities(profile) {
  const emailLocal = String(profile?.email || "").trim().toLowerCase().split("@")[0] || "";
  return [...new Set([
    ...profileGroupKeys(profile),
    normalizeShareIdentity(profile?.salesman_code),
    normalizeShareIdentity(profile?.salesman_name),
    normalizeShareIdentity(emailLocal),
    normalizeSalesmanCode(emailLocal),
  ].map(normalizeShareIdentity).filter(Boolean))];
}

export function matchesShareIdentities(profile, identities) {
  const wanted = new Set((identities || []).map(normalizeShareIdentity).filter(Boolean));
  if (wanted.size === 0) return false;
  return profileShareIdentities(profile).some((key) => wanted.has(key));
}

export function resolveSharedBookProfilesFromRows(allProfiles, currentProfile, shareRows) {
  const viewerId = String(currentProfile?.id || "").trim();
  if (!viewerId) return [];

  const byId = new Map((allProfiles || []).map((profile) => [String(profile?.id || ""), profile]));
  const shared = [];
  const seen = new Set();

  (shareRows || []).forEach((row) => {
    if (String(row?.viewer_salesman_id || "") !== viewerId) return;
    if (row?.is_active === false) return;
    const sourceId = String(row?.source_salesman_id || "");
    if (!sourceId || seen.has(sourceId)) return;
    const source = byId.get(sourceId);
    if (!source) return;
    seen.add(sourceId);
    shared.push(source);
  });

  return shared;
}

export function resolveSharedBookProfiles(allProfiles, currentProfile, books = SHARED_CUSTOMER_BOOKS) {
  const shared = [];
  const seenIds = new Set();

  (books || []).forEach((book) => {
    if (!matchesShareIdentities(currentProfile, book.viewers)) return;

    (allProfiles || []).forEach((profile) => {
      if (!matchesShareIdentities(profile, book.source)) return;
      if (profile?.id) {
        if (seenIds.has(profile.id)) return;
        seenIds.add(profile.id);
      }
      shared.push(profile);
    });
  });

  return shared;
}

function resolveConfiguredSharedBookProfiles(allProfiles, currentProfile, options = {}) {
  const { shareRows = null, sharedProfiles = null } = options;
  if (Array.isArray(sharedProfiles)) return sharedProfiles;
  if (shareRows != null) {
    return resolveSharedBookProfilesFromRows(allProfiles, currentProfile, shareRows);
  }
  return resolveSharedBookProfiles(allProfiles, currentProfile);
}

export function salesmanScopeIdentities(profile) {
  return [...new Set(profileGroupKeys(profile))];
}

/**
 * Identities safe for customer/sales search.
 * A bare first name is omitted unless it is the person's whole code or name,
 * so "AHMED" cannot pull every other Ahmed's book.
 */
export function salesmanScopeSearchIdentities(profile) {
  const name = normalizeSalesmanName(profile?.salesman_name);
  const code = normalizeSalesmanCode(profile?.salesman_code);
  const firstName = name.split(/[\s(]/)[0] || "";
  const parenthetical = String(profile?.salesman_name || "").match(/\(([^)]+)\)/);
  const alias = parenthetical ? normalizeSalesmanCode(parenthetical[1]) : "";
  const strippedCode = normalizeSalesmanCode(stripSalesmanStaffCodePrefix(code));
  const strippedName = normalizeSalesmanName(stripSalesmanStaffCodePrefix(profile?.salesman_name));
  const firstNameIsWholeIdentity = Boolean(firstName) && (firstName === name || firstName === code);
  const reportAliases = [
    ...explicitReportSalesmanCodeAliases(code),
    ...explicitReportSalesmanCodeAliases(name),
  ];

  return [...new Set([
    name,
    code,
    alias,
    strippedCode,
    strippedName,
    firstNameIsWholeIdentity ? firstName : "",
    ...reportAliases,
  ].filter(Boolean))];
}

/**
 * Self identity tokens from Auth metadata / email for sales-scope unions.
 * Do NOT include head_salesman_* — that is the boss, not a visible salesman for BI/customer scope.
 * Product promoters still see their head via the members branch that resolves peers under the head.
 */
export function authSalesmanCodeCandidates(authUser) {
  const metadata = authUser?.user_metadata || authUser?.app_metadata || {};
  const rawEmail = String(authUser?.email || "").trim().toLowerCase();
  const localPart = rawEmail.includes("@") ? rawEmail.split("@")[0] : rawEmail;

  return [...new Set([
    normalizeSalesmanCode(metadata.salesman_code),
    normalizeSalesmanName(metadata.salesman_name),
    normalizeSalesmanCode(localPart),
    normalizeSalesmanCode(localPart.replace(/[._-]+/g, " ")),
    normalizeSalesmanCode(localPart.replace(/[._-]+/g, "")),
  ].filter(Boolean))];
}

const MIN_EMAIL_SCOPE_TOKEN_LENGTH = 4;

function normalizeLooseScopeToken(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

/**
 * Email-local-part → profile identity match for sales-scope unions.
 * Requires a long enough token and exact/prefix identity — never short
 * substring includes (e.g. "M" / "ALI" matching half the roster).
 */
export function emailLocalPartMatchesProfileIdentity(localPart, profile) {
  const localToken = normalizeLooseScopeToken(localPart);
  if (localToken.length < MIN_EMAIL_SCOPE_TOKEN_LENGTH) return false;

  const nameToken = normalizeLooseScopeToken(profile?.salesman_name);
  const codeToken = normalizeLooseScopeToken(profile?.salesman_code);
  const candidates = [nameToken, codeToken].filter((token) => token.length >= MIN_EMAIL_SCOPE_TOKEN_LENGTH);

  return candidates.some((token) => (
    token === localToken
    || token.startsWith(localToken)
    || localToken.startsWith(token)
  ));
}

/**
 * Extra salesman identities from Auth email when it clearly names a profile.
 * Used by sales-scope builders; keep strict so peers do not inherit each other.
 */
export function fuzzyMatchedProfileCodes(allProfiles, authUser) {
  const rawEmail = String(authUser?.email || "").trim().toLowerCase();
  const localPart = rawEmail.includes("@") ? rawEmail.split("@")[0] : rawEmail;
  if (!localPart) return [];

  return (allProfiles || [])
    .filter((profile) => emailLocalPartMatchesProfileIdentity(localPart, profile))
    .flatMap((profile) => salesmanScopeSearchIdentities(profile));
}

export function resolveMutualGroupProfiles(allProfiles, currentProfile) {
  const matchedGroup = MUTUAL_SALESMAN_GROUPS.find((group) => matchesMutualGroup(currentProfile, group));
  if (!matchedGroup) return [];

  return (allProfiles || []).filter((profile) => matchesMutualGroup(profile, matchedGroup));
}

export function mergeMutualGroupProfiles(members, allProfiles, currentProfile, options = {}) {
  const merged = [...(members || [])];
  const seenIds = new Set(merged.map((row) => row?.id).filter(Boolean));

  [
    ...resolveMutualGroupProfiles(allProfiles, currentProfile),
    ...resolveConfiguredSharedBookProfiles(allProfiles, currentProfile, options),
  ].forEach((profile) => {
    if (profile?.id && seenIds.has(profile.id)) return;
    if (profile?.id) seenIds.add(profile.id);
    merged.push(profile);
  });

  return merged;
}

export function resolveMutualGroupCodes(allProfiles, currentProfile) {
  return [...new Set(
    resolveMutualGroupProfiles(allProfiles, currentProfile)
      .map((profile) => normalizeSalesmanCode(profile.salesman_code))
      .filter(Boolean),
  )];
}

export function expandMutualGroupScopeIdentities(allProfiles, currentProfile, options = {}) {
  return [...new Set(
    [
      ...resolveMutualGroupProfiles(allProfiles, currentProfile),
      ...resolveConfiguredSharedBookProfiles(allProfiles, currentProfile, options),
    ].flatMap((profile) => salesmanScopeSearchIdentities(profile)),
  )];
}

/** Drop leading staff/payroll codes such as ST107 / SM003 / CL012 before name matching. */
export function stripSalesmanStaffCodePrefix(value) {
  return String(value || "")
    .trim()
    .replace(/^(ST|SM|CL|IV|PP|MG|AD|RU)\d+\b[\s._-]*/i, "")
    .trim();
}

export function buildSalesmanScopeMatchers(scopeProfiles) {
  const codes = new Set();
  const comparableNames = new Set();
  const looseNames = new Set();
  const tokens = new Set();
  const lastNames = new Set();

  (scopeProfiles || []).forEach((profile) => {
    const code = normalizeSalesmanCode(profile?.salesman_code);
    if (code) {
      codes.add(code);
      tokens.add(code);
      const strippedCode = normalizeSalesmanCode(stripSalesmanStaffCodePrefix(code));
      if (strippedCode) {
        codes.add(strippedCode);
        tokens.add(strippedCode);
      }
    }

    const name = normalizeSalesmanName(profile?.salesman_name);
    if (name) {
      comparableNames.add(name);
      comparableNames.add(comparableSalesmanName(profile?.salesman_name));
      const loose = looseSalesmanName(profile?.salesman_name);
      if (loose) looseNames.add(loose);
      const strippedName = stripSalesmanStaffCodePrefix(profile?.salesman_name);
      if (strippedName) {
        comparableNames.add(comparableSalesmanName(strippedName));
      }
      const nameParts = nameTokens(profile?.salesman_name);
      const lastName = nameParts[nameParts.length - 1];
      if (lastName) lastNames.add(lastName);
    }

    salesmanScopeSearchIdentities(profile).forEach((key) => {
      const normalizedKey = normalizeSalesmanCode(key);
      if (normalizedKey) codes.add(normalizedKey);
      if (/^[A-Z0-9]+$/.test(key)) {
        tokens.add(key);
      } else {
        comparableNames.add(key);
        comparableNames.add(comparableSalesmanName(key));
        const looseKey = looseSalesmanName(key);
        if (looseKey) looseNames.add(looseKey);
      }
    });
  });

  return { codes, comparableNames, looseNames, tokens, lastNames };
}

/** Build matchers when only salesman codes are known (no profile rows). */
export function buildSalesmanScopeMatchersFromCodes(codes) {
  return buildSalesmanScopeMatchers(
    [...new Set((codes || []).map((code) => String(code || "").trim()).filter(Boolean))]
      .map((code) => ({ salesman_code: code, salesman_name: code })),
  );
}

export function salesmanValueMatchesScope(value, matchers) {
  const raw = String(value || "").trim();
  if (!raw || !matchers) return false;

  const candidates = [...new Set([
    raw,
    stripSalesmanStaffCodePrefix(raw),
  ].filter(Boolean))];

  for (const candidate of candidates) {
    const code = normalizeSalesmanCode(candidate);
    if (code && matchers.codes.has(code)) return true;

    const comparable = comparableSalesmanName(candidate);
    if (comparable && matchers.comparableNames.has(comparable)) return true;

    const loose = looseSalesmanName(candidate);
    if (loose && matchers.looseNames.has(loose)) return true;

    if (code && matchers.tokens.has(code)) return true;

    // "NABIL" may abbreviate "AHMED NABIL". A shared first name such as
    // "AHMED" must not match "AHMED HADIA".
    const candidateTokens = nameTokens(candidate);
    if (
      candidateTokens.length === 1
      && matchers.lastNames instanceof Set
      && matchers.lastNames.has(candidateTokens[0])
    ) {
      return true;
    }
  }

  return false;
}
