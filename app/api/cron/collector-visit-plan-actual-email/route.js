import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { runCollectorVisitPlanActualEmail } from "../../../lib/collectorVisitPlanServer.js";

export const runtime = "nodejs";
export const maxDuration = 300;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function createAdminClient() {
  return createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function readParams(request) {
  const url = new URL(request.url);
  const query = {
    date: url.searchParams.get("date") || "",
    force: url.searchParams.get("force") || "",
    dryRun: url.searchParams.get("dryRun") || "",
    to: url.searchParams.get("to") || "",
  };
  if (String(request.method || "").toUpperCase() === "GET") return query;
  try {
    const body = await request.json();
    return {
      date: body?.date || query.date,
      force: body?.force ?? query.force,
      dryRun: body?.dryRun ?? query.dryRun,
      to: body?.to || query.to,
    };
  } catch {
    return query;
  }
}

function truthy(value) {
  return ["1", "true", "yes"].includes(String(value || "").trim().toLowerCase());
}

async function handleRequest(request) {
  try {
    if (!isCronAuthorized(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }
    const params = await readParams(request);
    const admin = createAdminClient();
    const result = await runCollectorVisitPlanActualEmail(admin, {
      force: truthy(params.force),
      dryRun: truthy(params.dryRun),
      reportDate: params.date,
      to: params.to,
    });
    return NextResponse.json(result, { status: result.success === false ? 500 : 200 });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error?.message || "Collector plan vs visits email failed." },
      { status: 500 },
    );
  }
}

export async function POST(request) {
  return handleRequest(request);
}

export async function GET(request) {
  return handleRequest(request);
}
