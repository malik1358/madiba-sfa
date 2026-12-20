import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../lib/cronAuth.js";
import { runInactivityEmailCycle } from "../../../lib/inactivityEmailServer.js";
import { runInactivityPushCycle } from "../../../lib/inactivityPushServer.js";
import { flushDeferredTeamEmails } from "../../../lib/deferredTeamEmail.js";
import { runKpiUploadSummaryEmailCycle } from "../../../lib/kpiUploadSummaryEmailServer.js";
import { runRecoverUnsyncedSalesOrdersCycle } from "../../../lib/failedSalesOrderSyncServer.js";

export const runtime = "nodejs";
export const maxDuration = 120;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function handleRequest(request) {
  try {
    if (!isCronAuthorized(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const email = await runInactivityEmailCycle(admin);
    let deferred = { skipped: true, reason: "not_run", sent: 0, kept: 0 };
    try {
      deferred = await flushDeferredTeamEmails(admin);
    } catch (error) {
      deferred = { skipped: false, sent: 0, kept: 0, error: String(error?.message || error) };
    }
    let kpiUploadSummary = { skipped: true, reason: "not_run", sentCount: 0 };
    try {
      kpiUploadSummary = await runKpiUploadSummaryEmailCycle(admin, { trigger: "inactivity-cron" });
    } catch (error) {
      kpiUploadSummary = {
        skipped: false,
        sentCount: 0,
        error: String(error?.message || error),
      };
    }
    console.info("inactivity-email-cycle", JSON.stringify({
      reportDate: email?.reportDate || null,
      skipped: Boolean(email?.skipped),
      reason: email?.reason || null,
      checked: Number(email?.checked || 0),
      sent: Number(email?.sent || 0),
      loginRemindersSent: Number(email?.loginRemindersSent || 0),
      details: (email?.details || []).map((row) => ({
        userId: row.userId,
        kind: row.kind,
        status: row.status,
        reason: row.reason || null,
        slot: row.slot ?? null,
        idleMinutes: row.idleMinutes ?? null,
      })),
    }));

    let push;
    try {
      push = await runInactivityPushCycle(admin);
    } catch (error) {
      const message = error.message || "Inactivity push cycle failed.";
      if (String(message).includes("FIREBASE_SERVICE_ACCOUNT_JSON")) {
        push = {
          ok: true,
          skipped: true,
          reason: "fcm_misconfigured",
          error: message,
        };
      } else {
        throw error;
      }
    }

    let unsyncedOrders = { skipped: true, reason: "not_run", recoveredCount: 0 };
    try {
      unsyncedOrders = await runRecoverUnsyncedSalesOrdersCycle(admin, {
        origin: new URL(request.url).origin,
        cronSecret: process.env.CRON_SECRET,
      });
    } catch (error) {
      unsyncedOrders = {
        skipped: false,
        recoveredCount: 0,
        error: String(error?.message || error),
      };
    }

    return NextResponse.json({
      success: true,
      ...push,
      email,
      push,
      deferred,
      kpiUploadSummary,
      unsyncedOrders,
    });
  } catch (error) {
    const message = error.message || "Inactivity push cycle failed.";
    return NextResponse.json(
      { success: false, error: message },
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
