import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { ingestHeartbeatSalesOrderPayloads } from "../../lib/failedSalesOrderSyncServer.js";
import { storeFailedSalesOrderSync } from "../../lib/failedSalesOrderSync.js";
import { normalizeHeartbeatPayload } from "../../lib/unsyncedSalesOrders.js";
import { upsertOfflineOrderQueueHeartbeat } from "../../lib/unsyncedSalesOrdersServer.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function getAuthUser(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("No authorization header provided");
  }
  const token = authHeader.slice(7);
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Unable to verify user session");
  return user;
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }
    const user = await getAuthUser(request);
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("salesman_code,salesman_name")
      .eq("id", user.id)
      .maybeSingle();

    const heartbeat = normalizeHeartbeatPayload({
      ...body,
      salesmanCode: body?.salesmanCode || profile?.salesman_code || "",
      salesmanName: body?.salesmanName || profile?.salesman_name || "",
      userId: user.id,
    }, { userId: user.id });

    for (const item of heartbeat.pending) {
      if (!item?.payload) continue;
      await storeFailedSalesOrderSync(admin, {
        userId: user.id,
        body: item.payload,
        lastError: item.lastError || "Phone queue heartbeat",
        source: "heartbeat",
      }).catch(() => null);
    }

    const origin = new URL(request.url).origin;
    const ingested = await ingestHeartbeatSalesOrderPayloads(admin, heartbeat, {
      origin,
      cronSecret: process.env.CRON_SECRET,
    }).catch(() => ({ syncedQueueIds: [], recovered: [] }));

    const remainingPending = heartbeat.pending.filter((item) => (
      !item.queueId || !ingested.syncedQueueIds.includes(item.queueId)
    ));
    const savedHeartbeat = {
      ...heartbeat,
      pending: remainingPending.map((item) => ({
        ...item,
        payload: undefined,
      })),
      pendingCount: remainingPending.length,
    };

    const saved = await upsertOfflineOrderQueueHeartbeat(admin, savedHeartbeat);
    return NextResponse.json({
      success: true,
      pendingCount: saved.pendingCount,
      reportedAt: heartbeat.reportedAt,
      syncedQueueIds: ingested.syncedQueueIds,
      recovered: ingested.recovered,
    });
  } catch (error) {
    const message = String(error?.message || error || "Heartbeat failed");
    const status = /authorization|session/i.test(message) ? 401 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
