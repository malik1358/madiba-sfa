import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { canViewManagementReports } from "../../lib/moduleAccess.js";
import { simulateCustomerAnnualRebate } from "../../lib/annualRebateSchemeServer.js";
import { servePreparedManagementReport } from "../../lib/preparedManagementReportsServer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function json(payload, status = 200) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }

    const admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const header = request.headers.get("authorization") || "";
    if (!header.startsWith("Bearer ")) {
      return json({ success: false, error: "Please login again." }, 401);
    }

    const { data: { user }, error } = await admin.auth.getUser(header.slice(7));
    if (error || !user) {
      return json({ success: false, error: "Please login again." }, 401);
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role,is_active")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;
    if (profile?.is_active === false || !canViewManagementReports(profile?.role)) {
      return json({
        success: false,
        error: "This report is available to admin, manager, and invoice maker.",
      }, 403);
    }

    const params = new URL(request.url).searchParams;
    const year = Number(params.get("year") || "2026");
    if (!Number.isFinite(year) || year < 2000 || year > 2100) {
      return json({ success: false, error: "year must be a valid calendar year." }, 400);
    }

    const customerCode = String(params.get("customerCode") || params.get("customer") || "").trim();
    if (customerCode) {
      const detail = await simulateCustomerAnnualRebate(admin, { customerCode, year });
      return json({ success: true, mode: "customer", ...detail });
    }

    const onlyWithRebate = ["1", "true", "yes"].includes(
      String(params.get("onlyWithRebate") || "").trim().toLowerCase(),
    );
    const report = await servePreparedManagementReport(admin, "annualRebate", {
      year,
      onlyWithRebate,
    });
    return json({ success: true, mode: "outstanding", ...report });
  } catch (error) {
    console.error("Annual rebate report failed:", error?.message || error);
    return json({
      success: false,
      error: error?.message || "Unable to load annual rebate report.",
    }, 500);
  }
}
