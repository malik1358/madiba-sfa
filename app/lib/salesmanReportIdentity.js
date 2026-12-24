import {
  applySalesmanSpellingAliases,
  applySalesmanSpellingAliasesToUpper,
  canonicalizeSalesmanDisplayText,
  expandSalesmanSpellingComparableVariants,
} from "./salesmanSpellingAliases.js";

export const THAMER_REPORT_CODE = "SM002";
export const THAMER_REPORT_NAME = "Thamer";
export const FATIMA_REPORT_CODE = "SM004";
export const FATIMA_REPORT_NAME = "Fatima";

/**
 * One salesman whose sales file writes a name (or old code) in the salesman-code
 * column while the login profile has the canonical SMxxx code.
 * `codes` are the exact `active_sales.salesman_code` values to query (canonical first);
 * `comparables` are uppercase space-separated identities that resolve to the canonical code.
 */
const REPORT_SALESMAN_ALIASES = [
  {
    code: THAMER_REPORT_CODE,
    name: THAMER_REPORT_NAME,
    codes: [THAMER_REPORT_CODE, "THAMER", "THAMER MOHAMMAD AHMED QASEM"],
    comparables: [
      "SM002",
      "THAMER",
      "THAMER SM002",
      "THAMER MOHAMMAD AHMED QASEM",
      "THAMER MOHAMMAD AHMED QASEM SM002",
    ],
  },
  {
    code: FATIMA_REPORT_CODE,
    name: FATIMA_REPORT_NAME,
    codes: [FATIMA_REPORT_CODE, "FATIMA"],
    comparables: ["SM004", "FATIMA", "FATIMA SM004"],
  },
];

const REPORT_ALIAS_BY_COMPARABLE = new Map(
  REPORT_SALESMAN_ALIASES.flatMap((entry) => entry.comparables.map((value) => [value, entry])),
);
const REPORT_ALIAS_BY_CODE = new Map(REPORT_SALESMAN_ALIASES.map((entry) => [entry.code, entry]));

function comparableIdentity(value) {
  return applySalesmanSpellingAliases(
    String(value || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function reportAliasFor(value) {
  return REPORT_ALIAS_BY_COMPARABLE.get(comparableIdentity(value)) || null;
}

export function normalizeReportSalesmanCode(value) {
  const comparable = comparableIdentity(value);
  if (!comparable) return "";
  const alias = REPORT_ALIAS_BY_COMPARABLE.get(comparable);
  if (alias) return alias.code;
  return applySalesmanSpellingAliasesToUpper(String(value).trim()).replace(/\s+/g, " ");
}

export function reportSalesmanCodeAliases(value) {
  const code = normalizeReportSalesmanCode(value);
  if (!code) return [];
  const alias = REPORT_ALIAS_BY_CODE.get(code);
  if (alias) return [...alias.codes];
  return expandSalesmanSpellingComparableVariants(comparableIdentity(code));
}

/**
 * Explicit alias codes for a salesman whose Tally/sales files write a full name
 * or legacy code while the login profile uses a canonical SMxxx code. Returns []
 * when no explicit alias exists so callers do not rewrite unrelated names.
 */
export function explicitReportSalesmanCodeAliases(value) {
  const alias = reportAliasFor(value);
  return alias ? [...alias.codes] : [];
}

export function normalizeReportSalesmanName(value) {
  const comparable = comparableIdentity(value);
  if (!comparable) return "";
  const alias = REPORT_ALIAS_BY_COMPARABLE.get(comparable);
  if (alias) return alias.name;
  return canonicalizeSalesmanDisplayText(String(value).trim());
}

export function reportSalesmanLabel(row = {}) {
  const alias = reportAliasFor(row.salesman_code) || reportAliasFor(row.salesman_name);
  if (alias) {
    return `${alias.name} · ${alias.code}`;
  }
  const rawCode = canonicalizeSalesmanDisplayText(String(row.salesman_code || "").trim());
  const rawName = canonicalizeSalesmanDisplayText(String(row.salesman_name || "").trim());
  if (rawName && rawCode && rawName.toUpperCase() !== rawCode.toUpperCase()) {
    return `${rawName} · ${rawCode}`;
  }
  return rawName || rawCode || "Unclassified";
}
