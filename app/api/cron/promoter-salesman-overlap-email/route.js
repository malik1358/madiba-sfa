import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { formatSupabaseError, withJwtClockSkewRetry } from "../../../lib/dailySalesmanResumeServer.js";
import {
  resolvePromoterSalesmanOverlapRouteTrigger,
  runPromoterSalesmanOverlapEmailCycle,
} from "../../../lib/promoterSalesmanOverlapEmailServer.js";
import { scheduledPreviousDayEmailDates, teamEmailWindowSkip } from "../../../lib/workdayActivity.js";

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
  const queryDate = url.searchParams.get("date");
  const queryForce = url.searchParams.get("force");
  const queryTo = url.searchParams.get("to");
  const queryTrigger = url.searchParams.get("trigger");
  if (String(request.method || "").toUpperCase() === "GET") {
    return {
      date: queryDate || "",
      force: queryForce,
      to: queryTo || "",
      trigger: queryTrigger || "",
    };
  }

  try {
    const body = await request.json();
    return {
      date: body?.date || queryDate || "",
      force: body?.force ?? queryForce,
      to: body?.to || queryTo || "",
      trigger: body?.trigger || queryTrigger || "",
    };
  } catch {
    return {
      date: queryDate || "",
      force: queryForce,
      to: queryTo || "",
      trigger: queryTrigger || "",
    };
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

    const { date, force, to, trigger } = await readParams(request);
    const forced = truthyFlag(force);
    const held = teamEmailWindowSkip(new Date(), {
      bypass: Boolean(String(to || "").trim() || forced),
    });
    if (held) return NextResponse.json(held);

    const explicitDate = String(date || "").trim();
    const dates = explicitDate ? [explicitDate] : scheduledPreviousDayEmailDates();

    const routeTrigger = resolvePromoterSalesmanOverlapRouteTrigger({ date, force, to, trigger });
    const runs = [];
    for (const reportDate of dates) {
      const result = await withJwtClockSkewRetry(async () => {
        const admin = createAdminClient();
        return runPromoterSalesmanOverlapEmailCycle(admin, {
          date: reportDate,
          force: forced,
          trigger: routeTrigger,
          env: {
            ...process.env,
            ...(forced ? { PROMOTER_SALESMAN_OVERLAP_EMAIL_FORCE: "true" } : {}),
            ...(String(to || "").trim() ? { PROMOTER_SALESMAN_OVERLAP_EMAIL_TEST_TO: String(to).trim() } : {}),
          },
        });
      });
      runs.push(result);
    }

    const last = runs[runs.length - 1] || {};
    return NextResponse.json({
      success: true,
      ...last,
      dates: runs.map((run) => run.date),
      runs,
      sentCount: runs.reduce((sum, run) => sum + (Number(run.sentCount) || 0), 0),
      lineCount: runs.reduce((sum, run) => sum + (Number(run.lineCount) || 0), 0),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: formatSupabaseError(error) || "Promoter salesman overlap email cycle failed.",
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
