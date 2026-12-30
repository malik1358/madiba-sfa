import { PENDING_REVIEW_LINK_STATUS } from "./customerDocumentParse.js";
import { extractOfflineIdFromRemarks } from "./prospects.js";

export const PROSPECT_DOCUMENT_TYPES = [
  { id: "CR", label: { en: "Commercial Registration (CR)", ar: "السجل التجاري" } },
  { id: "VAT", label: { en: "VAT certificate", ar: "شهادة ضريبة القيمة المضافة" } },
  { id: "ID", label: { en: "ID", ar: "الهوية" } },
  { id: "CREDIT_APPLICATION", label: { en: "Credit application", ar: "طلب تسهيلات ائتمانية" } },
  { id: "OTHER", label: { en: "Other", ar: "أخرى" } },
];

/** Vercel rejects request bodies above about 4.5 MB, form fields included. */
export const MAX_PROSPECT_DOCUMENT_BYTES = 4 * 1024 * 1024;

export function normalizeProspectDocumentType(value) {
  const type = String(value || "").trim().toUpperCase();
  return PROSPECT_DOCUMENT_TYPES.some((entry) => entry.id === type) ? type : "";
}

export function prospectDocumentLabel(type, language = "en") {
  const entry = PROSPECT_DOCUMENT_TYPES.find((row) => row.id === type);
  return entry ? (entry.label[language] || entry.label.en) : String(type || "");
}

export function prospectDocumentSubmissionId(row) {
  return String(row?.extracted_json?.submissionId || "").trim();
}

/**
 * The office has not checked this file, so `needsReview` keeps it out of CR/VAT
 * matching and credit approval (see latestDocumentByType).
 */
export function buildProspectDocumentRow({ prospect, documentType, filePath, fileName = "", salesmanCode = "", submissionId = "" }) {
  return {
    prospect_id: prospect.id,
    customer_code: String(prospect.converted_customer_code || "").trim() || null,
    document_type: documentType,
    file_path: filePath,
    original_file_name: String(fileName || "").trim() || null,
    uploaded_by_salesman_code: String(salesmanCode || "").trim() || null,
    extracted_json: { needsReview: true, source: "new_customer", ...(submissionId ? { submissionId } : {}) },
    link_status: PENDING_REVIEW_LINK_STATUS,
    link_message: "Sent by the salesman from New Customer. Not checked yet.",
  };
}

/** Storage paths never leave the server. */
export function toClientProspectDocument(row) {
  return {
    id: row.id,
    document_type: row.document_type,
    file_name: row.original_file_name || String(row.file_path || "").split("/").pop() || "",
    created_at: row.created_at || "",
    attachment_id: row.attachment_id || null,
  };
}

function prospectRowKey(row) {
  return String(row?.offline_id || extractOfflineIdFromRemarks(row?.remarks) || row?.id || "").trim();
}

/**
 * Prospect list on New Customer. The saved record wins over the phone's copy, which has
 * no id. A follow-up still waiting on the phone stays visible until the server has one.
 */
export function mergeProspectRows(localRows = [], serverRows = []) {
  const localByKey = new Map((localRows || []).map((row) => [prospectRowKey(row), row]).filter(([key]) => key));
  const saved = [];
  const seen = new Set();
  for (const row of serverRows || []) {
    const key = prospectRowKey(row);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const local = localByKey.get(key);
    const followUpWaiting = local?.status === "FOLLOW_UP" && String(row.status || "NEW").toUpperCase() === "NEW";
    saved.push({
      ...local,
      ...row,
      ...(followUpWaiting ? { status: local.status, follow_up_date: local.follow_up_date } : {}),
    });
  }
  const waiting = [...localByKey].filter(([key]) => !seen.has(key)).map(([, row]) => row);
  return [...waiting, ...saved];
}
