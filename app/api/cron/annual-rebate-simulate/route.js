import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { simulateCustomerAnnualRebate } from "../../../lib/annualRebateSchemeServer.js";

export const runtime = "nodejs";
export const maxDuration = 120;

async function readParams(request) {
  const url = new URL(request.url);
  const queryCustomer = url.searchParams.get("customerCode") || url.searchParams.get("customer");
  const queryYear = url.searchParams.get("year");
  if (String(request.method || "").toUpperCase() === "GET") {
    return {
      customerCode: queryCustomer || "1224",
      year: queryYear || "2026",
    };
  }
  try {
    const body = await request.json();
    return {
      customerCode: body?.customerCode || body?.customer || queryCustomer || "1224",
      year: body?.year || queryYear || "2026",
    };
  } catch {
    return {
      customerCode: queryCustomer || "1224",
      year: queryYear || "2026",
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

    const params = await readParams(request);
    const year = Number(params.year);
    if (!Number.isFinite(year)) throw new Error("year must be numeric.");

    const result = await simulateCustomerAnnualRebate(admin, {
      customerCode: params.customerCode,
      year,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error.message || "Annual rebate simulate failed." },
      { status: 500 },
    );
  }
}

export const GET = handleRequest;
export const POST = handleRequest;
