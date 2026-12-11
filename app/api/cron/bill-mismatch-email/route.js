import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { formatSupabaseError, withJwtClockSkewRetry } from "../../../lib/dailySalesmanResumeServer.js";
import { runBillMismatchEmailCycle } from "../../../lib/billMismatchEmailServer.js";
import { teamEmailWindowSkip } from "../../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 180;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function createAdminClient() {
  return createClient(supabaseUrl, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

async function readParams(request) {
  const url = new URL(request.url);
  const fromQuery = {
    force: url.searchParams.get("force"),
    to: url.searchParams.get("to") || "",
    trigger: url.searchParams.get("trigger") || "",
  };
  if (String(request.method || "").toUpperCase() === "GET") return fromQuery;
  try {
    const body = await request.json();
    return {
      force: body?.force ?? fromQuery.force,
      to: body?.to || fromQuery.to,
      trigger: body?.trigger || fromQuery.trigger,
    };
  } catch {
    return fromQuery;
  }
}

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

async function handleRequest(request) {
  try {
    if (!isCronAuthorized(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const { force, to, trigger } = await readParams(request);
    const forced = truthyFlag(force);
    const held = teamEmailWindowSkip(new Date(), {
      bypass: Boolean(String(to || "").trim() || forced),
    });
    if (held) return NextResponse.json(held);

    const resolvedTrigger = String(trigger || "").trim()
      || (String(to || "").trim() || forced ? "manual" : "cron");

    const result = await withJwtClockSkewRetry(async () => {
      const admin = createAdminClient();
      return runBillMismatchEmailCycle(admin, {
        force: forced,
        trigger: resolvedTrigger,
        env: {
          ...process.env,
          ...(forced ? { BILL_MISMATCH_EMAIL_FORCE: "true" } : {}),
          ...(String(to || "").trim() ? { BILL_MISMATCH_EMAIL_TEST_TO: String(to).trim() } : {}),
        },
      });
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: formatSupabaseError(error) || "Bill mismatch email cycle failed.",
      },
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
