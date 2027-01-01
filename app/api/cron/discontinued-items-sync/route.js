import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { syncDiscontinuedItemsFromItemMasterSheet } from "../../../lib/discontinuedItemsSheetSync.js";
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
    const result = await syncDiscontinuedItemsFromItemMasterSheet(admin);
    try {
      await rebuildPreparedManagementReports(admin, { trigger: "discontinued", timeBudgetMs: 120000 });
    } catch (preparedError) {
      console.error("Prepared management reports after discontinued sync failed:", preparedError);
    }
    return json({
      success: true,
      items: result.master.items,
      master: result.master,
      summary: result.summary,
      updatedAt: result.updatedAt,
      sheetId: result.sheetId,
      sheetGid: result.sheetGid,
      source: result.source,
    });
  } catch (error) {
    console.error("Discontinued items sheet sync failed:", error?.message || error);
    return json({
      success: false,
      error: error?.message || "Unable to sync discontinued items from the item master sheet.",
    }, 500);
  }
}

export async function GET(request) {
  return handle(request);
}

export async function POST(request) {
  return handle(request);
}
