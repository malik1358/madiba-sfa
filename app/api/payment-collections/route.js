import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  assertCollectionVisitRemark,
  buildAdvanceCollectionQueueRecord,
  buildCollectionInvoicesFromMachineOpen,
  buildCollectionQueues,
  buildMachineOpenCollectionSourceRecord,
  customerMatchesCollectionScope,
  filterCollectionQueueInvoices,
  findAllLegalTransferCustomerCodes,
  findLegalTransferForCustomer,
  injectAdvanceCustomerIntoQueues,
  redactCollectionVisitScheduleForViewer,
} from "../../lib/paymentCollections.js";
import { collectionCustomerAccessScope, ensureCustomerVisibleToScope } from "../../lib/customerAccess.js";
import { resolveCollectionLookupCustomerCode } from "../../lib/collectionCustomerLookup.js";
import {
  enrichCollectionRecordsWithAvgDays,
  loadReceiptRowsByCustomer,
  loadSalesRowsByCustomer,
  lookupByCustomerCode,
} from "../../lib/collectionAvgDays.js";
import { attachTallyPostingStatusToCollectionRecords } from "../../lib/receiptsNotInTally.js";
import { buildPaymentSettlementLedger } from "../../lib/paymentBehavior.js";
import {
  isPartialOutstandingDataset,
  recoverPartialOutstandingDataset,
} from "../../lib/outstandingDatasetGuard.js";
import { resolveMinNextVisitDateKey, validateNextVisitDate } from "../../lib/nextVisitDate.js";
import { resolveCollectionVisitSavedAt } from "../../lib/phoneCaptureTime.js";
import { buildGpsActivityNote, normalizeGpsCapturePlatform } from "../../lib/geo.js";
import { shouldRequireGpsAccessGate, shouldRequireTransactionGps, isManagementRole } from "../../lib/moduleAccess.js";
import { queueTransactionBossAlerts } from "../../lib/transactionBossAlerts.js";
import {
  resolveMutualGroupProfiles,
  expandMutualGroupScopeIdentities,
  buildSalesmanScopeMatchers,
  buildSalesmanScopeMatchersFromCodes,
  normalizeSalesmanCode,
  salesmanScopeSearchIdentities,
} from "../../lib/mutualSalesmanGroups.js";
import { appendDirectBossProfile, resolveDirectBossProfile, resolveSubordinateUserIds } from "../../lib/salesHierarchy.js";
import { loadShareRowsForScope } from "../../lib/customerBookShares.js";
import { loadSharedCustomerCodesForViewer } from "../../lib/customerShares.js";
import {
  OUTSTANDING_DATASET_KEY,
  applySalesVoucherSalesmanToInvoices,
  buildOutstandingRowSalesmanByCode,
  buildSalesmanByVoucherMap,
  extractLeadingCustomerCodeAndName,
  findOutstandingForCustomer,
  hydrateOutstandingInvoices,
  isPlaceholderSalesmanValue,
  normalizeOutstandingRef,
  pickLongestCustomerName,
  resolveCollectionQueueSalesman,
  resolveUploadedOutstandingSalesman,
  customerAccountCodesMatch,
  resolveCustomerAccountCode,
  resolveCollectionOutstandingBuckets,
  resolveOutstandingInvoiceCustomerCode,
  toNumber,
} from "../../lib/outstanding.js";
import { ensureCollectionCustomerRecord } from "../../lib/customerCode.js";
import { needsEnglishTranslation, translateText } from "../../lib/translateText.js";
import { formatCollectionUserDisplayName } from "../../lib/geo.js";
import {
  patchCollectionVisitSummaryEnglishRemark,
  patchCollectionVisitSummaryVisitDistance,
  patchCollectionVisitSummaryVisitNumber,
} from "../../lib/collectionVisitSummary.js";
import { normalizeWhatsappSummaryText } from "../../lib/whatsappText.js";
import {
  buildCurrentDayActivityEntry,
  loadDayActivityTillMessage,
  patchWhatsappSummaryDayActivity,
} from "../../lib/dayActivityWhatsapp.js";
import { loadVisitDistanceMetrics } from "../../lib/visitDistanceWhatsapp.js";
import {
  buildCurrentWorkingHoursEntry,
  loadWorkingHoursTillMessage,
  patchWhatsappSummaryWorkingHours,
} from "../../lib/workingHoursWhatsapp.js";
import { promoteEntryGpsToCustomerIfMissing } from "../../lib/customerGpsHistory.js";
import { getKsaDateString, ksaDayBounds } from "../../lib/workdayActivity.js";
import {
  resolveUploadContentType,
  storageExtensionFromUpload,
} from "../../lib/collectionUploadFile.js";
import {
  buildCollectionVisitReplayResponse,
  findCollectionVisitBySubmissionId,
  isMissingClientSubmissionColumnError,
  isUniqueViolationError,
  parseClientSubmissionId,
} from "../../lib/collectionSubmission.js";
import { ensureAttachmentBucket } from "../../lib/storage/attachmentStorage.js";
import {
  ATTACHMENT_BUCKETS,
  ATTACHMENT_CATEGORIES,
} from "../../lib/storage/attachmentKeys.js";
import {
  ATTACHMENT_ENTITY_TYPES,
  collectionVisitAttachmentSummary,
  isMissingAttachmentSchemaError,
  linkAttachmentsToEntity,
  storeAttachment,
} from "../../lib/storage/attachmentRecords.js";
import { rebuildPreparedManagementReports } from "../../lib/preparedManagementReportsServer.js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const maxDuration = 120;

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

// Customer codes in uploads appear as "1114C SOME NAME" or "1442-MADAR SOME NAME".
function canonicalCustomerCode(value) {
  return resolveCustomerAccountCode(value);
}

function preferMatchingCustomerKey(candidates, targetCode) {
  const normalizedTarget = canonicalCustomerCode(targetCode);
  if (!normalizedTarget) return "";

  let bestMatch = "";
  (candidates || []).forEach((candidate) => {
    const normalizedCandidate = canonicalCustomerCode(candidate);
    if (!normalizedCandidate) return;
    if (!customerAccountCodesMatch(normalizedCandidate, normalizedTarget)) return;

    if (
      !bestMatch
      || normalizedCandidate.length > bestMatch.length
      || (normalizedCandidate.length === bestMatch.length && normalizedCandidate.localeCompare(bestMatch) < 0)
    ) {
      bestMatch = normalizedCandidate;
    }
  });

  return bestMatch || normalizedTarget;
}

export function findScopedCollectionRecord(records, customerCode) {
  const target = canonicalCustomerCode(customerCode);
  if (!target) return null;

  return (records || []).find((record) => customerAccountCodesMatch(record?.customer_code, target)) || null;
}

export async function resolveCollectionSaveCustomerCode(admin, scope, customerCode) {
  const requested = canonicalCustomerCode(customerCode);
  if (!requested) throw new Error("Customer code is required");
  if (scope?.hasAllAccess) return requested;

  const records = await fetchOutstandingAndCollectionRecords(admin, scope);
  const matchedRecord = findScopedCollectionRecord(records, requested);
  if (matchedRecord?.customer_code) {
    return String(matchedRecord.customer_code).trim() || requested;
  }

  // Allow advance / zero-outstanding collection saves for customers in sales scope.
  const customer = await ensureCustomerVisibleToScope(
    admin,
    requested,
    collectionCustomerAccessScope(scope),
  );
  return String(customer?.customer_code || requested).trim() || requested;
}

