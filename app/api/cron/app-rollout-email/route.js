import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { runAppRolloutEmailCycle } from "../../../lib/appRolloutEmail.js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { teamEmailWindowSkip } from "../../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 120;

function truthyFlag(value) {
  return ["1", "true", "yes"].includes(String(value ?? "").trim().toLowerCase());
}

async function readParams(request) {
  const url = new URL(request.url);
  const body = String(request.method || "").toUpperCase() === "GET" ? {} : await request.json().catch(() => ({}));
  return {
    force: truthyFlag(body?.force ?? url.searchParams.get("force")),
    to: String(body?.to || url.searchParams.get("to") || "").trim(),
  };
}

async function handleRequest(request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Server configuration is incomplete.");
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { force, to } = await readParams(request);
    const held = teamEmailWindowSkip(new Date(), { bypass: force || Boolean(to) });
    if (held) return NextResponse.json(held);
    const result = await runAppRolloutEmailCycle(admin, { force, testTo: to });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "App rollout email failed." }, { status: 500 });
  }
}

export const GET = handleRequest;
export const POST = handleRequest;
