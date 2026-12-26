import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { runCollectionCaptureTimeCorrection } from "../../../lib/collectionCaptureTimeCorrectionServer.js";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readParams(request) {
  const url = new URL(request.url);
  let body = {};
  if (request.method !== "GET") {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const applyRaw = body?.apply ?? url.searchParams.get("apply") ?? "";
  const apply = applyRaw === true || applyRaw === "1" || applyRaw === "true";
  const payrollMonth = String(body?.payrollMonth || url.searchParams.get("payrollMonth") || "2026-12").slice(0, 7);
  return { apply, payrollMonth };
}

async function handle(request) {
  if (!isCronAuthorized(request)) return json({ success: false, error: "Unauthorized" }, 401);
  if (!supabaseUrl || !serviceKey) return json({ success: false, error: "Server configuration is incomplete." }, 500);
  try {
    const params = await readParams(request);
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await runCollectionCaptureTimeCorrection(admin, params);
    return json({ success: true, ...result });
  } catch (error) {
    return json({ success: false, error: error?.message || "Capture-time correction failed." }, 500);
  }
}

export async function GET(request) {
  return handle(request);
}

export async function POST(request) {
  return handle(request);
}
