import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRole, isManagementRole } from "../../lib/moduleAccess.js";
import {
  evaluateSalesmanStaleOrderSubmitBlock,
  loadStaleOrderSubmitBlockAdminOverview,
  mutateStaleOrderSubmitBlockPolicy,
} from "../../lib/staleOrderSubmitBlockServer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(payload, status = 200) {
  return NextResponse.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function resolveCaller(request) {
  if (!supabaseUrl || !serviceKey) {
    throw Object.assign(new Error("Server configuration is incomplete."), { status: 500 });
  }
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw Object.assign(new Error("Please login again."), { status: 401 });
  }
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error } = await admin.auth.getUser(authHeader.slice(7));
  if (error || !user) {
    throw Object.assign(new Error("Please login again."), { status: 401 });
  }
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.is_active === false) {
    throw Object.assign(new Error("Your account is inactive."), { status: 403 });
  }
  return { admin, user, profile };
}

export async function GET(request) {
  try {
    const { admin, user, profile } = await resolveCaller(request);
    const url = new URL(request.url);
    const wantAdmin = ["1", "true", "yes"].includes(String(url.searchParams.get("admin") || "").trim().toLowerCase());

    if (wantAdmin) {
      if (!isManagementRole(profile.role)) {
        return json({ success: false, error: "Only admin or manager can view rollout controls." }, 403);
      }
      const overview = await loadStaleOrderSubmitBlockAdminOverview(admin);
      return json({
        success: true,
        canManage: isAdminRole(profile.role),
        ...overview,
      });
    }

    const status = await evaluateSalesmanStaleOrderSubmitBlock(admin, {
      userId: user.id,
      profile,
    });
    return json({
      success: true,
      ...status,
    });
  } catch (error) {
    const status = Number(error?.status) || 500;
    return json({
      success: false,
      error: error?.message || "Unable to load stale-customer order block status.",
    }, status);
  }
}

export async function POST(request) {
  try {
    const { admin, profile } = await resolveCaller(request);
    if (!isAdminRole(profile.role)) {
      return json({
        success: false,
        error: "Only admin can change stale-customer order block settings.",
      }, 403);
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || "").trim().toLowerCase();
    if (!["set_salesman", "set_all", "set_same_day_bypass"].includes(action)) {
      return json({ success: false, error: "Invalid action." }, 400);
    }

    const actor = String(profile.salesman_name || profile.salesman_code || profile.id || "admin").trim();
    const policy = await mutateStaleOrderSubmitBlockPolicy(admin, {
      action,
      userId: body?.userId,
      salesmanCode: body?.salesmanCode,
      enabled: body?.enabled,
      enabledForAll: body?.enabledForAll,
      bypass: body?.bypass,
      note: body?.note,
    }, { actor });

    const overview = await loadStaleOrderSubmitBlockAdminOverview(admin);
    return json({
      success: true,
      canManage: true,
      policy,
      salesmen: overview.salesmen,
      date: overview.date,
    });
  } catch (error) {
    const status = Number(error?.status) || 500;
    return json({
      success: false,
      error: error?.message || "Unable to update stale-customer order block settings.",
    }, status);
  }
}
