import { createClient } from "@supabase/supabase-js";
import { shouldRequireTransactionGps } from "../../../lib/moduleAccess.js";
import {
  CONTINUOUS_GPS_TOKEN_TTL_MS,
  isContinuousGpsUser,
} from "../../../lib/continuousGpsUsers.js";
import {
  NATIVE_GPS_PING_INTERVAL_MS,
  signNativeGpsToken,
} from "../../../lib/nativeGpsToken.js";
import { getKsaDateString } from "../../../lib/workdayActivity.js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function normalizeRole(value) {
  return String(value || "").trim().toLowerCase();
}

// Supabase query builders are thenable but do not always expose .catch().
async function upsertNativeGpsDiag(admin, userId, diag) {
  try {
    await admin.from("system_settings").upsert({
      setting_key: `native_gps_diag:${userId}`,
      setting_value: JSON.stringify({
        ...diag,
        recorded_at: new Date().toISOString(),
      }),
    }, { onConflict: "setting_key" });
  } catch {
    // Diagnostics must never block token issue.
  }
}

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete." },
        { status: 500 },
      );
    }

    const authHeader = request.headers.get("authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return Response.json(
        { success: false, error: "No authorization header provided." },
        { status: 401 },
      );
    }

    const jwt = authHeader.slice(7).trim();
    const userClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });

    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return Response.json(
        { success: false, error: "Unable to verify user session." },
        { status: 401 },
      );
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await request.json().catch(() => ({}));
    if (body?.diag && typeof body.diag === "object") {
      await upsertNativeGpsDiag(admin, user.id, body.diag);
      return Response.json({ success: true, diag_saved: true });
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role,is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) throw profileError;
    if (profile?.is_active === false) {
      return Response.json(
        { success: false, error: "User account is inactive." },
        { status: 403 },
      );
    }

    const continuous = isContinuousGpsUser(user.id);
    const role = normalizeRole(profile?.role);
    if (!continuous && !shouldRequireTransactionGps(role)) {
      await upsertNativeGpsDiag(admin, user.id, {
        step: "token_skipped",
        reason: "role_exempt",
        role,
      });
      return Response.json({
        success: true,
        skipped: true,
        reason: "role_exempt",
      });
    }

    const secret = process.env.NATIVE_GPS_TOKEN_SECRET || serviceKey;
    let signed;
    try {
      signed = signNativeGpsToken(
        continuous
          ? {
            userId: user.id,
            ksaDate: getKsaDateString(),
            expMs: Date.now() + CONTINUOUS_GPS_TOKEN_TTL_MS,
            secret,
          }
          : {
            userId: user.id,
            secret,
          },
      );
    } catch (signError) {
      await upsertNativeGpsDiag(admin, user.id, {
        step: "token_sign_error",
        continuous,
        role,
        error: String(signError?.message || signError),
      });
      throw signError;
    }

    const { token, expMs, ksaDate } = signed;

    await upsertNativeGpsDiag(admin, user.id, {
      step: "token_issued",
      continuous,
      role,
      ksa_date: ksaDate,
      expires_at: new Date(expMs).toISOString(),
    });

    return Response.json({
      success: true,
      token,
      ksa_date: ksaDate,
      expires_at: new Date(expMs).toISOString(),
      interval_ms: NATIVE_GPS_PING_INTERVAL_MS,
    });
  } catch (error) {
    return Response.json(
      { success: false, error: error.message || "Unable to issue native GPS token." },
      { status: 400 },
    );
  }
}
