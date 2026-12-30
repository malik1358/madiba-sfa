import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { resolveSalesScopeForUserId } from "../user/sales-scope/route.js";
import {
  canAccessProspectRecord,
  canAccessProspectSalesmanCode,
  findProspectByOfflineId,
  insertProspectWithColumnFallback,
  listProspectsWithOrdersForScope,
  normalizeProspectSalesmanCode,
  resolveProspectCustomerCode,
  withOfflineIdRemarks,
} from "../../lib/prospects.js";
import { linkProspectToCustomer, findProspectLinkCustomerSuggestions } from "../../lib/prospectCustomerLink.js";
import { validateNextVisitDate } from "../../lib/nextVisitDate.js";
import {
  findCustomersByMobile,
  formatExistingCustomerDuplicateMessage,
  isValidKsaMobile,
  normalizeKsaMobile,
} from "../../lib/customerContact.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function createAdminClient() {
  return createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function resolveRequestScope(request) {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    throw new Error("Not authenticated");
  }

  const admin = createAdminClient();
  const token = authHeader.replace("Bearer ", "");
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    throw new Error("Invalid login session");
  }

  const scope = await resolveSalesScopeForUserId(admin, user.id);
  return { admin, user, scope, token };
}

function resolveSalesmanCode(scope, requestedCode) {
  const normalizedRequest = normalizeProspectSalesmanCode(requestedCode);
  const ownCode = normalizeProspectSalesmanCode(scope.currentSalesmanCode);

  if (!normalizedRequest) {
    return ownCode;
  }

  if (canAccessProspectSalesmanCode(scope, normalizedRequest)) {
    return normalizedRequest;
  }

  throw new Error("You do not have permission to register prospects for this salesman.");
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const { admin, user, scope } = await resolveRequestScope(request);
    const url = new URL(request.url);
    const linkSuggestionsFor = Number(url.searchParams.get("linkSuggestionsFor"));
    const offlineId = String(url.searchParams.get("offlineId") || "").trim();

    if (offlineId) {
      const prospect = await findProspectByOfflineId(admin, offlineId);
      if (!prospect?.id) {
        return NextResponse.json({ success: true, found: false });
      }
      if (!canAccessProspectRecord(scope, prospect, user.id)) {
        return NextResponse.json({ success: false, error: "You do not have access to this prospect." }, { status: 403 });
      }
      return NextResponse.json({
        success: true,
        found: true,
        prospect,
        customerCode: resolveProspectCustomerCode(prospect),
        customerName: prospect.company_name || prospect.shop_name || prospect.customer_name || "",
      });
    }

    if (Number.isFinite(linkSuggestionsFor) && linkSuggestionsFor > 0) {
      let prospect = null;
      let prospectError = null;
      ({ data: prospect, error: prospectError } = await admin
        .from("prospects")
        .select("id,salesman_code,company_name,shop_name,customer_name,latitude,longitude,city,area,status,converted_customer_code,created_by")
        .eq("id", linkSuggestionsFor)
        .maybeSingle());

      if (prospectError && /created_by/i.test(String(prospectError.message || ""))) {
        ({ data: prospect, error: prospectError } = await admin
          .from("prospects")
          .select("id,salesman_code,company_name,shop_name,customer_name,latitude,longitude,city,area,status,converted_customer_code")
          .eq("id", linkSuggestionsFor)
          .maybeSingle());
      }

      if (prospectError) throw prospectError;
      if (!prospect?.id) {
        return NextResponse.json({ success: false, error: "Prospect not found." }, { status: 404 });
      }

      if (!canAccessProspectRecord(scope, prospect, user.id)) {
        return NextResponse.json({ success: false, error: "You do not have access to this prospect." }, { status: 403 });
      }

      const suggestions = await findProspectLinkCustomerSuggestions(admin, prospect, scope);

      return NextResponse.json({
        success: true,
        suggestions,
      });
    }

    const prospects = await listProspectsWithOrdersForScope(admin, scope, {
      createdByUserId: user.id,
    });

    return NextResponse.json({
      success: true,
      prospects,
      count: prospects.length,
    });
  } catch (error) {
    const message = String(error?.message || "Unable to load prospects.");
    const status = message.includes("authenticated") || message.includes("login session") ? 401 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const { admin, user, scope } = await resolveRequestScope(request);
    const body = await request.json().catch(() => ({}));

    const salesmanCode = resolveSalesmanCode(scope, body.salesman_code);
    const companyName = String(body.company_name || "").trim();
    if (!companyName) {
      return NextResponse.json({ success: false, error: "Company name is required." }, { status: 400 });
    }

    const offlineId = String(body.offline_id || "").trim();
    // The phone can resend a prospect whose first reply was lost.
    const alreadySaved = offlineId ? await findProspectByOfflineId(admin, offlineId) : null;
    if (alreadySaved?.id) {
      if (!canAccessProspectRecord(scope, alreadySaved, user.id)) {
        return NextResponse.json({ success: false, error: "You do not have access to this prospect." }, { status: 403 });
      }
      return NextResponse.json({
        success: true,
        data: { ...alreadySaved, offline_id: offlineId },
        removedColumns: [],
      });
    }
    const mobile = normalizeKsaMobile(body.mobile) || String(body.mobile || "").trim() || null;
    if (isValidKsaMobile(mobile)) {
      const existingCustomers = await findCustomersByMobile(admin, mobile);
      if (existingCustomers.length > 0) {
        const existingCustomer = existingCustomers[0];
        return NextResponse.json({
          success: false,
          error: formatExistingCustomerDuplicateMessage({ customer: existingCustomer }),
          existingCustomer,
        }, { status: 409 });
      }
    }

    const payload = {
      company_name: companyName,
      company_name_ar: String(body.company_name_ar || "").trim() || null,
      contact_person: String(body.contact_person || "").trim() || null,
      mobile,
      city: String(body.city || "").trim() || null,
      area: String(body.area || "").trim() || null,
      latitude: body.latitude == null ? null : Number(body.latitude),
      longitude: body.longitude == null ? null : Number(body.longitude),
      salesman_code: salesmanCode,
      created_by: user.id,
      remarks: withOfflineIdRemarks(body.remarks, offlineId),
      offline_id: offlineId || null,
    };

    const { data, removedColumns } = await insertProspectWithColumnFallback(admin, payload);

    return NextResponse.json({
      success: true,
      data: {
        ...data,
        offline_id: offlineId || data?.offline_id || null,
        created_by: data?.created_by || user.id,
      },
      removedColumns,
    });
  } catch (error) {
    const message = String(error?.message || "Unable to register prospect.");
    const status = message.includes("authenticated") || message.includes("login session") ? 401 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function PATCH(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const { admin, user, scope } = await resolveRequestScope(request);
    const body = await request.json().catch(() => ({}));
    const prospectId = Number(body.id);
    const offlineId = String(body.offline_id || "").trim();
    let existing = null;

    if (Number.isFinite(prospectId) && prospectId > 0) {
      let data = null;
      let loadError = null;
      ({ data, error: loadError } = await admin
        .from("prospects")
        .select("id,salesman_code,created_by")
        .eq("id", prospectId)
        .maybeSingle());
      if (loadError && /created_by/i.test(String(loadError.message || ""))) {
        ({ data, error: loadError } = await admin
          .from("prospects")
          .select("id,salesman_code")
          .eq("id", prospectId)
          .maybeSingle());
      }
      if (loadError) throw loadError;
      existing = data;
    }

    if (!existing?.id && offlineId) {
      existing = await findProspectByOfflineId(admin, offlineId);
    }

    if (!existing?.id) {
      return NextResponse.json({ success: false, error: "Prospect not found." }, { status: 404 });
    }

    if (!canAccessProspectRecord(scope, existing, user.id)) {
      return NextResponse.json({ success: false, error: "You do not have access to this prospect." }, { status: 403 });
    }

    const action = String(body.action || "schedule_follow_up").trim().toLowerCase();
    if (action === "link_customer") {
      const customerCode = String(body.customer_code || "").trim();
      const result = await linkProspectToCustomer(admin, {
        prospectId: existing.id,
        customerCode,
        copyGps: body.copy_gps !== false,
        overwriteCustomerGps: Boolean(body.overwrite_customer_gps),
      });

      return NextResponse.json({
        success: true,
        data: result.prospect,
        linkedCustomer: {
          customer_code: result.customerCode,
          customer_name: result.customer.customer_name,
          gpsCopied: result.gpsCopied,
        },
      });
    }

    if (action === "reject" || action === "foreclose") {
      const remarksNote = String(body.remarks || "").trim();
      const updatePayload = { status: "REJECTED", follow_up_date: null };
      if (remarksNote) {
        const { data: currentRow } = await admin
          .from("prospects")
          .select("remarks")
          .eq("id", existing.id)
          .maybeSingle();
        const existingRemarks = String(currentRow?.remarks || "").trim();
        updatePayload.remarks = [existingRemarks, remarksNote].filter(Boolean).join("\n");
      }

      const { data, error: updateError } = await admin
        .from("prospects")
        .update(updatePayload)
        .eq("id", existing.id)
        .select("id,status,follow_up_date,salesman_code,remarks")
        .single();

      if (updateError) throw updateError;

      return NextResponse.json({ success: true, data });
    }

    const followUpDate = validateNextVisitDate(body.follow_up_date, { required: true });

    const { data, error: updateError } = await admin
      .from("prospects")
      .update({ status: "FOLLOW_UP", follow_up_date: followUpDate })
      .eq("id", existing.id)
      .select("id,status,follow_up_date,salesman_code")
      .single();

    if (updateError) throw updateError;

    return NextResponse.json({ success: true, data });
  } catch (error) {
    const message = String(error?.message || "Unable to update prospect.");
    const status = message.includes("authenticated") || message.includes("login session") ? 401 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