async function readOutstandingInvoicesFromTable(admin) {
  const { data: invoiceRows, error } = await admin
    .from("invoices")
    .select("invoice_number,customer_code,due_date,pending_amount,ref_no,salesman_code")
    .gt("pending_amount", 0);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  if (!Array.isArray(invoiceRows) || invoiceRows.length === 0) return [];

  const { data: customers, error: customersError } = await admin
    .from("customers")
      .select("customer_code,customer_name,current_salesman_code,previous_salesman_code");

  if (customersError) throw customersError;

  const customerByCode = new Map();
  (customers || []).forEach((customer) => {
    const key = canonicalCustomerCode(customer.customer_code);
    if (key) customerByCode.set(key, customer);
  });

  const { data: salesmen, error: salesmenError } = await admin
    .from("profiles")
    .select("salesman_code,salesman_name");

  if (salesmenError) throw salesmenError;

  const salesmanNameByCode = new Map();
  (salesmen || []).forEach((salesman) => {
    const key = normalizeCode(salesman.salesman_code);
    if (key) salesmanNameByCode.set(key, String(salesman.salesman_name || "").trim());
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return invoiceRows.map((row) => {
    const customerCode = canonicalCustomerCode(row.customer_code);
    const customer = customerByCode.get(customerCode);
    const salesmanCode = normalizeCode(row.salesman_code || customer?.current_salesman_code || "");
    const dueDateText = String(row.due_date || "").slice(0, 10);
    let overdueDays = null;

    if (dueDateText) {
      const dueDate = new Date(`${dueDateText}T00:00:00`);
      if (!Number.isNaN(dueDate.getTime())) {
        overdueDays = Math.max(0, Math.floor((today - dueDate) / (24 * 60 * 60 * 1000)));
      }
    }

    return {
      customer_code: customerCode || row.customer_code,
      customer_name: customer?.customer_name || customerCode || row.customer_code,
      ref_no: String(row.ref_no || row.invoice_number || "").trim(),
      invoice_date: "",
      due_date: dueDateText,
      pending_amount: row.pending_amount,
      overdue_days: overdueDays,
      salesman: salesmanNameByCode.get(salesmanCode) || salesmanCode,
    };
  });
}

async function readOutstandingDataset(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", OUTSTANDING_DATASET_KEY)
    .maybeSingle();

  if (error) return { invoices: [], rows: [] };

  let parsed = null;
  try {
    parsed = typeof data?.setting_value === "string" ? JSON.parse(data.setting_value) : data?.setting_value;
  } catch {
    return { invoices: [], rows: [] };
  }

  let activeParsed = parsed;
  if (isPartialOutstandingDataset(parsed)) {
    try {
      const recovered = await recoverPartialOutstandingDataset(admin, parsed);
      if (recovered) activeParsed = recovered;
    } catch (recoverError) {
      console.error("Unable to recover partial outstanding dataset:", recoverError);
    }
  }

  const hasUploadedDataset = Boolean(
    (Array.isArray(activeParsed?.invoices) && activeParsed.invoices.length > 0)
    || (Array.isArray(activeParsed?.rows) && activeParsed.rows.length > 0),
  );

  if (hasUploadedDataset) {
    const hydrated = hydrateOutstandingInvoices(activeParsed);
    const rows = Array.isArray(activeParsed?.rows) ? activeParsed.rows : [];
    if (hydrated.length > 0) {
      // The uploaded outstanding workbook is the collection-queue source.
      // Merging the invoices table here re-read every open invoice and the
      // full customer master on each queue load.
      return {
        invoices: hydrated,
        rows,
      };
    }
  }

  // Local/dev fallback when no outstanding workbook has been uploaded yet.
  return {
    invoices: await readOutstandingInvoicesFromTable(admin),
    rows: [],
  };
}

async function readOutstandingInvoices(admin) {
  const { invoices } = await readOutstandingDataset(admin);
  return invoices;
}

function isMissingTableError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42P01"
    || message.includes("could not find the table")
    || message.includes("relation") && message.includes("does not exist");
}

function isMissingColumnError(error) {
  const message = String(error?.message || error?.details || "").toLowerCase();
  return error?.code === "42703" || (message.includes("column") && message.includes("does not exist"));
}

async function countCollectionVisitsForUserDay(admin, userId, dateString = getKsaDateString()) {
  const { startIso, endIso } = ksaDayBounds(dateString);
  const { count, error } = await admin
    .from("collection_visits")
    .select("id", { count: "exact", head: true })
    .eq("created_by", userId)
    .gte("saved_at", startIso)
    .lte("saved_at", endIso);

  if (error) throw error;
  return Number(count || 0);
}

function storageExtension(file, buffer = null) {
  const contentType = resolveUploadContentType(file, buffer);
  if (contentType === "application/pdf") return "pdf";
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/heic") return "heic";
  if (contentType === "image/heif") return "heif";
  return storageExtensionFromUpload(file);
}

function uploadContentType(file, buffer = null) {
  // Android / WebView often labels PDFs as application/octet-stream.
  // Prefer extension/magic bytes (and ignore generic MIME) so storage accepts the upload.
  return resolveUploadContentType(file, buffer);
}

async function sniffUploadHeader(file) {
  try {
    if (!file || typeof file.slice !== "function") return null;
    return new Uint8Array(await file.slice(0, 16).arrayBuffer());
  } catch {
    return null;
  }
}

function formatRouteError(error) {
  const message = String(
    error?.message
    || error?.details
    || error?.error
    || error?.hint
    || "",
  ).trim();
  const lower = message.toLowerCase();

  if (lower.includes("foreign key") || lower.includes("collection_visits_customer_code_fkey")) {
    return "Customer record is missing in the master list. Ask admin to add this customer in Customer Master.";
  }
  if (lower.includes("mime type") || lower.includes("invalid file type") || lower.includes("not allowed")) {
    return "This photo format is not supported. Retake the photo or choose JPG/PNG/PDF.";
  }
  if (lower.includes("payload too large") || lower.includes("entity too large") || lower.includes("too large")) {
    return "The uploaded file is too large. Retake the photo or choose a smaller file.";
  }
  if (message) return message;
  return "Unable to save collection visit";
}

function normalizeStorageError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  if (msg.includes("bucket not found")) {
    return new Error("File storage is not configured for payment collection uploads. Please contact your administrator.");
  }
  if (msg.includes("mime type") || msg.includes("invalid file type") || msg.includes("not allowed")) {
    return new Error("This photo format is not supported. Retake the photo or choose JPG/PNG/PDF.");
  }
  return error instanceof Error ? error : new Error(formatRouteError(error));
}

async function getAuthUser(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("No authorization header provided");
  }

  const token = authHeader.slice(7);
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Unable to verify user session");
  return user;
}

