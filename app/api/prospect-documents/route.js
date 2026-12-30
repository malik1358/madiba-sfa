import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";
import {
  canAccessProspectRecord,
  findProspectByOfflineId,
  resolveProspectCustomerCode,
} from "../../lib/prospects.js";
import {
  MAX_PROSPECT_DOCUMENT_BYTES,
  buildProspectDocumentRow,
  normalizeProspectDocumentType,
  prospectDocumentSubmissionId,
  toClientProspectDocument,
} from "../../lib/prospectDocuments.js";
import { resolveUploadContentType } from "../../lib/collectionUploadFile.js";
import { ensureAttachmentBucket } from "../../lib/storage/attachmentStorage.js";
import { ATTACHMENT_BUCKETS, ATTACHMENT_CATEGORIES, bucketRelativePath } from "../../lib/storage/attachmentKeys.js";
import {
  ATTACHMENT_ENTITY_TYPES,
  isMissingAttachmentSchemaError,
  linkAttachmentsToEntity,
  storeAttachment,
} from "../../lib/storage/attachmentRecords.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DOCUMENT_SELECT = "id,prospect_id,document_type,file_path,original_file_name,created_at,uploaded_by_salesman_code,extracted_json";
// The photo and the prospect leave the phone together, so the prospect can land a moment later.
const PROSPECT_LOOKUP_ATTEMPTS = 4;
const PROSPECT_LOOKUP_DELAY_MS = 1500;

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function jsonError(error) {
  return NextResponse.json(
    { success: false, error: error?.message || "Unable to process prospect documents." },
    { status: Number(error?.status) || 500 },
  );
}

async function resolveRequest(request) {
  if (!supabaseUrl || !serviceKey) throw httpError("Server configuration is incomplete.", 500);
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) throw httpError("Not authenticated", 401);
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error } = await admin.auth.getUser(authHeader.replace("Bearer ", ""));
  if (error || !user) throw httpError("Invalid login session", 401);
  const scope = await resolveSalesScopeForUserId(admin, user.id);
  return { admin, user, scope };
}

async function loadProspectById(admin, prospectId) {
  const id = Number(prospectId);
  if (!Number.isFinite(id) || id <= 0) return null;
  let { data, error } = await admin
    .from("prospects")
    .select("id,salesman_code,created_by,converted_customer_code")
    .eq("id", id)
    .maybeSingle();
  if (error && /created_by/i.test(String(error.message || ""))) {
    ({ data, error } = await admin
      .from("prospects")
      .select("id,salesman_code,converted_customer_code")
      .eq("id", id)
      .maybeSingle());
  }
  if (error) throw error;
  return data || null;
}

async function requireProspect({ admin, user, scope }, { prospectId = "", offlineId = "", wait = false }) {
  let prospect = await loadProspectById(admin, prospectId);
  for (let attempt = 1; !prospect && offlineId; attempt += 1) {
    const match = await findProspectByOfflineId(admin, offlineId);
    if (match?.id) prospect = await loadProspectById(admin, match.id);
    if (prospect || !wait || attempt >= PROSPECT_LOOKUP_ATTEMPTS) break;
    await new Promise((resolve) => setTimeout(resolve, PROSPECT_LOOKUP_DELAY_MS));
  }
  if (!prospect) throw httpError("Prospect not found.", 404);
  if (!canAccessProspectRecord(scope, prospect, user.id)) {
    throw httpError("You do not have access to this prospect.", 403);
  }
  return prospect;
}

async function loadDocuments(admin, prospectId) {
  let { data, error } = await admin
    .from("customer_documents")
    .select(`${DOCUMENT_SELECT},attachment_id`)
    .eq("prospect_id", prospectId)
    .order("id", { ascending: true });
  if (error && isMissingAttachmentSchemaError(error)) {
    ({ data, error } = await admin
      .from("customer_documents")
      .select(DOCUMENT_SELECT)
      .eq("prospect_id", prospectId)
      .order("id", { ascending: true }));
  }
  if (error) throw error;
  return data || [];
}

