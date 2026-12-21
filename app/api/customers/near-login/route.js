import { createClient } from "@supabase/supabase-js";
import { isCollectionOnlyAccess } from "../../../lib/moduleAccess.js";
import { findNearestCustomerPinNearLocation } from "../../../lib/collectorLoginNearCustomerServer.js";
import { COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS } from "../../../lib/collectorLoginNearCustomer.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function getAuthUser(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("Not authenticated");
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

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json({ success: false, error: "Server configuration is incomplete" }, { status: 500 });
    }

    const user = await getAuthUser(request);
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: profile } = await admin
      .from("profiles")
      .select("role,salesman_code")
      .eq("id", user.id)
      .maybeSingle();

    const collectionOnly = isCollectionOnlyAccess({
      role: profile?.role,
      salesmanCode: profile?.salesman_code,
      collectionOnlyMetadata: Boolean(user.user_metadata?.collection_only || user.app_metadata?.collection_only),
    });
    if (!collectionOnly) {
      return Response.json({ success: false, error: "Collector access is required." }, { status: 403 });
    }

    const url = new URL(request.url);
    const latitude = Number(url.searchParams.get("latitude"));
    const longitude = Number(url.searchParams.get("longitude"));
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return Response.json({ success: false, error: "Latitude and longitude are required." }, { status: 400 });
    }

    const result = await findNearestCustomerPinNearLocation(
      admin,
      { latitude, longitude },
      COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
    );

    return Response.json({
      success: true,
      nearCustomer: result.nearCustomer,
      nearest: result.nearest,
      thresholdMeters: COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
    });
  } catch (error) {
    const message = error?.message || "Unable to check nearby customers.";
    const status = /not authenticated|unable to verify/i.test(message) ? 401 : 400;
    return Response.json({ success: false, error: message }, { status });
  }
}
