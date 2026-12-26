import { NextResponse } from "next/server";
import { createHrAdminClient, syncHrDraftPresentDays } from "../../../lib/hr/hrServer.js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { getKsaDateString } from "../../../lib/workdayActivity.js";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function requestedDate(request) {
  const url = new URL(request.url);
  const date = String(url.searchParams.get("date") || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getKsaDateString();
}

export async function GET(request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const admin = createHrAdminClient();
    const result = await syncHrDraftPresentDays(admin, { today: requestedDate(request) });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error?.message || "Unable to update present and absent days." },
      { status: 500 },
    );
  }
}

export async function POST(request) {
  return GET(request);
}
