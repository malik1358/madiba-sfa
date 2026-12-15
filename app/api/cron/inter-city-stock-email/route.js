import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  resolveInterCityStockEmailRouteTrigger,
  runInterCityStockEmailCycle,
} from "../../../lib/interCityStockEmailServer.js";
import { parseInterCityProbeCodes } from "../../../lib/interCityStockProbe.js";
import { probeInterCityStockItems } from "../../../lib/interCityStockTransferServer.js";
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
  const queryTo = url.searchParams.get("to");
  const queryDate = url.searchParams.get("date");
  const queryTrigger = url.searchParams.get("trigger");
  const queryCodes = url.searchParams.get("codes");
  const queryProbeOnly = url.searchParams.get("probeOnly");
  if (String(request.method || "").toUpperCase() === "GET") {
    return {
      force: queryForce,
      to: queryTo || "",
      date: queryDate || "",
      trigger: queryTrigger || "",
      codes: queryCodes || "",
      probeOnly: queryProbeOnly,
    };
  }
  try {
    const body = await request.json();
    return {
      force: body?.force ?? queryForce,
      to: body?.to || queryTo || "",
      date: body?.date || queryDate || "",
      trigger: body?.trigger || queryTrigger || "",
      codes: body?.codes ?? queryCodes ?? "",
      probeOnly: body?.probeOnly ?? queryProbeOnly,
    };
  } catch {
    return {
      force: queryForce,
      to: queryTo || "",
      date: queryDate || "",
      trigger: queryTrigger || "",
      codes: queryCodes || "",
      probeOnly: queryProbeOnly,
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
    const { force, to, date, trigger, codes, probeOnly } = await readParams(request);
    const forced = truthyFlag(force);
    const probeCodes = parseInterCityProbeCodes(codes);
    const probeOnlyMode = truthyFlag(probeOnly) && probeCodes.length > 0;

    if (probeOnlyMode) {
      const probe = await probeInterCityStockItems(admin, { codes: probeCodes });
      return NextResponse.json({
        success: true,
        trigger: "probe",
        skipped: true,
        reason: "probe_only",
        sentCount: 0,
        probe,
      });
    }

    const bypass = Boolean(
      String(to || "").trim()
      || forced
      || String(date || "").trim()
      || probeCodes.length > 0,
    );
    const held = teamEmailWindowSkip(new Date(), { bypass });
    if (held) return NextResponse.json(held);
    const result = await runInterCityStockEmailCycle(admin, {
      force: forced,
      date,
      env: {
        ...process.env,
        ...(forced ? { INTER_CITY_STOCK_EMAIL_FORCE: "true" } : {}),
        ...(String(to || "").trim()
          ? { INTER_CITY_STOCK_EMAIL_TEST_TO: String(to).trim() }
          : {}),
      },
    });
    const payload = {
      success: true,
      trigger: resolveInterCityStockEmailRouteTrigger({ date, force: forced, to, trigger }),
      ...result,
    };
    if (probeCodes.length) {
      payload.probe = await probeInterCityStockItems(admin, { codes: probeCodes });
    }
    return NextResponse.json(payload);
  } catch (error) {
    console.error("inter-city-stock-email failed:", error);
    return NextResponse.json({
      success: false,
      error: error?.message || "Inter-city stock email failed.",
    }, { status: 500 });
  }
}

export async function GET(request) {
  return handleRequest(request);
}

export async function POST(request) {
  return handleRequest(request);
}