function findSubmission(documents, submissionId) {
  if (!submissionId) return null;
  return documents.find((row) => prospectDocumentSubmissionId(row) === submissionId) || null;
}

export async function GET(request) {
  try {
    const context = await resolveRequest(request);
    const url = new URL(request.url);
    const prospect = await requireProspect(context, {
      prospectId: url.searchParams.get("prospectId"),
      offlineId: String(url.searchParams.get("offlineId") || "").trim(),
    });
    const documents = await loadDocuments(context.admin, prospect.id);
    return NextResponse.json({ success: true, documents: documents.map(toClientProspectDocument) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request) {
  try {
    const context = await resolveRequest(request);
    const { admin, user, scope } = context;
    const formData = await request.formData();
    const documentType = normalizeProspectDocumentType(formData.get("documentType"));
    const submissionId = String(formData.get("submissionId") || "").trim().slice(0, 80);
    const file = formData.get("file");
    if (!documentType) throw httpError("Select a document type.", 400);
    if (!file || typeof file === "string" || !file.size) throw httpError("Choose a PDF or image file.", 400);
    if (file.size > MAX_PROSPECT_DOCUMENT_BYTES) throw httpError("The file is too large. Use a file under 4 MB.", 413);

    const prospect = await requireProspect(context, {
      prospectId: formData.get("prospectId"),
      offlineId: String(formData.get("offlineId") || "").trim(),
      wait: true,
    });
    const duplicate = findSubmission(await loadDocuments(admin, prospect.id), submissionId);
    if (duplicate) return NextResponse.json({ success: true, document: toClientProspectDocument(duplicate) });

    const buffer = Buffer.from(await file.arrayBuffer());
    const contentType = resolveUploadContentType(
      { name: file.name, type: String(file.type || "").toLowerCase() },
      buffer.subarray(0, 16),
    );
    if (contentType !== "application/pdf" && !String(contentType).startsWith("image/")) {
      throw httpError("Choose a PDF or image file.", 400);
    }

    await ensureAttachmentBucket(admin, ATTACHMENT_BUCKETS.customerDocuments);
    const prospectCode = resolveProspectCustomerCode(prospect.id);
    const { stored, attachmentId } = await storeAttachment(admin, {
      category: ATTACHMENT_CATEGORIES.customerDocument,
      keyInput: { customerCode: prospectCode, documentType, fileName: file.name || "document.jpg" },
      body: buffer,
      contentType,
      originalFileName: file.name || "",
      customerCode: prospectCode,
      uploadedBy: user.id,
    });

    const row = buildProspectDocumentRow({
      prospect,
      documentType,
      filePath: bucketRelativePath(stored.key, ATTACHMENT_BUCKETS.customerDocuments),
      fileName: file.name,
      salesmanCode: scope.currentSalesmanCode,
      submissionId,
    });
    let { data: inserted, error } = await admin
      .from("customer_documents")
      .insert({ ...row, ...(attachmentId ? { attachment_id: attachmentId } : {}) })
      .select(attachmentId ? `${DOCUMENT_SELECT},attachment_id` : DOCUMENT_SELECT)
      .single();
    if (error && attachmentId && isMissingAttachmentSchemaError(error)) {
      ({ data: inserted, error } = await admin
        .from("customer_documents")
        .insert(row)
        .select(DOCUMENT_SELECT)
        .single());
    }
    if (error) throw error;

    // Two overlapping sync runs can post the same photo. The first row wins.
    const first = findSubmission(await loadDocuments(admin, prospect.id), submissionId);
    if (first && first.id !== inserted.id) {
      await admin.from("customer_documents").delete().eq("id", inserted.id);
      return NextResponse.json({ success: true, document: toClientProspectDocument(first) });
    }
    if (attachmentId && inserted.attachment_id === attachmentId) {
      await linkAttachmentsToEntity(admin, [attachmentId], {
        entityType: ATTACHMENT_ENTITY_TYPES.customerDocument,
        entityId: inserted.id,
      });
    }
    return NextResponse.json({ success: true, document: toClientProspectDocument(inserted) });
  } catch (error) {
    return jsonError(error);
  }
}
