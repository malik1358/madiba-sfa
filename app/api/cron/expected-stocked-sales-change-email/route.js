import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  resolveExpectedStockedSalesChangeEmailRouteTrigger,
  runExpectedStockedSalesChangeEmailCycle,
} from "../../../lib/expectedStockedSalesChangeEmailServer.js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { teamEmailWindowSkip } from "../../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 300;

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

async function readParams(request) {
  const url = new URL(request.url);
  const queryForce = url.searchParams.get("force");
  const querySample = url.searchParams.get("sample");
  const queryTo = url.searchParams.get("to");
  const queryDate = url.searchParams.get("date");
  const queryTrigger = url.searchParams.get("trigger");
  const queryReplayBefore = url.searchParams.get("replayBefore");
  const queryPreviousDate = url.searchParams.get("previousDate");
  if (String(request.method || "").toUpperCase() === "GET") {
    return {
      force: queryForce,
      sample: querySample,
      to: queryTo || "",
      date: queryDate || "",
      trigger: queryTrigger || "",
      replayBefore: queryReplayBefore || "",
      previousDate: queryPreviousDate || "",
    };
  }
  try {
    const body = await request.json();
    return {
      force: body?.force ?? queryForce,
      sample: body?.sample ?? querySample,
      to: body?.to || queryTo || "",
      date: body?.date || queryDate || "",
      trigger: body?.trigger || queryTrigger || "",
      replayBefore: body?.replayBefore || queryReplayBefore || "",
      previousDate: body?.previousDate || queryPreviousDate || "",
    };
  } catch {
    return {
      force: queryForce,
      sample: querySample,
      to: queryTo || "",
      date: queryDate || "",
      trigger: queryTrigger || "",
      replayBefore: queryReplayBefore || "",
      previousDate: queryPreviousDate || "",
    };
  }
}

async function handleRequest(request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Server configuration is incomplete.");
    const admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { force, sample, to, date, trigger, replayBefore, previousDate } = await readParams(request);
    const forced = truthyFlag(force);
    const sampleSend = truthyFlag(sample);
    const replay = String(replayBefore || "").trim();
    const bypass = Boolean(
      String(to || "").trim() || forced || sampleSend || String(date || "").trim() || replay,
    );
    const held = teamEmailWindowSkip(new Date(), { bypass });
    if (held) return NextResponse.json(held);
    const result = await runExpectedStockedSalesChangeEmailCycle(admin, {
      force: forced,
      sample: sampleSend,
      date,
      importedBefore: replay,
      previousAsOf: String(previousDate || "").trim(),
      env: {
        ...process.env,
        ...(forced ? { EXPECTED_STOCKED_SALES_CHANGE_EMAIL_FORCE: "true" } : {}),
        ...(sampleSend ? { EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SAMPLE: "true" } : {}),
        ...(String(to || "").trim()
          ? { EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TEST_TO: String(to).trim() }
          : {}),
      },
    });
    return NextResponse.json({
      success: true,
      trigger: resolveExpectedStockedSalesChangeEmailRouteTrigger({
        date,
        force: forced,
        sample: sampleSend,
        to,
        trigger,
      }),
      ...result,
    });
  } catch (error) {
    console.error("Expected Stocked Sales change email failed:", error?.message || error);
    return NextResponse.json({
      success: false,
      error: error.message || "Expected Stocked Sales change email failed.",
    }, { status: 500 });
  }
}

export const GET = handleRequest;
export const POST = handleRequest;