export async function getSalesScope(admin, userId) {
  const { data: profile, error } = await admin
    .from("profiles")
    .select("id,salesman_code,salesman_name,role")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!profile) throw new Error("No profile found for this user");

  const ownScopeCodes = [...new Set([
    profile.salesman_code,
    ...salesmanScopeSearchIdentities(profile),
  ].filter(Boolean))];
  let visibleSalesmanCodes = [...ownScopeCodes];
  let scopeProfiles = [profile];
  let hasAllAccess = false;
  let subordinateUserIds = [];
  let visibleSchedulerProfiles = [profile];
  let canSeeAllSchedulers = false;
  let visibleSchedulerUserIds = [userId];
  let sharedCustomerCodes = [];

  const userRole = String(profile?.role || "").toLowerCase();
  const normalizedProfileCode = String(profile.salesman_code || "").trim().toUpperCase();

  const isCollectorCode = /^CL\d+$/i.test(normalizedProfileCode);
  const likelyFullAccess = isManagementRole(userRole)
    || userRole === "collector"
    || isCollectorCode;

  let collectionOnlyAccess = false;
  if (!likelyFullAccess) {
    try {
      const { data: authData } = await Promise.race([
        admin.auth.admin.getUserById(userId),
        new Promise((_, reject) => setTimeout(() => reject(new Error("AUTH_METADATA_TIMEOUT")), 4000)),
      ]);
      collectionOnlyAccess = Boolean(authData?.user?.user_metadata?.collection_only);
    } catch {
      // Ignore auth metadata lookup failures and fall back to profile role checks.
    }
  }

  if (
    isManagementRole(userRole)
    || userRole === "collector"
    || collectionOnlyAccess
    || isCollectorCode
  ) {
    hasAllAccess = true;
    visibleSalesmanCodes = [];
  } else {
    try {
      const [{ data: allAuthUsers, error: usersError }, { data: teamProfiles }] = await Promise.all([
        admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
        admin.from("profiles").select("id,salesman_code,salesman_name"),
      ]);

      if (!usersError && allAuthUsers?.users) {
        const subordinateCodes = [...new Set([normalizedProfileCode, ...ownScopeCodes].filter(Boolean))];
        subordinateUserIds = [...resolveSubordinateUserIds(allAuthUsers.users, profile, teamProfiles || [])];

        if (subordinateUserIds.length > 0) {
          const subProfiles = (teamProfiles || []).filter((entry) => subordinateUserIds.includes(entry.id));

          subProfiles.forEach((subProfile) => {
            if (subProfile?.salesman_code) {
              subordinateCodes.push(subProfile.salesman_code);
            }
            salesmanScopeSearchIdentities(subProfile).forEach((code) => {
              subordinateCodes.push(code);
            });
            if (subProfile?.id) {
              visibleSchedulerProfiles.push(subProfile);
            }
          });
        }

        visibleSalesmanCodes = [...new Set(subordinateCodes.filter(Boolean))];
      }

      const directBoss = resolveDirectBossProfile({
        actorUserId: profile.id,
        profiles: teamProfiles || [],
        authUsers: allAuthUsers?.users || [],
      });
      if (directBoss) {
        visibleSalesmanCodes = [...new Set([
          ...visibleSalesmanCodes,
          directBoss.salesman_code,
          ...salesmanScopeSearchIdentities(directBoss),
        ].filter(Boolean))];
      }

      const shareRows = await loadShareRowsForScope(admin, teamProfiles || []);
      const shareOptions = shareRows == null ? {} : { shareRows };
      const mutualProfiles = resolveMutualGroupProfiles(teamProfiles || [], profile);
      const sharedProfiles = shareRows == null
        ? []
        : (shareRows || [])
          .filter((row) => String(row.viewer_salesman_id) === String(profile.id) && row.is_active !== false)
          .map((row) => (teamProfiles || []).find((entry) => entry.id === row.source_salesman_id))
          .filter(Boolean);
      const mutualCodes = expandMutualGroupScopeIdentities(teamProfiles || [], profile, shareOptions);
      visibleSalesmanCodes = [...new Set([...visibleSalesmanCodes, ...mutualCodes])];

      const scopeCodeSet = new Set(visibleSalesmanCodes.map((code) => normalizeSalesmanCode(code)).filter(Boolean));
      const scopeProfilesByKey = new Map();
      [profile, directBoss, ...mutualProfiles, ...sharedProfiles].forEach((entry) => {
        if (!entry) return;
        const key = String(entry.id || entry.salesman_code || entry.salesman_name || "").trim();
        if (key) scopeProfilesByKey.set(key, entry);
      });
      (teamProfiles || []).forEach((entry) => {
        if (scopeCodeSet.has(normalizeSalesmanCode(entry.salesman_code))) {
          const key = String(entry.id || entry.salesman_code || entry.salesman_name || "").trim();
          if (key) scopeProfilesByKey.set(key, entry);
        }
      });
      scopeProfiles = [...scopeProfilesByKey.values()];

      visibleSchedulerProfiles = [profile];
      (subordinateUserIds || []).forEach((subordinateId) => {
        const match = (scopeProfiles || []).find((entry) => entry?.id === subordinateId);
        if (match) visibleSchedulerProfiles.push(match);
      });
      [...mutualProfiles, ...sharedProfiles].forEach((entry) => {
        if (entry?.id) visibleSchedulerProfiles.push(entry);
      });

      const schedulerIdSet = new Set();
      visibleSchedulerProfiles.forEach((entry) => {
        if (entry?.id) schedulerIdSet.add(entry.id);
      });
      visibleSchedulerUserIds = [...schedulerIdSet];
      sharedCustomerCodes = await loadSharedCustomerCodesForViewer(admin, profile.id);
    } catch {
      visibleSalesmanCodes = [...new Set([normalizedProfileCode, ...ownScopeCodes].filter(Boolean))];
      try {
        sharedCustomerCodes = await loadSharedCustomerCodesForViewer(admin, profile.id);
      } catch {
        sharedCustomerCodes = [];
      }
    }
  }

  if (isManagementRole(userRole)) {
    canSeeAllSchedulers = true;
    visibleSchedulerUserIds = null;
  } else if (hasAllAccess) {
    canSeeAllSchedulers = false;
    visibleSchedulerUserIds = [userId];
    visibleSchedulerProfiles = [profile];
  }

  const visibleSchedulers = canSeeAllSchedulers
    ? null
    : [...new Map(
      visibleSchedulerProfiles
        .filter((entry) => entry?.id)
        .map((entry) => [entry.id, {
          id: entry.id,
          label: formatCollectionUserDisplayName(entry),
        }]),
    ).values()];

  return {
    visibleSalesmanCodes: [...new Set(visibleSalesmanCodes.filter(Boolean))],
    sharedCustomerCodes: [...new Set((sharedCustomerCodes || []).map((code) => normalizeCode(code)).filter(Boolean))],
    scopeProfiles,
    identitySearchPatterns: [profile.salesman_code],
    hasAllAccess,
    // Pure collectors (not admin/manager): Riyadh book only — Mom/Dammam & Jeddah stay off.
    riyadhCollectorBookOnly: !isManagementRole(userRole)
      && (userRole === "collector" || collectionOnlyAccess || isCollectorCode),
    userRole,
    userId,
    canSeeAllSchedulers,
    visibleSchedulerUserIds,
    visibleSchedulers,
  };
}

const QUEUE_VISIT_SELECT = "id,customer_code,visit_outcome,payment_status,amount_received,receipt_mode,next_visit_at,remark_arabic,remark_english,saved_at,created_by,receipt_copy_url,payment_copy_url";

async function loadAdvanceCollectionVisits(admin, customerCode) {
  const code = canonicalCustomerCode(customerCode);
  if (!code || !admin) return [];

  try {
    const { data, error } = await admin
      .from("collection_visits")
      .select(QUEUE_VISIT_SELECT)
      .ilike("customer_code", code)
      .order("saved_at", { ascending: false })
      .limit(20);
    if (error) {
      if (isMissingTableError(error) || isMissingColumnError(error)) return [];
      throw error;
    }
    return (Array.isArray(data) ? data : []).map(collectionVisitAttachmentSummary);
  } catch {
    return [];
  }
}

export async function resolveAdvanceCollectionQueueCustomer(admin, scope, customerCode) {
  const requested = canonicalCustomerCode(customerCode);
  if (!requested) return null;

  const customer = await ensureCustomerVisibleToScope(
    admin,
    requested,
    collectionCustomerAccessScope(scope),
  );
  const visits = await loadAdvanceCollectionVisits(admin, customer.customer_code || requested);
  const masterCode = !isPlaceholderSalesmanValue(customer.current_salesman_code)
    ? normalizeCode(customer.current_salesman_code)
    : "";
  let salesmanName = "";
  if (masterCode) {
    const match = (scope.scopeProfiles || []).find(
      (profile) => normalizeCode(profile?.salesman_code) === masterCode,
    );
    salesmanName = String(match?.salesman_name || customer.current_salesman_code || "").trim();
  }

  try {
    const code = customer.customer_code || requested;
    const [salesByCustomer, receiptsByCustomer] = await Promise.all([
      loadSalesRowsByCustomer(admin, [code]),
      loadReceiptRowsByCustomer(admin),
    ]);
    const withTallyStatus = (record) => (
      attachTallyPostingStatusToCollectionRecords([record], receiptsByCustomer)[0] || record
    );
    const ledger = buildPaymentSettlementLedger({
      transactions: lookupByCustomerCode(salesByCustomer, code),
      receipts: lookupByCustomerCode(receiptsByCustomer, code),
      outstandingCustomer: null,
      outstandingInvoices: [],
    });
    const openInvoices = buildCollectionInvoicesFromMachineOpen(ledger.invoices || [], {
      customerCode: code,
      customerName: customer.customer_name,
      salesmanName,
    });
    if (openInvoices.length > 0) {
      const source = withTallyStatus(buildMachineOpenCollectionSourceRecord({
        customer,
        visits,
        salesmanCode: masterCode,
        salesmanName,
        invoices: openInvoices,
      }));
      const built = buildCollectionQueues([source]);
      return built.dueCustomers[0]
        || built.notDueCustomers[0]
        || built.legalCustomers[0]
        || source;
    }

    return withTallyStatus(buildAdvanceCollectionQueueRecord({
      customer,
      visits,
      salesmanCode: masterCode,
      salesmanName,
    }));
  } catch (machineOpenError) {
    console.error("Unable to resolve Machine Open collection customer:", machineOpenError);
  }

  return buildAdvanceCollectionQueueRecord({
    customer,
    visits,
    salesmanCode: masterCode,
    salesmanName,
  });
}

