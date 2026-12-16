import { NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  attachComparisonToMeta,
  compareInvoiceBufferWithOrder,
  compareStoredInvoiceWithOrder,
  INVOICE_BUCKET,
} from "../../lib/orderInvoiceComparison.js";
import { attachProspectLinkToMeta, backfillProspectInvoiceLinks } from "../../lib/prospectInvoiceLink.js";
import { ensureAttachmentBucket } from "../../lib/storage/attachmentStorage.js";
import { ATTACHMENT_CATEGORIES, bucketRelativePath } from "../../lib/storage/attachmentKeys.js";
import { ATTACHMENT_ENTITY_TYPES, storeAttachment } from "../../lib/storage/attachmentRecords.js";
import { isProspectCustomerCode } from "../../lib/customerCode.js";
import {
  resolveReportingChainFromAuth,
  resolveSubordinateUserIds,
} from "../../lib/salesHierarchy.js";
import { canManageOrderInvoice, isInvoiceMakerRole } from "../../lib/moduleAccess.js";
import {
  ORDER_STATUS_INVOICE_MADE,
  ORDER_STATUS_PENDING_APPROVAL,
  ORDER_STATUS_PENDING_INVOICE_CREATION,
  ORDER_STATUS_QUOTATION_WAITING_PAYMENT,
  ORDER_STATUS_REJECTED,
  ORDER_REJECTION_REASON_LEGACY_UNINVOICED,
  MAX_ORDER_INVOICE_UPLOAD_BYTES,
  canApprovePendingOrders,
  isPendingForApprovalStatus,
  isPendingForInvoiceCreationStatus,
  isQuotationWaitingPaymentStatus,
  isSubmittedWithoutUploadedInvoice,
  isSupportedInvoiceStatus,
  isValidRejectionReason,
  applyInvoiceStatusHistory,
  metaWithInvoiceMadeStatus,
  shouldAutoMarkInvoiceMade,
  shouldAutoMarkPendingApproval,
  shouldAutoMarkPendingInvoiceCreation,
  shouldAutoRejectLegacyUninvoicedOrder,
  statusForRejectionReason,
} from "../../lib/orderApproval.js";
import {
  buildQuotationInvoiceMeta,
  canMakeOrderQuotation,
  normalizeQuotationWorkingDays,
} from "../../lib/orderQuotation.js";
import { sendInvoiceUploadNotification } from "../../lib/invoiceUploadEmailServer.js";
import { enqueueDeferredTeamEmail } from "../../lib/deferredTeamEmail.js";
import { isWithinTeamEmailWindow } from "../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 90;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const STATUS_INVOICE_MADE = ORDER_STATUS_INVOICE_MADE;
const QUERY_CHUNK = 150;

function chunkList(items, size = QUERY_CHUNK) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function metaKey(orderId) {
  return `order_invoice_meta:${String(orderId || "").trim()}`;
}

function parseJson(value) {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
}

