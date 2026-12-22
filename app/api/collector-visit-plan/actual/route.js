import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { loadCollectorPlanActualView } from "../../../lib/collectorVisitPlanServer.js";
import { buildModuleAccess } from "../../../lib/moduleAccess.js";
import { loadRoleModuleMatrix } from "../../../lib/roleModuleAccessServer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function json(payload, status = 200) {
  return NextResponse.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return json({ success: false, error: "Server configuration is incomplete." }, 500);

    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const header = request.headers.get("authorization") || "";
    if (!header.startsWith("Bearer ")) return json({ success: false, error: "Please login again." }, 401);

    const { data: { user }, error } = await admin.auth.getUser(header.slice(7));
    if (error || !user) return json({ success: false, error: "Please login again." }, 401);

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role,is_active,salesman_code,salesman_name,email,report_email")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;
    if (profile?.is_active === false) {
      return json({ success: false, error: "You do not have access to this plan." }, 403);
    }

    const { matrix } = await loadRoleModuleMatrix(admin);
    const access = buildModuleAccess({
      role: profile?.role,
      salesmanCode: profile?.salesman_code,
      salesmanName: profile?.salesman_name,
      userId: user.id,
      email: user.email || profile?.email || profile?.report_email || "",
      collectionOnlyMetadata: Boolean(
        user.user_metadata?.collection_only || user.app_metadata?.collection_only,
      ),
      roleModuleMatrix: matrix,
    });
    if (!access.canAccess("collectorVisitPlan")) {
      return json({ success: false, error: "You do not have access to this plan." }, 403);
    }

    const reportDate = new URL(request.url).searchParams.get("date") || "";
    const view = await loadCollectorPlanActualView(admin, { reportDate });
    return json(view);
  } catch (error) {
    console.error("Collector plan vs visits failed:", error?.message || error);
    return json({ success: false, error: "Unable to load plan versus visits." }, 500);
  }
}