// Copy URLs are read only to derive has_*_copy flags; collectionVisitAttachmentSummary drops them.
async function loadQueueCollectionVisits(admin) {
  const query = (columns) => admin
    .from("collection_visits")
    .select(columns)
    .order("saved_at", { ascending: false })
    .limit(3000);

  const result = await query(`${QUEUE_VISIT_SELECT},receipt_attachment_id,payment_attachment_id`);
  if (result.error && isMissingAttachmentSchemaError(result.error)) {
    return query(QUEUE_VISIT_SELECT);
  }
  return result;
}

const CUSTOMER_PAGE_SIZE = 1000;
const CUSTOMER_LOOKUP_BATCH_SIZE = 200;
const CUSTOMER_COLLECTION_SELECT = "customer_code,customer_name,current_salesman_code,previous_salesman_code,city,area,mobile,latitude,longitude";

async function fetchAllCustomerRows(admin) {
  const rows = [];

  for (let from = 0; ; from += CUSTOMER_PAGE_SIZE) {
    const { data, error } = await admin
      .from("customers")
      .select(CUSTOMER_COLLECTION_SELECT)
      .order("customer_code", { ascending: true })
      .range(from, from + CUSTOMER_PAGE_SIZE - 1);

    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < CUSTOMER_PAGE_SIZE) break;
  }

  return rows;
}

async function fetchCustomersByCodes(admin, codes) {
  const rows = [];

  for (let index = 0; index < codes.length; index += CUSTOMER_LOOKUP_BATCH_SIZE) {
    const batch = codes.slice(index, index + CUSTOMER_LOOKUP_BATCH_SIZE);
    const { data, error } = await admin
      .from("customers")
      .select(CUSTOMER_COLLECTION_SELECT)
      .in("customer_code", batch);

    if (error) throw error;
    if (Array.isArray(data)) rows.push(...data);
  }

  return rows;
}

async function fetchCustomersForOutstanding(admin, outstandingInvoices) {
  const lookupCodes = new Set();
  (outstandingInvoices || []).forEach((invoice) => {
    const key = resolveOutstandingInvoiceCustomerCode(invoice)
      || canonicalCustomerCode(invoice.customer_code)
      || canonicalCustomerCode(invoice.customer_name);
    if (key) lookupCodes.add(key);
    const rawCode = String(invoice.customer_code || "").trim();
    if (rawCode) lookupCodes.add(rawCode);
  });

  if (lookupCodes.size === 0) return [];

  // Prefix matching used to be done in SQL with one OR/ilike pair per invoice
  // code. That became dozens of huge PostgREST filters on the outstanding file.
  // Load the customer master in pages and match codes in memory with
  // preferMatchingCustomerKey. Exact .in() batches miss codes like
  // "1119C NAME" when the master only stores "1119C".
  const codes = [...lookupCodes];
  const needsFuzzyMatch = codes.some((code) => /[\s_-]/.test(String(code || "")));
  if (needsFuzzyMatch || codes.length >= CUSTOMER_LOOKUP_BATCH_SIZE) {
    return fetchAllCustomerRows(admin);
  }

  return fetchCustomersByCodes(admin, codes);
}

const SALES_VOUCHER_LOOKUP_BATCH_SIZE = 100;

/**
 * When the outstanding workbook leaves Salesman blank, look up the salesman from
 * active_sales by matching Ref. No. → voucher_number. Missing view/table is fine.
 */
async function fetchSalesmanByOutstandingVoucher(admin, invoices) {
  const refs = [...new Set(
    (invoices || [])
      .filter((invoice) => isPlaceholderSalesmanValue(invoice?.salesman))
      .map((invoice) => normalizeOutstandingRef(invoice?.ref_no || invoice?.voucher_number))
      .filter(Boolean),
  )];

  if (refs.length === 0) return new Map();

  const salesRows = [];
  for (let index = 0; index < refs.length; index += SALES_VOUCHER_LOOKUP_BATCH_SIZE) {
    const batch = refs.slice(index, index + SALES_VOUCHER_LOOKUP_BATCH_SIZE);
    const { data, error } = await admin
      .from("active_sales")
      .select("voucher_number,salesman_code,salesman_name")
      .in("voucher_number", batch);

    if (error) {
      if (isMissingTableError(error) || isMissingColumnError(error)) return new Map();
      throw error;
    }
    if (Array.isArray(data)) salesRows.push(...data);
  }

  return buildSalesmanByVoucherMap(salesRows);
}

