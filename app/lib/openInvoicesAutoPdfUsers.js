import { normalizeAccessRole } from "./moduleAccess.js";
import {
  collectSalesmanIdentities,
  comparableSalesmanIdentity,
} from "./staleOverdueExcludedSalesmen.js";

/** Building-material salesmen who get the open-invoices PDF with Excel. */
export const OPEN_INVOICES_AUTO_PDF_SALESMAN_IDENTITIES = new Set([
  "ZIA",
  "ASRAR",
  "ASRAR AHMED",
  "ASHRAR",
  "ASHRAR AHMED",
]);

const OPEN_INVOICES_AUTO_PDF_FIRST_TOKENS = new Set(["ZIA", "ASRAR", "ASHRAR"]);

/** Malik (and spelling variants) always get the same dual Excel + open-invoices PDF. */
export const OPEN_INVOICES_AUTO_PDF_PERSON_IDENTITIES = new Set([
  "MALIK",
]);

export const OPEN_INVOICES_AUTO_PDF_EMAILS = new Set([
  "malik@pinasz.com",
]);

function isOpenInvoicesAutoPdfSalesman(profile = {}) {
  const identities = collectSalesmanIdentities({
    salesman_code: profile.salesmanCode || profile.salesman_code,
    salesman_name: profile.salesmanName || profile.salesman_name,
    userName: profile.userName || profile.name,
  });
  for (const identity of identities) {
    if (OPEN_INVOICES_AUTO_PDF_SALESMAN_IDENTITIES.has(identity)) return true;
    const tokens = identity.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && OPEN_INVOICES_AUTO_PDF_FIRST_TOKENS.has(tokens[0])) {
      return true;
    }
  }
  return false;
}

function isOpenInvoicesAutoPdfPerson(profile = {}) {
  const email = String(profile.email || "").trim().toLowerCase();
  if (email && OPEN_INVOICES_AUTO_PDF_EMAILS.has(email)) return true;

  const identities = [
    comparableSalesmanIdentity(profile.salesmanName || profile.salesman_name),
    comparableSalesmanIdentity(profile.userName || profile.name),
    comparableSalesmanIdentity(profile.salesmanCode || profile.salesman_code),
  ].filter(Boolean);

  return identities.some((identity) => OPEN_INVOICES_AUTO_PDF_PERSON_IDENTITIES.has(identity));
}

/**
 * Asrar / Zia (BM books), Malik, and admin get Excel + open-invoices PDF together.
 * Full Balance Confirmation PDF stays available to everyone separately.
 */
export function canAutoExportOpenInvoicesPdf(profile = {}) {
  const role = normalizeAccessRole(profile.role);
  if (role === "admin") return true;
  if (isOpenInvoicesAutoPdfPerson(profile)) return true;
  if (isOpenInvoicesAutoPdfSalesman(profile)) return true;
  return false;
}
