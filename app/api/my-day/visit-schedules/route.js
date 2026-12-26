import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { resolveSalesScopeForUserId } from "../../user/sales-scope/route.js";
import { loadVisitSchedulesFromLatestReports } from "../../../lib/myDayPlannerLoad.js";
import { applyCustomerSalesmanScopeFilter } from "../../../lib/customerSalesmanAssignment.js";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

function getBearerToken(request) {
  const authHeader = request.headers.get("authorization") || "";
  return authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
}

async function loadVisibleCustomerCodes(admin, scope) {
  let query = admin
    .from("customers")
    .select("customer_code")
    .eq("is_active", true)
    .limit(2000);

  if (!scope?.hasAllAccess) {
    query = applyCustomerSalesmanScopeFilter(
      query,
      scope.customerVisibleSalesmanCodes || scope.visibleSalesmanCodes || [],
    );
  }

  const { data, error } = await query;
  if (error) throw error;

  const sharedCodes = (scope.sharedCustomerCodes || [])
    .map((code) => normalizeCode(code))
    .filter(Boolean);

  return [...new Set([
    ...(data || []).map((row) => normalizeCode(row?.customer_code)).filter(Boolean),
    ...sharedCodes,
  ])];
}

export async function GET(request) {
  return loadSchedules(request, null);
}

export async function POST(request) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  return loadSchedules(request, body);
}

async function loadSchedules(request, body) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);
    if (userError || !user) {
      return NextResponse.json({ success: false, error: "Invalid login session" }, { status: 401 });
    }

    const scope = await resolveSalesScopeForUserId(admin, user.id);
    const requestedCodes = [...new Set(
      [
        ...(Array.isArray(body?.customerCodes) ? body.customerCodes : []),
        ...(Array.isArray(body?.customer_codes) ? body.customer_codes : []),
      ]
        .map((code) => normalizeCode(code))
        .filter(Boolean),
    )];

    const visibleCodes = await loadVisibleCustomerCodes(admin, scope);
    const visibleSet = new Set(visibleCodes);
    const customerCodes = requestedCodes.length > 0
      ? requestedCodes.filter((code) => scope.hasAllAccess || visibleSet.has(code))
      : visibleCodes;

    const schedules = await loadVisitSchedulesFromLatestReports(admin, customerCodes);

    return NextResponse.json({
      success: true,
      schedules,
      count: schedules.length,
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error.message || "Unable to load visit schedules." },
      { status: 500 },
    );
  }
}
