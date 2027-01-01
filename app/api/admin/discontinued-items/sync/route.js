import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../../lib/cronAuth.js";
import { isCollectionOnlyAccess } from "../../../../lib/moduleAccess.js";
import { syncDiscontinuedItemsFromItemMasterSheet } from "../../../../lib/discontinuedItemsSheetSync.js";
import { rebuildPreparedManagementReports } from "../../../../lib/preparedManagementReportsServer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(payload, status = 200) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function requireManager(admin, request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { error: json({ success: false, error: "Please login again." }, 401) };
  }

  const token = authHeader.slice(7);
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) {
    return { error: json({ success: false, error: "Please login again." }, 401) };
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code")
    .eq("id", user.id)
    .single();

  const role = String(profile?.role || "").toLowerCase().replace(/_/g, "-");
  const allowed = ["admin", "report-user", "manager", "invoice-maker"].includes(role);
  if (
    profileError
    || !profile
    || !allowed
    || isCollectionOnlyAccess({ role, salesmanCode: profile.salesman_code })
  ) {
    return {
      error: json({
        success: false,
        error: "Only admin, manager, or invoice maker can sync discontinued items.",
      }, 403),
    };
  }

  return { user, profile, role };
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (!isCronAuthorized(request)) {
      const access = await requireManager(admin, request);
      if (access.error) return access.error;
    }

    const result = await syncDiscontinuedItemsFromItemMasterSheet(admin);
    try {
      await rebuildPreparedManagementReports(admin, { trigger: "discontinued", timeBudgetMs: 90000 });
    } catch (preparedError) {
      console.error("Prepared management reports after discontinued sheet sync failed:", preparedError);
    }
    return json({
      success: true,
      items: result.master.items,
      master: result.master,
      summary: result.summary,
      updatedAt: result.updatedAt,
      sheetId: result.sheetId,
      sheetGid: result.sheetGid,
      source: result.source,
      configured: true,
    });
  } catch (error) {
    console.error("Admin discontinued items sheet sync failed:", error?.message || error);
    return json({
      success: false,
      error: error?.message || "Unable to sync discontinued items from the item master sheet.",
    }, 500);
  }
}