function parseIso(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export async function resolveOrderInvoiceScope(admin, token) {
  return resolveScope(admin, token);
}

async function resolveScope(admin, token) {
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    throw new Error("Invalid login session");
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    throw new Error("Profile not found.");
  }

  const role = String(profile.role || "").toLowerCase();

  const [profilesRes, usersRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name")
      .in("role", ["salesman", "manager", "admin", "report-user", "report_user", "invoice-maker", "invoice_maker"]),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  const authUsers = usersRes.data?.users || [];
  const allProfiles = profilesRes.data || [];
  // Invoice/order visibility matches Old Pending Orders: company-wide roles, or
  // reporting chain only (self + bosses above + subordinates below). Mutual /
  // shared-book peers are not included.
  const hasAllAccess = ["admin", "report-user", "report_user", "manager"].includes(role) || isInvoiceMakerRole(role);
  const subordinateIds = hasAllAccess
    ? new Set()
    : resolveSubordinateUserIds(authUsers, profile, allProfiles);
  const ancestorIds = hasAllAccess
    ? new Set()
    : new Set(
      resolveReportingChainFromAuth({
        actorUserId: profile.id,
        profiles: allProfiles,
        authUsers,
      }).map((entry) => entry.id).filter(Boolean),
    );

  const visibleProfiles = allProfiles.filter((entry) => {
    if (hasAllAccess) return true;
    return entry.id === profile.id
      || subordinateIds.has(entry.id)
      || ancestorIds.has(entry.id);
  });

  return {
    userId: user.id,
    role,
    hasAllAccess,
    pendingOrdersHasAllAccess: hasAllAccess,
    visibleUserIds: [...new Set(visibleProfiles.map((entry) => entry.id).filter(Boolean))],
    visibleSalesmanCodes: [...new Set(
      visibleProfiles.map((entry) => normalizeCode(entry.salesman_code)).filter(Boolean),
    )],
    reportingChainUserIds: hasAllAccess
      ? []
      : [...new Set(visibleProfiles.map((entry) => entry.id).filter(Boolean))],
    reportingChainSalesmanCodes: hasAllAccess
      ? []
      : [...new Set(
        visibleProfiles.map((entry) => normalizeCode(entry.salesman_code)).filter(Boolean),
      )],
  };
}

async function loadOrders(admin, orderIds) {
  const ids = [...new Set((orderIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  if (ids.length === 0) return [];

  const rows = [];
  for (const chunk of chunkList(ids)) {
    const { data, error } = await admin
      .from("sales_orders")
      .select("id,customer_code,created_by,salesman_code")
      .in("id", chunk);

    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

export function canSeeOrder(order, scope) {
  if (scope?.pendingOrdersHasAllAccess || scope?.hasAllAccess) return true;

  const userIds = scope?.reportingChainUserIds || scope?.visibleUserIds || [];
  const salesmanCodes = scope?.reportingChainSalesmanCodes || scope?.visibleSalesmanCodes || [];

  const createdByVisible = userIds.includes(order.created_by);
  const salesmanVisible = salesmanCodes.includes(normalizeCode(order.salesman_code));

  return createdByVisible || salesmanVisible;
}

async function ensureOrderVisible(admin, orderId, scope) {
  const { data: order, error } = await admin
    .from("sales_orders")
    .select("id,customer_code,created_by,salesman_code,created_at")
    .eq("id", orderId)
    .maybeSingle();

  if (error) throw error;
  if (!order) throw new Error("Order not found.");
  if (!canSeeOrder(order, scope)) throw new Error("You do not have access to this order.");

  return order;
}

async function readMetaMap(admin, orderIds) {
  const keys = (orderIds || []).map((id) => metaKey(id));
  if (keys.length === 0) return new Map();

  const map = new Map();
  for (const keyChunk of chunkList(keys)) {
    const { data, error } = await admin
      .from("system_settings")
      .select("setting_key,setting_value")
      .in("setting_key", keyChunk);

    if (error) throw error;

    (data || []).forEach((row) => {
      const payload = parseJson(row.setting_value);
      if (!payload) return;
      const id = String(payload.orderId || "").trim();
      if (!id) return;
      map.set(id, payload);
    });
  }

  return map;
}

async function hydrateMetaWithComparison(admin, meta, { forceCompare = false } = {}) {
  if (!meta?.invoiceFilePath) return meta;
  if (!forceCompare && meta.comparisonCheckedAt) return meta;

  try {
    const comparison = await compareStoredInvoiceWithOrder(admin, meta.orderId, meta);
    const enriched = attachComparisonToMeta(meta, comparison);
    await upsertMeta(admin, enriched);
    return enriched;
  } catch {
    return meta;
  }
}

// Invoice links are signed on demand by /api/attachments/[id]/url after an access check.
function toClientInvoiceMeta(meta) {
  if (!meta || !("invoiceFileUrl" in meta)) return meta;
  const { invoiceFileUrl: _signedUrl, ...rest } = meta;
  return rest;
}

async function upsertMeta(admin, meta, { previousMeta = null, mode = "" } = {}) {
  const withHistory = applyInvoiceStatusHistory(meta, previousMeta, { mode });
  const payload = {
    setting_key: metaKey(withHistory.orderId || meta?.orderId),
    setting_value: JSON.stringify(withHistory),
  };

  const { error } = await admin.from("system_settings").upsert(payload, { onConflict: "setting_key" });
  if (error) throw error;
  return withHistory;
}

/** Persist Invoice made when an upload exists but status was left on a queue label. */
async function ensureInvoiceMadeWhenUploaded(admin, meta, userId = "") {
  if (!shouldAutoMarkInvoiceMade(meta)) return meta;
  const updated = metaWithInvoiceMadeStatus(meta, { userId });
  const saved = await upsertMeta(admin, updated, {
    previousMeta: meta,
    mode: "auto-invoice-made",
  });
  return saved;
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const scope = await resolveScope(admin, authHeader.replace("Bearer ", ""));
    const url = new URL(request.url);
    const singleOrderId = String(url.searchParams.get("orderId") || "").trim();
    const orderIdsCsv = String(url.searchParams.get("orderIds") || "").trim();

    const compare = String(url.searchParams.get("compare") || "").trim() === "1";

    if (singleOrderId) {
      const order = await ensureOrderVisible(admin, singleOrderId, scope);
      const metaMap = await readMetaMap(admin, [singleOrderId]);
      let meta = metaMap.get(singleOrderId) || { orderId: singleOrderId };
      meta = await ensureInvoiceMadeWhenUploaded(admin, meta, scope.userId);
      meta = await hydrateMetaWithComparison(admin, meta, { forceCompare: compare });

      if (compare && isProspectCustomerCode(order.customer_code)) {
        const linked = await attachProspectLinkToMeta(admin, order, meta);
        if (linked.meta !== meta) {
          await upsertMeta(admin, linked.meta);
        }
        meta = linked.meta;
      }

      return NextResponse.json({ success: true, item: toClientInvoiceMeta(meta) });
    }

    const requestedIds = orderIdsCsv
      .split(",")
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .slice(0, 500);

    if (requestedIds.length === 0) {
      return NextResponse.json({ success: true, items: {} });
    }

    const orders = await loadOrders(admin, requestedIds);
    const visibleIds = orders
      .filter((order) => canSeeOrder(order, scope))
      .map((order) => String(order.id || "").trim())
      .filter(Boolean);

    const metaMap = await readMetaMap(admin, visibleIds);
    const items = {};

    // List views only need status metadata. Signed URLs and PDF prospect
    // backfill run on single-order GET / upload so this request stays fast.
    for (const orderId of visibleIds) {
      const existing = metaMap.get(orderId) || { orderId };
      items[orderId] = await ensureInvoiceMadeWhenUploaded(admin, existing, scope.userId);
    }

    return NextResponse.json({ success: true, items });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to load invoice metadata." }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const scope = await resolveScope(admin, authHeader.replace("Bearer ", ""));
    const contentType = request.headers.get("content-type") || "";

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      if (!canManageOrderInvoice(scope.role)) {
        return NextResponse.json({ success: false, error: "Only admin, manager, or invoice maker can upload invoices." }, { status: 403 });
      }

      const form = await request.formData();
      const mode = String(form.get("mode") || "").trim();
      if (mode !== "upload") {
        return NextResponse.json({ success: false, error: "Unsupported action." }, { status: 400 });
      }

      const orderId = String(form.get("orderId") || "").trim();
      if (!orderId) {
        return NextResponse.json({ success: false, error: "Order id is required." }, { status: 400 });
      }

      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ success: false, error: "PDF file is required." }, { status: 400 });
      }

      const mimeType = String(file.type || "").toLowerCase();
      const fileName = String(file.name || "").toLowerCase();
      if (mimeType !== "application/pdf" && !fileName.endsWith(".pdf")) {
        return NextResponse.json({ success: false, error: "Only PDF invoices are allowed." }, { status: 400 });
      }

      if (Number(file.size || 0) > MAX_ORDER_INVOICE_UPLOAD_BYTES) {
        const maxMb = (MAX_ORDER_INVOICE_UPLOAD_BYTES / (1024 * 1024)).toFixed(0);
        return NextResponse.json({
          success: false,
          error: `Invoice PDF is too large. Use a file under ${maxMb} MB.`,
        }, { status: 413 });
      }

      const order = await ensureOrderVisible(admin, orderId, scope);
      await ensureAttachmentBucket(admin, INVOICE_BUCKET);

      const now = new Date();
      const nowIso = now.toISOString();
      const customerCode = normalizeCode(order.customer_code) || "UNKNOWN";

      const arrayBuffer = await file.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_ORDER_INVOICE_UPLOAD_BYTES) {
        const maxMb = (MAX_ORDER_INVOICE_UPLOAD_BYTES / (1024 * 1024)).toFixed(0);
        return NextResponse.json({
          success: false,
          error: `Invoice PDF is too large. Use a file under ${maxMb} MB.`,
        }, { status: 413 });
      }

      const { stored, attachmentId: invoiceAttachmentId } = await storeAttachment(admin, {
        category: ATTACHMENT_CATEGORIES.orderInvoice,
        keyInput: { customerCode, orderId, fileName: file.name || "invoice.pdf", now },
        body: arrayBuffer,
        contentType: "application/pdf",
        originalFileName: file.name || "",
        customerCode,
        entityType: ATTACHMENT_ENTITY_TYPES.salesOrder,
        entityId: orderId,
        uploadedBy: scope.userId,
      });
      const storagePath = bucketRelativePath(stored.key, INVOICE_BUCKET);

      const existingMap = await readMetaMap(admin, [orderId]);
      const { invoiceAttachmentId: _previousAttachmentId, ...existing } = existingMap.get(orderId) || { orderId };

      const orderCreatedAt = parseIso(order.created_at);
      const diffSeconds = orderCreatedAt ? Math.max(0, Math.round((now.getTime() - orderCreatedAt.getTime()) / 1000)) : null;

      const updated = {
        ...existing,
        orderId,
        status: STATUS_INVOICE_MADE,
        invoiceUploadedAt: nowIso,
        invoiceUploadedBy: scope.userId,
        invoiceFilePath: storagePath,
        ...(invoiceAttachmentId ? { invoiceAttachmentId } : {}),
        updatedAt: nowIso,
        statusUpdatedAt: nowIso,
        statusUpdatedBy: scope.userId,
      };

      if (Number.isFinite(diffSeconds)) {
        updated.invoiceBuildSeconds = diffSeconds;
      }

      const savedUpload = await upsertMeta(admin, updated, {
        previousMeta: existing,
        mode: "invoice-upload",
      });

      let enriched = savedUpload;
      let prospectLink = null;
      try {
        const comparison = await compareInvoiceBufferWithOrder(admin, orderId, arrayBuffer);
        enriched = attachComparisonToMeta(savedUpload, comparison);
      } catch {
        // Keep upload successful even if PDF text extraction fails.
      }

      if (isProspectCustomerCode(order.customer_code)) {
        try {
          const linked = await attachProspectLinkToMeta(admin, order, enriched, arrayBuffer);
          enriched = linked.meta;
          prospectLink = linked.prospectLink;
        } catch {
          prospectLink = null;
        }
      }

      if (enriched !== savedUpload) {
        await upsertMeta(admin, enriched, { previousMeta: savedUpload });
      }
      const hydrated = toClientInvoiceMeta(enriched);

      // Email after the HTTP response so SMTP/Resend + order-PDF build cannot
      // time out the upload and surface as browser "Failed to fetch".
      const invoiceBytesForEmail = Buffer.from(arrayBuffer);
      const invoiceFileNameForEmail = file.name || "invoice.pdf";
      const uploaderUserIdForEmail = scope.userId;
      after(async () => {
        try {
          if (!supabaseUrl || !serviceKey) return;
          const mailAdmin = createClient(supabaseUrl, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          if (!isWithinTeamEmailWindow()) {
            await enqueueDeferredTeamEmail(mailAdmin, {
              kind: "invoice_upload",
              orderId,
              uploaderUserId: uploaderUserIdForEmail,
            });
            return;
          }
          await sendInvoiceUploadNotification(mailAdmin, {
            orderId,
            invoiceBuffer: invoiceBytesForEmail,
            invoiceFileName: invoiceFileNameForEmail,
            uploaderUserId: uploaderUserIdForEmail,
            uploadedAtIso: nowIso,
          });
        } catch (error) {
          console.error("[invoice-upload-email]", String(error?.message || error));
        }
      });

      return NextResponse.json({
        success: true,
        item: hydrated,
        prospectLink,
        uploadEmail: { queued: true },
      });
    }

    const body = await request.json();
    const mode = String(body?.mode || "").trim();

    if (mode === "backfill-comparisons") {
      const orderIds = (Array.isArray(body?.orderIds) ? body.orderIds : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .slice(0, 15);

      const orders = await loadOrders(admin, orderIds);
      const visibleOrders = orders.filter((order) => canSeeOrder(order, scope));
      const visibleIds = visibleOrders.map((order) => String(order.id || "").trim()).filter(Boolean);
      const metaMap = await readMetaMap(admin, visibleIds);

      const items = {};
      const prospectLinks = {};

      for (const orderId of visibleIds) {
        const order = visibleOrders.find((entry) => String(entry.id) === orderId);
        const meta = metaMap.get(orderId) || { orderId };
        const compared = await hydrateMetaWithComparison(admin, meta, { forceCompare: true });
        metaMap.set(orderId, compared);

        if (order && isProspectCustomerCode(order.customer_code)) {
          const linked = await attachProspectLinkToMeta(admin, order, compared);
          if (linked.meta !== compared) {
            await upsertMeta(admin, linked.meta);
            metaMap.set(orderId, linked.meta);
          }
          prospectLinks[orderId] = linked.prospectLink;
          items[orderId] = toClientInvoiceMeta(linked.meta);
          continue;
        }

        items[orderId] = toClientInvoiceMeta(compared);
      }

      return NextResponse.json({ success: true, items, prospectLinks });
    }

    if (mode === "backfill-prospect-links") {
      const orderIds = (Array.isArray(body?.orderIds) ? body.orderIds : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .slice(0, 20);

      const orders = await loadOrders(admin, orderIds);
      const visibleOrders = orders.filter((order) => canSeeOrder(order, scope));
      const visibleIds = visibleOrders.map((order) => String(order.id || "").trim()).filter(Boolean);
      const metaMap = await readMetaMap(admin, visibleIds);
      const backfill = await backfillProspectInvoiceLinks(admin, visibleOrders, metaMap, { limit: 20 });

      for (const meta of Object.values(backfill.updatedMeta)) {
        await upsertMeta(admin, meta);
      }

      const items = {};
      for (const orderId of visibleIds) {
        const meta = metaMap.get(orderId) || { orderId };
        items[orderId] = toClientInvoiceMeta(meta);
      }

      return NextResponse.json({
        success: true,
        processed: backfill.processed,
        results: backfill.results,
        items,
      });
    }

    if (mode === "compare") {
      const orderId = String(body?.orderId || "").trim();
      if (!orderId) {
        return NextResponse.json({ success: false, error: "Order id is required." }, { status: 400 });
      }

      const order = await ensureOrderVisible(admin, orderId, scope);
      const metaMap = await readMetaMap(admin, [orderId]);
      const meta = metaMap.get(orderId) || { orderId };
      const compared = await hydrateMetaWithComparison(admin, meta, { forceCompare: true });
      const linked = await attachProspectLinkToMeta(admin, order, compared);
      if (linked.meta !== compared) {
        await upsertMeta(admin, linked.meta);
      }
      const hydrated = toClientInvoiceMeta(linked.meta);
      return NextResponse.json({ success: true, item: hydrated, prospectLink: linked.prospectLink });
    }

    if (![
      "set-status",
      "make-quotation",
      "approve-order",
      "reject-order",
      "mark-pending-approvals",
      "mark-pending-invoice-creation",
      "mark-legacy-uninvoiced-rejected",
    ].includes(mode)) {
      return NextResponse.json({ success: false, error: "Unsupported action." }, { status: 400 });
    }

    if (mode === "mark-legacy-uninvoiced-rejected") {
      if (!canApprovePendingOrders(scope.role) && !canManageOrderInvoice(scope.role)) {
        return NextResponse.json({
          success: false,
          error: "Only admin, manager, or invoice maker can reject legacy uninvoiced orders.",
        }, { status: 403 });
      }

      const requestedIds = Array.isArray(body?.orderIds)
        ? body.orderIds.map((id) => String(id || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(requestedIds)].slice(0, 500);
      if (uniqueIds.length === 0) {
        return NextResponse.json({ success: true, items: {}, marked: 0 });
      }

      const orders = [];
      for (const idChunk of chunkList(uniqueIds, 100)) {
        const { data, error } = await admin
          .from("sales_orders")
          .select("id,status,customer_code,created_by,salesman_code,created_at")
          .in("id", idChunk);
        if (error) throw error;
        orders.push(...(data || []));
      }

      const visibleOrders = [];
      for (const order of orders) {
        try {
          await ensureOrderVisible(admin, order.id, scope);
          visibleOrders.push(order);
        } catch {
          // Skip orders outside the caller's scope.
        }
      }

      const visibleIds = visibleOrders.map((order) => String(order.id));
      const existingMap = await readMetaMap(admin, visibleIds);
      const nowIso = new Date().toISOString();
      const items = {};
      let marked = 0;

      for (const order of visibleOrders) {
        const orderId = String(order.id);
        const existing = existingMap.get(orderId) || { orderId };
        if (!shouldAutoRejectLegacyUninvoicedOrder(order, existing)) {
          items[orderId] = existing;
          continue;
        }

        const updated = {
          ...existing,
          orderId,
          status: ORDER_STATUS_REJECTED,
          rejectionReason: ORDER_REJECTION_REASON_LEGACY_UNINVOICED,
          rejectedAt: nowIso,
          rejectedBy: scope.userId,
          approvedAt: "",
          approvedBy: "",
          updatedAt: nowIso,
          statusUpdatedAt: nowIso,
          statusUpdatedBy: scope.userId,
        };

        const saved = await upsertMeta(admin, updated, {
          previousMeta: existing,
          mode: "auto-reject-legacy",
        });
        items[orderId] = toClientInvoiceMeta(saved);
        marked += 1;
      }

      return NextResponse.json({ success: true, items, marked });
    }

    if (mode === "mark-pending-approvals" || mode === "mark-pending-invoice-creation") {
      if (!canApprovePendingOrders(scope.role) && !canManageOrderInvoice(scope.role)) {
        return NextResponse.json({
          success: false,
          error: "Only admin, manager, or invoice maker can update pending invoice statuses.",
        }, { status: 403 });
      }

      const targetStatus = mode === "mark-pending-approvals"
        ? ORDER_STATUS_PENDING_APPROVAL
        : ORDER_STATUS_PENDING_INVOICE_CREATION;
      const requestedIds = Array.isArray(body?.orderIds)
        ? body.orderIds.map((id) => String(id || "").trim()).filter(Boolean)
        : [];
      const uniqueIds = [...new Set(requestedIds)].slice(0, 500);
      if (uniqueIds.length === 0) {
        return NextResponse.json({ success: true, items: {}, marked: 0 });
      }

      const orders = [];
      for (const idChunk of chunkList(uniqueIds, 100)) {
        const { data, error } = await admin
          .from("sales_orders")
          .select("id,status,customer_code,created_by,salesman_code")
          .in("id", idChunk);
        if (error) throw error;
        orders.push(...(data || []));
      }

      const visibleOrders = [];
      for (const order of orders) {
        try {
          await ensureOrderVisible(admin, order.id, scope);
          visibleOrders.push(order);
        } catch {
          // Skip orders outside the caller's scope.
        }
      }

      const visibleIds = visibleOrders.map((order) => String(order.id));
      const existingMap = await readMetaMap(admin, visibleIds);
      const nowIso = new Date().toISOString();
      const items = {};
      let marked = 0;
      for (const order of visibleOrders) {
        const orderId = String(order.id);
        const existing = existingMap.get(orderId) || { orderId };
        // Caller already curated the id lists. For invoice-creation marks, treat
        // approval as known-not-required so unknown credit state cannot block a
        // deliberate queue update (and cannot invent marks when approval is unknown).
        const shouldMark = mode === "mark-pending-approvals"
          ? shouldAutoMarkPendingApproval({ order, meta: existing, approvalRequired: true })
          : shouldAutoMarkPendingInvoiceCreation({
            order,
            meta: existing,
            approvalRequired: false,
          });

        if (!shouldMark) {
          items[orderId] = existing;
          continue;
        }

        if (mode === "mark-pending-approvals"
          && isPendingForApprovalStatus(existing.status)
          && String(existing.status || "").trim() === ORDER_STATUS_PENDING_APPROVAL) {
          items[orderId] = existing;
          continue;
        }

        if (mode === "mark-pending-invoice-creation"
          && isPendingForInvoiceCreationStatus(existing.status)) {
          items[orderId] = existing;
          continue;
        }

        const updated = {
          ...existing,
          orderId,
          status: targetStatus,
          updatedAt: nowIso,
          statusUpdatedAt: nowIso,
          statusUpdatedBy: scope.userId,
        };

        if (mode === "mark-pending-approvals") {
          updated.rejectionReason = "";
          updated.rejectedAt = "";
          updated.rejectedBy = "";
          updated.approvedAt = "";
          updated.approvedBy = "";
        }

        const saved = await upsertMeta(admin, updated, {
          previousMeta: existing,
          mode,
        });
        items[orderId] = toClientInvoiceMeta(saved);
        marked += 1;
      }

      return NextResponse.json({ success: true, items, marked });
    }

    const orderId = String(body?.orderId || "").trim();
    if (!orderId) {
      return NextResponse.json({ success: false, error: "Order id is required." }, { status: 400 });
    }

    await ensureOrderVisible(admin, orderId, scope);
    const existingMap = await readMetaMap(admin, [orderId]);
    const existing = existingMap.get(orderId) || { orderId };
    const nowIso = new Date().toISOString();

    async function loadLiveOrder() {
      const { data: liveOrder, error } = await admin
        .from("sales_orders")
        .select("id,status")
        .eq("id", orderId)
        .maybeSingle();
      if (error) throw error;
      return liveOrder;
    }

    if (mode === "approve-order") {
      if (!canApprovePendingOrders(scope.role)) {
        return NextResponse.json({ success: false, error: "Only admin or manager can approve orders." }, { status: 403 });
      }
      const liveOrder = await loadLiveOrder();
      if (!isPendingForApprovalStatus(existing.status)
        && !isSubmittedWithoutUploadedInvoice(liveOrder, existing)) {
        return NextResponse.json({
          success: false,
          error: "Order is not pending for approval.",
        }, { status: 400 });
      }

      const updated = {
        ...existing,
        orderId,
        status: ORDER_STATUS_PENDING_INVOICE_CREATION,
        approvedAt: nowIso,
        approvedBy: scope.userId,
        rejectionReason: "",
        rejectedAt: "",
        rejectedBy: "",
        updatedAt: nowIso,
        statusUpdatedAt: nowIso,
        statusUpdatedBy: scope.userId,
      };

      const saved = await upsertMeta(admin, updated, {
        previousMeta: existing,
        mode: "approve-order",
      });
      const hydrated = toClientInvoiceMeta(saved);
      return NextResponse.json({ success: true, item: hydrated });
    }

    if (mode === "reject-order") {
      if (!canApprovePendingOrders(scope.role)) {
        return NextResponse.json({ success: false, error: "Only admin or manager can reject orders." }, { status: 403 });
      }
      const rejectionReason = String(body?.rejectionReason || "").trim();
      if (!isValidRejectionReason(rejectionReason)) {
        return NextResponse.json({
          success: false,
          error: "Select a rejection reason: Credit limit, Discount or price problem, or Stock not available.",
        }, { status: 400 });
      }
      const liveOrder = await loadLiveOrder();
      if (!isPendingForApprovalStatus(existing.status)
        && !isSubmittedWithoutUploadedInvoice(liveOrder, existing)) {
        return NextResponse.json({
          success: false,
          error: "Order is not pending for approval.",
        }, { status: 400 });
      }

      const updated = {
        ...existing,
        orderId,
        status: statusForRejectionReason(rejectionReason),
        rejectionReason,
        rejectedAt: nowIso,
        rejectedBy: scope.userId,
        approvedAt: "",
        approvedBy: "",
        updatedAt: nowIso,
        statusUpdatedAt: nowIso,
        statusUpdatedBy: scope.userId,
      };

      const saved = await upsertMeta(admin, updated, {
        previousMeta: existing,
        mode: "reject-order",
      });
      const hydrated = toClientInvoiceMeta(saved);
      return NextResponse.json({ success: true, item: hydrated });
    }

    if (mode === "make-quotation") {
      const liveOrder = await loadLiveOrder();
      if (!canMakeOrderQuotation(liveOrder, existing)) {
        return NextResponse.json({
          success: false,
          error: "Only submitted orders without an uploaded invoice can become a quotation.",
        }, { status: 400 });
      }

      const workingDays = normalizeQuotationWorkingDays(body?.workingDays);
      const quotationMeta = buildQuotationInvoiceMeta(existing, {
        userId: scope.userId,
        now: new Date(nowIso),
        workingDays,
      });

      const saved = await upsertMeta(admin, quotationMeta, {
        previousMeta: existing,
        mode: "make-quotation",
      });
      const hydrated = toClientInvoiceMeta(saved);
      return NextResponse.json({ success: true, item: hydrated });
    }

    if (!canManageOrderInvoice(scope.role)) {
      return NextResponse.json({ success: false, error: "Only admin, manager, or invoice maker can set invoice status." }, { status: 403 });
    }

    const status = String(body?.status || "").trim();
    if (!isSupportedInvoiceStatus(status)) {
      return NextResponse.json({ success: false, error: "Unsupported status value." }, { status: 400 });
    }

    if (status === STATUS_INVOICE_MADE && !existing.invoiceFilePath) {
      return NextResponse.json({ success: false, error: "Upload invoice PDF before setting status to Invoice made." }, { status: 400 });
    }

    let updated = {
      ...existing,
      orderId,
      status: status === ORDER_STATUS_PENDING_APPROVAL || isPendingForApprovalStatus(status)
        ? ORDER_STATUS_PENDING_APPROVAL
        : status,
      updatedAt: nowIso,
      statusUpdatedAt: nowIso,
      statusUpdatedBy: scope.userId,
    };

    if (status === ORDER_STATUS_PENDING_APPROVAL || isPendingForApprovalStatus(status)) {
      updated.rejectionReason = "";
      updated.rejectedAt = "";
      updated.rejectedBy = "";
      updated.approvedAt = "";
      updated.approvedBy = "";
    }

    if (isQuotationWaitingPaymentStatus(status) || status === ORDER_STATUS_QUOTATION_WAITING_PAYMENT) {
      updated = buildQuotationInvoiceMeta(updated, {
        userId: scope.userId,
        now: new Date(nowIso),
        workingDays: normalizeQuotationWorkingDays(body?.workingDays),
      });
    }

    if (status === ORDER_STATUS_PENDING_INVOICE_CREATION || isPendingForInvoiceCreationStatus(status)) {
      updated.status = ORDER_STATUS_PENDING_INVOICE_CREATION;
    }

    const saved = await upsertMeta(admin, updated, {
      previousMeta: existing,
      mode: "set-status",
    });
    const hydrated = toClientInvoiceMeta(saved);

    return NextResponse.json({ success: true, item: hydrated });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to update invoice metadata." }, { status: 500 });
  }
}