export async function fetchOutstandingAndCollectionRecords(admin, scope) {
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Server configuration is incomplete");
  }

  const normalizedScopeCodes = new Set((scope.visibleSalesmanCodes || []).map((code) => normalizeCode(code)).filter(Boolean));
  const scopeProfiles = Array.isArray(scope.scopeProfiles) ? scope.scopeProfiles : [];
  const scopeMatchers = scopeProfiles.length > 0
    ? buildSalesmanScopeMatchers(scopeProfiles)
    : buildSalesmanScopeMatchersFromCodes([...normalizedScopeCodes]);

  const salesmenQuery = admin
    .from("profiles")
    .select("salesman_code,salesman_name");

  const visitsQuery = loadQueueCollectionVisits(admin);

  const legalQuery = admin
    .from("legal_transfers")
    .select("customer_code,is_transferred,transferred_at,note");

  const [
    { invoices: outstandingInvoices, rows: outstandingRows },
    { data: salesmen, error: salesmenError },
    { data: visitsData, error: visitsError },
    { data: legalData, error: legalError },
  ] = await Promise.all([
    readOutstandingDataset(admin),
    salesmenQuery,
    visitsQuery,
    legalQuery,
  ]);

  if (salesmenError) throw salesmenError;
  if (visitsError && !isMissingTableError(visitsError)) throw visitsError;
  if (legalError && !isMissingTableError(legalError)) throw legalError;

  const customers = await fetchCustomersForOutstanding(admin, outstandingInvoices);
  const aggregateRowSalesmanByCode = buildOutstandingRowSalesmanByCode(outstandingRows);
  const salesmanByVoucher = await fetchSalesmanByOutstandingVoucher(admin, outstandingInvoices);
  const outstandingInvoicesWithSalesman = applySalesVoucherSalesmanToInvoices(
    outstandingInvoices,
    salesmanByVoucher,
  );

  const visits = (Array.isArray(visitsData) ? visitsData : []).map(collectionVisitAttachmentSummary);
  const legalTransfers = Array.isArray(legalData) ? legalData : [];

  const creatorIds = [...new Set(visits.map((visit) => visit.created_by).filter(Boolean))];
  const creatorProfileMap = new Map();
  if (creatorIds.length > 0) {
    const { data: creatorProfiles, error: creatorProfilesError } = await admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name,email")
      .in("id", creatorIds);
    if (creatorProfilesError) throw creatorProfilesError;
    (creatorProfiles || []).forEach((profile) => {
      creatorProfileMap.set(profile.id, profile);
    });
  }

  const salesmanMap = new Map();
  (salesmen || []).forEach((salesman) => {
    const normalizedCode = normalizeCode(salesman.salesman_code);
    salesmanMap.set(normalizedCode, salesman.salesman_name);
  });

  // Build customer records with outstanding and collection data
  const visitsByCustomer = new Map();
  const legalTransfersByCustomer = new Map();

  (visits || []).forEach((visit) => {
    const key = canonicalCustomerCode(visit.customer_code);
    if (!key) return;
    if (!visitsByCustomer.has(key)) {
      visitsByCustomer.set(key, []);
    }
    visitsByCustomer.get(key).push(visit);
  });

  function enrichCollectionVisit(visit) {
    if (!visit) return null;
    const schedulerProfile = visit.created_by ? creatorProfileMap.get(visit.created_by) : null;
    return {
      ...visit,
      scheduled_by_id: visit.created_by || "",
      scheduled_by_name: schedulerProfile
        ? formatCollectionUserDisplayName(schedulerProfile)
        : "",
    };
  }

  function latestCustomerVisits(customerCode, limit = 3) {
    const customerVisits = visitsByCustomer.get(customerCode) || [];
    return customerVisits
      .slice()
      .sort((left, right) => new Date(right.saved_at || 0).getTime() - new Date(left.saved_at || 0).getTime())
      .slice(0, limit)
      .map((visit) => enrichCollectionVisit(visit));
  }

  (legalTransfers || []).forEach((transfer) => {
    const key = canonicalCustomerCode(transfer.customer_code);
    if (!legalTransfersByCustomer.has(key)) {
      legalTransfersByCustomer.set(key, transfer);
    }
  });

  const invoicesByCustomer = new Map();
  const nameByCustomer = new Map();
  const rowNameByCustomer = new Map();
  (outstandingRows || []).forEach((row) => {
    const key = canonicalCustomerCode(row?.customer_code);
    if (!key) return;
    rowNameByCustomer.set(
      key,
      pickLongestCustomerName(rowNameByCustomer.get(key), row?.customer_name),
    );
  });

  outstandingInvoicesWithSalesman.forEach((invoice) => {
    const key = resolveOutstandingInvoiceCustomerCode(invoice)
      || canonicalCustomerCode(invoice.customer_code)
      || canonicalCustomerCode(invoice.customer_name);
    if (!key) return;

    if (!invoicesByCustomer.has(key)) {
      invoicesByCustomer.set(key, []);
    }
    invoicesByCustomer.get(key).push({
      invoice_number: String(invoice.ref_no || "").trim(),
      ref_no: String(invoice.ref_no || "").trim(),
      invoice_date: invoice.invoice_date || "",
      due_date: invoice.due_date || "",
      pending_amount: toNumber(invoice.pending_amount),
      invoice_day: invoice.invoice_day === undefined || invoice.invoice_day === null || invoice.invoice_day === ""
        ? null
        : toNumber(invoice.invoice_day),
      overdue_days: invoice.overdue_days === undefined || invoice.overdue_days === null || invoice.overdue_days === ""
        ? null
        : toNumber(invoice.overdue_days),
      salesman: String(invoice.salesman || "").trim(),
      customer_code: resolveOutstandingInvoiceCustomerCode(invoice) || canonicalCustomerCode(invoice.customer_code),
      customer_name: String(invoice.customer_name || "").trim(),
    });

    if (!nameByCustomer.has(key)) {
      const label = String(invoice.customer_name || invoice.customer_code || "").trim();
      nameByCustomer.set(
        key,
        pickLongestCustomerName(
          extractLeadingCustomerCodeAndName(label).customer_name,
          label,
          rowNameByCustomer.get(key),
        ),
      );
    }
  });

  const uniqueCustomers = new Map();
  (customers || []).forEach((customer) => {
    const key = canonicalCustomerCode(customer.customer_code);
    if (!key) return;
    const existing = uniqueCustomers.get(key);
    // Prefer the record that carries a salesman assignment.
    if (!existing || (!existing.current_salesman_code && customer.current_salesman_code)) {
      uniqueCustomers.set(key, { ...customer, customer_code: key });
    }
  });

  // Outstanding files often contain codes that are missing or inactive in the customers table.
  invoicesByCustomer.forEach((customerInvoices, key) => {
    const matchedKey = preferMatchingCustomerKey([...uniqueCustomers.keys(), key], key);
    if (uniqueCustomers.has(matchedKey)) {
      if (matchedKey !== key) {
        const existingInvoices = invoicesByCustomer.get(matchedKey) || [];
        invoicesByCustomer.set(matchedKey, [...existingInvoices, ...customerInvoices]);
        invoicesByCustomer.delete(key);
        nameByCustomer.set(matchedKey, pickLongestCustomerName(
          nameByCustomer.get(matchedKey),
          nameByCustomer.get(key),
        ));
        rowNameByCustomer.set(matchedKey, pickLongestCustomerName(
          rowNameByCustomer.get(matchedKey),
          rowNameByCustomer.get(key),
        ));
      }
      return;
    }

    uniqueCustomers.set(matchedKey, {
      customer_code: matchedKey,
      customer_name: pickLongestCustomerName(
        nameByCustomer.get(key),
        rowNameByCustomer.get(key),
        matchedKey,
      ),
      current_salesman_code: "",
      city: "",
      area: "",
    });
  });

  const records = [];
  uniqueCustomers.forEach((customer) => {
    const allCustomerInvoices = invoicesByCustomer.get(customer.customer_code) || [];
    const customerInvoices = filterCollectionQueueInvoices(allCustomerInvoices);
    if (customerInvoices.length === 0) return;

    const visits = latestCustomerVisits(customer.customer_code).map((visit) => {
      const schedulerProfile = visit?.created_by ? creatorProfileMap.get(visit.created_by) : null;
      return redactCollectionVisitScheduleForViewer(visit, schedulerProfile, {
        userId: scope.userId,
        userRole: scope.userRole,
        canSeeAllSchedulers: scope.canSeeAllSchedulers,
        visibleSchedulerUserIds: scope.visibleSchedulerUserIds,
      });
    });
    const legalTransfer = findLegalTransferForCustomer(legalTransfers, customer.customer_code);

    // The uploaded outstanding file decides who collects when invoice salesman is present.
    if (!customerMatchesCollectionScope({
      customer,
      customerInvoices,
      scopeMatchers,
      normalizedScopeCodes: [...normalizedScopeCodes],
      sharedCustomerCodes: scope.sharedCustomerCodes || [],
      aggregateRowSalesman: aggregateRowSalesmanByCode.get(customer.customer_code) || "",
      hasAllAccess: scope.hasAllAccess,
      riyadhCollectorBookOnly: Boolean(scope.riyadhCollectorBookOnly),
    })) {
      return;
    }

    const uploadedOutstanding = findOutstandingForCustomer(
      { rows: outstandingRows },
      customer.customer_code,
      customer.customer_name,
    );
    const todayIso = new Date().toISOString();
    const outstanding = resolveCollectionOutstandingBuckets({
      rowBuckets: uploadedOutstanding?.buckets,
      invoices: customerInvoices,
      todayIso,
    });
    const salesmanFromUpload = resolveUploadedOutstandingSalesman({
      customerInvoices,
      aggregateRowSalesman: aggregateRowSalesmanByCode.get(customer.customer_code)
        || String(uploadedOutstanding?.salesman || "").trim(),
    });
    // Prefer uploaded Salesman. When that cell is blank, use active_sales voucher
    // match (already applied onto customerInvoices), then customer-master book
    // owner — preferring master when it matches any open invoice (shared books).
    const masterSalesmanCode = !isPlaceholderSalesmanValue(customer.current_salesman_code)
      ? normalizeCode(customer.current_salesman_code)
      : "";
    const masterSalesmanName = masterSalesmanCode
      ? (salesmanMap.get(masterSalesmanCode) || customer.current_salesman_code)
      : "";
    const resolvedSalesman = resolveCollectionQueueSalesman({
      salesmanFromUpload,
      customerInvoices,
      masterSalesmanCode,
      masterSalesmanName,
    });

    records.push({
      customer_code: customer.customer_code,
      customer_name: pickLongestCustomerName(
        nameByCustomer.get(customer.customer_code),
        rowNameByCustomer.get(customer.customer_code),
        customer.customer_name,
      ),
      current_salesman_code: customer.current_salesman_code,
      salesman_code: resolvedSalesman.salesman_code || masterSalesmanCode || "",
      salesman_name: resolvedSalesman.salesman_name || "",
      city: customer.city,
      area: customer.area,
      mobile: customer.mobile || "",
      latitude: customer.latitude,
      longitude: customer.longitude,
      invoices: customerInvoices,
      latest_collection: visits[0] || null,
      collection_history: visits,
      legal_transfer: legalTransfer || null,
      ...outstanding,
    });
  });

  return records;
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete" },
        { status: 500 }
      );
    }

    const user = await getAuthUser(request);
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const scope = await getSalesScope(admin, user.id);
    const requestUrl = new URL(request.url);
    const requestedCustomerQuery = String(
      requestUrl.searchParams.get("customer_code")
      || requestUrl.searchParams.get("customer")
      || "",
    ).trim();
    const requestedCustomerCode = canonicalCustomerCode(requestedCustomerQuery);
    const records = await fetchOutstandingAndCollectionRecords(admin, scope);
    let enrichedRecords = records;
    try {
      enrichedRecords = await enrichCollectionRecordsWithAvgDays(admin, records);
    } catch (enrichError) {
      console.error("Unable to enrich collection avg paying days:", enrichError);
    }
    let queues = buildCollectionQueues(enrichedRecords);
    let advanceCustomer = null;

    if (requestedCustomerQuery) {
      const queuedRows = [
        ...(queues.dueCustomers || []),
        ...(queues.notDueCustomers || []),
        ...(queues.legalCustomers || []),
      ];
      const alreadyQueued = requestedCustomerCode
        ? findScopedCollectionRecord(queuedRows, requestedCustomerCode)
        : null;
      if (alreadyQueued) {
        advanceCustomer = alreadyQueued;
      } else {
        const lookupCode = await resolveCollectionLookupCustomerCode(
          admin,
          scope,
          requestedCustomerQuery,
          queuedRows,
        );
        const queuedByLookup = findScopedCollectionRecord(queuedRows, lookupCode);
        if (queuedByLookup) {
          advanceCustomer = queuedByLookup;
        } else {
          advanceCustomer = await resolveAdvanceCollectionQueueCustomer(
            admin,
            scope,
            lookupCode,
          );
        }
        if (advanceCustomer) {
          queues = injectAdvanceCustomerIntoQueues(queues, advanceCustomer);
        }
      }
    }

    return Response.json({
      success: true,
      dueCustomers: queues.dueCustomers,
      notDueCustomers: queues.notDueCustomers,
      legalCustomers: queues.legalCustomers,
      advanceCustomer,
      salesScope: {
        hasAllAccess: scope.hasAllAccess,
        visibleSalesmanCodes: scope.visibleSalesmanCodes,
      },
      schedulerScope: {
        userId: scope.userId,
        canSeeAllSchedulers: scope.canSeeAllSchedulers,
        visibleSchedulerUserIds: scope.visibleSchedulerUserIds,
        visibleSchedulers: scope.visibleSchedulers,
      },
    });
  } catch (error) {
    console.error("Error fetching payment collections:", error);
    return Response.json(
      { success: false, error: error.message || "Unable to load payment collection queue" },
      { status: 400 }
    );
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete" },
        { status: 500 }
      );
    }

    const user = await getAuthUser(request);
    const formData = await request.formData();

    const customerCodeRaw = String(formData.get("customerCode") || "");
    const customerName = String(formData.get("customerName") || "").trim();
    let customerCode = canonicalCustomerCode(customerCodeRaw);

    const submission = parseClientSubmissionId(formData.get("clientSubmissionId"));
    if (!submission.valid) {
      return Response.json(
        { success: false, error: "Invalid collection submission id." },
        { status: 400 },
      );
    }
    const clientSubmissionId = submission.id;

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Replay before validation/uploads so a retry days later (e.g. next visit now in the past)
    // still resolves to the visit that was already saved.
    let submissionIdSupported = Boolean(clientSubmissionId);
    if (clientSubmissionId) {
      const replay = await findCollectionVisitBySubmissionId(admin, clientSubmissionId, user.id);
      submissionIdSupported = replay.supported;
      if (replay.row) {
        if (customerCode && !customerAccountCodesMatch(replay.row.customer_code, customerCode)) {
          return Response.json(
            { success: false, error: "This collection submission belongs to another customer." },
            { status: 409 },
          );
        }
        return Response.json(buildCollectionVisitReplayResponse(replay.row));
      }
    }
    const visitOutcome = String(formData.get("visitOutcome") || "").trim();
    const paymentStatus = String(formData.get("paymentStatus") || "").trim();
    const amountReceived = Number(formData.get("amountReceived") || 0);
    const receiptMode = String(formData.get("receiptMode") || "").trim();
    const nextVisitAt = String(formData.get("nextVisitAt") || "").trim();
    const remarkArabic = String(formData.get("remarkArabic") || "").trim();
    let remarkEnglish = String(formData.get("remarkEnglish") || "").trim();
    // Always re-translate from Arabic when present so English cannot stay stale
    // after the Arabic remark was updated (needsEnglishTranslation now always
    // returns true for non-empty Arabic).
    if (needsEnglishTranslation(remarkArabic, remarkEnglish)) {
      const previousEnglish = remarkEnglish;
      try {
        const translated = await Promise.race([
          translateText(remarkArabic, { from: "ar", to: "en" }),
          new Promise((resolve) => {
            setTimeout(() => resolve(""), 8000);
          }),
        ]);
        if (translated) {
          remarkEnglish = translated;
        } else if (!remarkEnglish || remarkEnglish === remarkArabic) {
          remarkEnglish = remarkArabic;
        } else {
          remarkEnglish = previousEnglish;
        }
      } catch {
        if (!remarkEnglish) remarkEnglish = remarkArabic;
      }
    }
    const nonPaymentReason = String(formData.get("nonPaymentReason") || "").trim();
    const legalNote = String(formData.get("legalNote") || "").trim();
    const latitudeRaw = formData.get("latitude");
    const longitudeRaw = formData.get("longitude");
    const gpsAccuracyRaw = formData.get("gpsAccuracyMeters");
    const latitude = latitudeRaw === null || latitudeRaw === undefined || latitudeRaw === ""
      ? null
      : Number(latitudeRaw);
    const longitude = longitudeRaw === null || longitudeRaw === undefined || longitudeRaw === ""
      ? null
      : Number(longitudeRaw);
    const gpsAccuracyMeters = gpsAccuracyRaw === null || gpsAccuracyRaw === undefined || gpsAccuracyRaw === ""
      ? null
      : Number(gpsAccuracyRaw);
    const summaryText = normalizeWhatsappSummaryText(
      formData.get("summaryText") || formData.get("whatsappMessage") || "",
    ).trim();
    const queuePriority = Number(formData.get("queuePriority") || 0);
    const probabilityScore = Number(formData.get("probabilityScore") || 0);
    const probabilityLabel = String(formData.get("probabilityLabel") || "").trim();
    const visitNumberForDay = Number(formData.get("visitNumberForDay") || 0);
    const customerGpsUpdateAccepted = String(formData.get("customerGpsUpdateAccepted") || "") === "1";

    if (!customerCode) throw new Error("Customer code is required");
    if (!visitOutcome) throw new Error("Please select visit outcome");

    const scope = await getSalesScope(admin, user.id);
    const requireGps = shouldRequireTransactionGps(scope.userRole);

    if (requireGps && (!Number.isFinite(latitude) || !Number.isFinite(longitude))) {
      throw new Error("GPS is required. Allow location access in the browser and try again.");
    }

    if (visitOutcome === "FUNDS_RECEIVED" && amountReceived <= 0) {
      throw new Error("Amount received is required for funds received outcome");
    }
    if (visitOutcome === "FUNDS_RECEIVED" && !receiptMode) {
      throw new Error("Mode of receipt is required for funds received outcome");
    }
    assertCollectionVisitRemark({
      paymentStatus,
      visitOutcome,
      remarkArabic,
      remarkEnglish,
    });
    // Resolve phone capture time before next-visit validation so a delayed offline
    // upload validates nextVisitAt against the visit's capture KSA day, not sync day.
    const savedAtIso = resolveCollectionVisitSavedAt({
      capturedAt: formData.get("capturedAt") || formData.get("savedAt") || "",
      summaryText,
    });
    const requiresNextVisit = paymentStatus !== "PAID" && visitOutcome !== "TRANSFER_TO_LEGAL";
    const validatedNextVisitAt = validateNextVisitDate(nextVisitAt, {
      required: requiresNextVisit,
      todayKey: resolveMinNextVisitDateKey(savedAtIso),
    });

    // Outstanding-queue customers, or sales-scope customers for advance / zero-outstanding saves.
    customerCode = await resolveCollectionSaveCustomerCode(admin, scope, customerCode);

    customerCode = await ensureCollectionCustomerRecord(admin, customerCode, customerName);

    // Handle file uploads for payment and receipt copies
    const paymentCopyFile = formData.get("paymentCopy");
    const receiptCopyFile = formData.get("receiptCopy");
    const hasFileUpload = (paymentCopyFile && paymentCopyFile.size > 0)
      || (receiptCopyFile && receiptCopyFile.size > 0);

    if (hasFileUpload) {
      await ensureAttachmentBucket(admin, ATTACHMENT_BUCKETS.collections);
    }

    async function storeCollectionCopy(kind, file) {
      if (!file || !(file.size > 0)) return null;
      const header = await sniffUploadHeader(file);
      try {
        const { stored, attachmentId } = await storeAttachment(admin, {
          category: kind === "receipt" ? ATTACHMENT_CATEGORIES.receiptCopy : ATTACHMENT_CATEGORIES.paymentCopy,
          keyInput: { customerCode, extension: storageExtension(file, header) },
          body: file,
          contentType: uploadContentType(file, header),
          originalFileName: file.name || "",
          customerCode,
          uploadedBy: user.id,
        });
        return { attachmentId, key: stored.key };
      } catch (storageError) {
        throw normalizeStorageError(storageError);
      }
    }

    const paymentCopy = await storeCollectionCopy("payment", paymentCopyFile);
    const receiptCopy = await storeCollectionCopy("receipt", receiptCopyFile);
    // Before the attachments migration, keep the object key (never a public URL) in the legacy column.
    const legacyCopyRef = (copy) => (copy && !copy.attachmentId ? copy.key : null);
    const paymentCopyUrl = legacyCopyRef(paymentCopy);
    const receiptCopyUrl = legacyCopyRef(receiptCopy);
    const copyAttachmentIds = [paymentCopy?.attachmentId, receiptCopy?.attachmentId].filter(Boolean);

    // Insert new collection visit. saved_at is the phone capture time resolved above.
    const existingVisitCount = await countCollectionVisitsForUserDay(
      admin,
      user.id,
      getKsaDateString(new Date(savedAtIso)),
    );
    const authoritativeVisitNumber = Math.max(visitNumberForDay, existingVisitCount + 1);
    let finalSummaryText = summaryText
      ? patchCollectionVisitSummaryEnglishRemark(summaryText, remarkEnglish)
      : summaryText;
    if (finalSummaryText && authoritativeVisitNumber !== visitNumberForDay) {
      finalSummaryText = patchCollectionVisitSummaryVisitNumber(
        finalSummaryText,
        authoritativeVisitNumber,
      );
    }

    // Recompute distance/waiting and working hours with the service role so prior
    // collection visits are visible even when client RLS cannot read them.
    if (finalSummaryText && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      try {
        const { data: customerRow } = await admin
          .from("customers")
          .select("customer_code,latitude,longitude")
          .eq("customer_code", customerCode)
          .maybeSingle();
        const location = { latitude, longitude };
        const customer = customerRow || {};
        const currentHoursEntry = buildCurrentWorkingHoursEntry({
          transactionType: "COLLECTION_VISIT",
          savedAt: savedAtIso,
          location,
          customer,
          customerCode,
        });
        const currentDayActivityEntry = buildCurrentDayActivityEntry({
          transactionType: "COLLECTION_VISIT",
          savedAt: savedAtIso,
          customer,
          customerCode,
          amountReceived,
          visitOutcome,
        });
        const [visitDistance, workingHours, dayActivity] = await Promise.all([
          loadVisitDistanceMetrics({
            supabase: admin,
            userId: user.id,
            location,
            customer,
            savedAt: savedAtIso,
          }),
          loadWorkingHoursTillMessage({
            supabase: admin,
            userId: user.id,
            savedAt: savedAtIso,
            currentEntry: currentHoursEntry,
          }),
          loadDayActivityTillMessage({
            supabase: admin,
            userId: user.id,
            savedAt: savedAtIso,
            currentEntry: currentDayActivityEntry,
          }),
        ]);
        finalSummaryText = patchCollectionVisitSummaryVisitDistance(finalSummaryText, visitDistance);
        finalSummaryText = patchWhatsappSummaryWorkingHours(finalSummaryText, workingHours);
        finalSummaryText = patchWhatsappSummaryDayActivity(finalSummaryText, dayActivity);
      } catch (distanceError) {
        console.warn("Unable to recompute visit distance for WhatsApp summary:", distanceError);
      }
    } else if (finalSummaryText) {
      try {
        const currentHoursEntry = buildCurrentWorkingHoursEntry({
          transactionType: "COLLECTION_VISIT",
          savedAt: savedAtIso,
          customerCode,
        });
        const currentDayActivityEntry = buildCurrentDayActivityEntry({
          transactionType: "COLLECTION_VISIT",
          savedAt: savedAtIso,
          customerCode,
          amountReceived,
          visitOutcome,
        });
        const [workingHours, dayActivity] = await Promise.all([
          loadWorkingHoursTillMessage({
            supabase: admin,
            userId: user.id,
            savedAt: savedAtIso,
            currentEntry: currentHoursEntry,
          }),
          loadDayActivityTillMessage({
            supabase: admin,
            userId: user.id,
            savedAt: savedAtIso,
            currentEntry: currentDayActivityEntry,
          }),
        ]);
        finalSummaryText = patchWhatsappSummaryWorkingHours(finalSummaryText, workingHours);
        finalSummaryText = patchWhatsappSummaryDayActivity(finalSummaryText, dayActivity);
      } catch (hoursError) {
        console.warn("Unable to recompute working hours for WhatsApp summary:", hoursError);
      }
    }

    const visitInsertBase = {
      customer_code: customerCode,
      visit_outcome: visitOutcome,
      payment_status: paymentStatus,
      amount_received: amountReceived,
      receipt_mode: receiptMode,
      next_visit_at: validatedNextVisitAt,
      remark_arabic: remarkArabic,
      remark_english: remarkEnglish,
      non_payment_reason: nonPaymentReason,
      payment_copy_url: paymentCopyUrl,
      receipt_copy_url: receiptCopyUrl,
      ...(paymentCopy?.attachmentId ? { payment_attachment_id: paymentCopy.attachmentId } : {}),
      ...(receiptCopy?.attachmentId ? { receipt_attachment_id: receiptCopy.attachmentId } : {}),
      summary_text: finalSummaryText || null,
      queue_priority: queuePriority > 0 ? queuePriority : null,
      probability_score: probabilityScore > 0 ? probabilityScore : null,
      probability_label: probabilityLabel || null,
      visit_number_for_day: authoritativeVisitNumber > 0 ? authoritativeVisitNumber : null,
      created_by: user.id,
      saved_at: savedAtIso,
    };

    const visitInsertWithGps = {
      ...visitInsertBase,
      latitude: Number.isFinite(latitude) ? latitude : null,
      longitude: Number.isFinite(longitude) ? longitude : null,
      gps_accuracy_meters: Number.isFinite(gpsAccuracyMeters) ? gpsAccuracyMeters : null,
    };

    let visitInsertRow = submissionIdSupported
      ? { ...visitInsertWithGps, client_submission_id: clientSubmissionId }
      : visitInsertWithGps;

    let insertData = null;
    let insertError = null;

    ({
      data: insertData,
      error: insertError,
    } = await admin
      .from("collection_visits")
      .insert(visitInsertRow)
      .select("id")
      .maybeSingle());

    if (insertError && submissionIdSupported && isMissingClientSubmissionColumnError(insertError)) {
      visitInsertRow = visitInsertWithGps;
      ({
        data: insertData,
        error: insertError,
      } = await admin
        .from("collection_visits")
        .insert(visitInsertRow)
        .select("id")
        .maybeSingle());
    }

    if (insertError && copyAttachmentIds.length > 0 && isMissingAttachmentSchemaError(insertError)) {
      const {
        payment_attachment_id: _paymentAttachmentId,
        receipt_attachment_id: _receiptAttachmentId,
        ...withoutAttachmentIds
      } = visitInsertRow;
      visitInsertRow = {
        ...withoutAttachmentIds,
        payment_copy_url: paymentCopy?.key || null,
        receipt_copy_url: receiptCopy?.key || null,
      };
      ({
        data: insertData,
        error: insertError,
      } = await admin
        .from("collection_visits")
        .insert(visitInsertRow)
        .select("id")
        .maybeSingle());
    }

    // Concurrent retry won the race: return its result instead of a second visit.
    if (insertError && submissionIdSupported && isUniqueViolationError(insertError)) {
      const replay = await findCollectionVisitBySubmissionId(admin, clientSubmissionId, user.id);
      if (replay.row) {
        return Response.json(buildCollectionVisitReplayResponse(replay.row));
      }
    }

    if (insertError) {
      if (isMissingColumnError(insertError)) {
        const {
          summary_text: _summaryText,
          queue_priority: _queuePriority,
          probability_score: _probabilityScore,
          probability_label: _probabilityLabel,
          visit_number_for_day: _visitNumberForDay,
          ...visitInsertWithoutMeta
        } = visitInsertRow;

        ({
          data: insertData,
          error: insertError,
        } = await admin
          .from("collection_visits")
          .insert(visitInsertWithoutMeta)
          .select("id")
          .maybeSingle());
      }
    }

    if (insertError) {
      if (isMissingColumnError(insertError)) {
        throw new Error("GPS columns are not applied in Supabase yet. Run sql/add_collection_visit_gps.sql in SQL Editor.");
      }
      if (isMissingTableError(insertError)) {
        throw new Error("Collection tables are not initialized in this environment yet.");
      }
      throw new Error(formatRouteError(insertError));
    }

    if (insertData?.id && (visitInsertRow.payment_attachment_id || visitInsertRow.receipt_attachment_id)) {
      await linkAttachmentsToEntity(admin, copyAttachmentIds, {
        entityType: ATTACHMENT_ENTITY_TYPES.collectionVisit,
        entityId: insertData.id,
      });
    }

    if (customerGpsUpdateAccepted && insertData?.id && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      const acceptedUpdateNote = buildGpsActivityNote(
        "CUSTOMER_GPS_UPDATE_ACCEPTED",
        { latitude, longitude, accuracy: Number.isFinite(gpsAccuracyMeters) ? gpsAccuracyMeters : null },
        {
          customer_code: customerCode,
          collection_visit_id: insertData?.id,
        },
      );
      const { error: acceptedUpdateError } = await admin.from("daily_activity_logs").insert({
        user_id: user.id,
        entry_type: "GPS_PING",
        note: acceptedUpdateNote,
      });
      if (acceptedUpdateError && !isMissingTableError(acceptedUpdateError)) {
        console.warn("Unable to record accepted customer GPS update for visit report:", acceptedUpdateError);
      }
    }

    // Update legal transfer if needed
    if (visitOutcome === "TRANSFER_TO_LEGAL") {
      const { error: legalError } = await admin
        .from("legal_transfers")
        .upsert({
          customer_code: customerCode,
          is_transferred: true,
          transferred_at: new Date().toISOString(),
          transferred_by: user.id,
          note: legalNote,
        }, { onConflict: "customer_code" });

      if (legalError) {
        if (isMissingTableError(legalError)) {
          throw new Error("Collection tables are not initialized in this environment yet.");
        }
        throw legalError;
      }
      after(async () => {
        try {
          await rebuildPreparedManagementReports(admin, { trigger: "legal", timeBudgetMs: 90000 });
        } catch (preparedError) {
          console.error("Prepared expected collection rebuild after legal transfer failed:", preparedError);
        }
      });
    }

    queueTransactionBossAlerts(admin, {
      actorUserId: user.id,
      transactionType: "COLLECTION_VISIT",
      referenceKey: `collection:${insertData?.id || customerCode}`,
      details: {
        customerCode,
        customerName,
        visitOutcome,
        referenceId: insertData?.id,
      },
    });

    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      await promoteEntryGpsToCustomerIfMissing(admin, {
        customerCode,
        latitude,
        longitude,
        actor: {
          id: user.id,
          email: user.email,
          role: scope.userRole,
        },
      });
    }

    return Response.json({
      success: true,
      message: "Collection visit saved successfully",
      visitId: insertData?.id,
      gpsCaptured: Number.isFinite(latitude) && Number.isFinite(longitude),
      summaryText: finalSummaryText || null,
      visitNumberForDay: authoritativeVisitNumber > 0 ? authoritativeVisitNumber : null,
    });
  } catch (error) {
    console.error("Error saving collection visit:", error);
    return Response.json(
      { success: false, error: formatRouteError(error) },
      { status: 400 }
    );
  }
}

