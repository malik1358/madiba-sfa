import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { rebuildPreparedManagementReports } from "../../../lib/preparedManagementReportsServer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function json(payload, status = 200) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function handle(request) {
  try {
    if (!isCronAuthorized(request)) {
      return json({ success: false, error: "Unauthorized." }, 401);
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      return json({ success: false, error: "Server configuration is incomplete." }, 500);
    }
    const admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const requestUrl = new URL(request.url);
    const force = ["1", "true", "yes"].includes(String(requestUrl.searchParams.get("force") || "").toLowerCase());
    const result = await rebuildPreparedManagementReports(admin, {
      trigger: "cron",
      force,
      timeBudgetMs: 240000,
    });
    return json({ success: result.failed.length === 0, ...result }, result.failed.length ? 500 : 200);
  } catch (error) {
    console.error("Prepared report rebuild failed:", error?.message || error);
    return json({
      success: false,
      error: error?.message || "Unable to rebuild prepared reports.",
    }, 500);
  }
}

export async function GET(request) {
  return handle(request);
}

export async function POST(request) {
  return handle(request);
}