export async function PATCH(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete" },
        { status: 500 },
      );
    }

    const user = await getAuthUser(request);
    const body = await request.json();
    let customerCode = canonicalCustomerCode(body.customerCode || "");
    const action = String(body.action || "transfer").trim().toLowerCase();
    const note = String(body.note || "").trim();
    const latitude = body.latitude === null || body.latitude === undefined || body.latitude === ""
      ? null
      : Number(body.latitude);
    const longitude = body.longitude === null || body.longitude === undefined || body.longitude === ""
      ? null
      : Number(body.longitude);

    if (!customerCode) throw new Error("Customer code is required");

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const scope = await getSalesScope(admin, user.id);
    // Legal remove is an office action for admin/manager — do not block on GPS.
    // Field transfers still require GPS for collectors/salesmen.
    const requireGps = action === "remove"
      ? shouldRequireGpsAccessGate(scope.userRole)
      : shouldRequireTransactionGps(scope.userRole);

    if (requireGps && (!Number.isFinite(latitude) || !Number.isFinite(longitude))) {
      throw new Error("GPS is required. Allow location access in the browser and try again.");
    }

    if (action === "remove") {
      // Skip rebuilding the full outstanding queue — that often exceeds the
      // browser's short PATCH timeout and leaves the legal row undeleted.
      const { data: legalRows, error: legalLookupError } = await admin
        .from("legal_transfers")
        .select("customer_code,is_transferred");

      if (legalLookupError) {
        if (isMissingTableError(legalLookupError)) {
          throw new Error("Collection tables are not initialized in this environment yet.");
        }
        throw legalLookupError;
      }

      // Delete every matching account-code variant (e.g. 1468 and 1468C). Leaving
      // a sibling row behind keeps the customer on the Legal tab after remove.
      const deleteCodes = findAllLegalTransferCustomerCodes(legalRows || [], customerCode);
      if (deleteCodes.length === 0) {
        throw new Error("This customer is not in the legal queue.");
      }

      if (!scope.hasAllAccess) {
        const records = await fetchOutstandingAndCollectionRecords(admin, scope);
        const matchedRecord = findScopedCollectionRecord(records, customerCode)
          || deleteCodes
            .map((code) => findScopedCollectionRecord(records, code))
            .find(Boolean);
        if (!matchedRecord) {
          throw new Error("You do not have access to this customer");
        }
        customerCode = matchedRecord.customer_code;
      }

      const { error } = await admin
        .from("legal_transfers")
        .delete()
        .in("customer_code", deleteCodes);

      if (error) {
        if (isMissingTableError(error)) {
          throw new Error("Collection tables are not initialized in this environment yet.");
        }
        throw error;
      }
    } else if (action === "transfer") {
      const records = await fetchOutstandingAndCollectionRecords(admin, scope);
      const matchedRecord = findScopedCollectionRecord(records, customerCode);
      if (!scope.hasAllAccess) {
        if (!matchedRecord) {
          throw new Error("You do not have access to this customer");
        }
        customerCode = matchedRecord.customer_code;
      } else if (matchedRecord) {
        customerCode = matchedRecord.customer_code;
      }

      const transferCode = await ensureCollectionCustomerRecord(
        admin,
        customerCode,
        String(body.customerName || "").trim(),
      );
      const { error } = await admin
        .from("legal_transfers")
        .upsert({
          customer_code: transferCode,
          is_transferred: true,
          transferred_at: new Date().toISOString(),
          transferred_by: user.id,
          note: note || "Transferred to legal",
        }, { onConflict: "customer_code" });

      if (error) {
        if (isMissingTableError(error)) {
          throw new Error("Collection tables are not initialized in this environment yet.");
        }
        throw error;
      }
    } else {
      throw new Error("Unsupported legal transfer action");
    }

    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      const gpsNote = buildGpsActivityNote(
        action === "remove" ? "LEGAL_TRANSFER_REMOVE" : "LEGAL_TRANSFER",
        {
          latitude,
          longitude,
          accuracy: Number(body.gpsAccuracyMeters) || null,
        },
        {
          customer_code: customerCode,
          platform: normalizeGpsCapturePlatform(body?.platform),
        },
      );

      const { error: gpsLogError } = await admin.from("daily_activity_logs").insert({
        user_id: user.id,
        entry_type: "GPS_PING",
        note: gpsNote,
      });

      if (gpsLogError && !isMissingTableError(gpsLogError)) {
        throw gpsLogError;
      }
    }

    after(async () => {
      try {
        await rebuildPreparedManagementReports(admin, { trigger: "legal", timeBudgetMs: 90000 });
      } catch (preparedError) {
        console.error("Prepared expected collection rebuild after legal transfer failed:", preparedError);
      }
    });

    queueTransactionBossAlerts(admin, {
      actorUserId: user.id,
      transactionType: action === "remove" ? "LEGAL_TRANSFER_REMOVE" : "LEGAL_TRANSFER",
      referenceKey: `legal:${customerCode}:${action}:${Date.now()}`,
      details: {
        customerCode,
      },
    });

    return Response.json({ success: true });
  } catch (error) {
    console.error("Error updating legal transfer:", error);
    return Response.json(
      { success: false, error: error.message || "Unable to update legal transfer status" },
      { status: 400 },
    );
  }
}
