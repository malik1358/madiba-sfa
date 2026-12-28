import { createClient } from "@supabase/supabase-js";
import {
  appOnlyUserVersionKey,
  appRolloutDeviceFromUserAgent,
  appRolloutDeviceKey,
  evaluateAppOnlyWebBlock,
  isAppOnlyForcedUser,
  isAppRolloutTrackedUser,
  isPasswordSessionToken,
  parseAppRolloutDevice,
  parseUserApkVersion,
} from "../../../lib/appOnlyAccess.js";
import { loadAppOnlyPolicy } from "../../../lib/appOnlyAccessServer.js";
import { resolveCurrentSessionPlatform } from "../../../lib/authSessionLimit.js";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export async function POST(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json({ success: false, error: "Server configuration is incomplete" }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return Response.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }
    const token = authHeader.slice(7).trim();

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) {
      return Response.json({ success: false, error: "Unable to verify user session" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const platform = resolveCurrentSessionPlatform(request.headers.get("user-agent"), body?.platform);
    const passwordSession = isPasswordSessionToken(token);

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    const role = profile?.role || "";

    const forcedUser = isAppOnlyForcedUser(user.id);
    if ((!isAppRolloutTrackedUser(user.id, role) && !forcedUser) || !passwordSession) {
      return Response.json({ success: true, blocked: false, applies: false });
    }

    const versionKey = appOnlyUserVersionKey(user.id);
    const deviceKey = appRolloutDeviceKey(user.id);
    const { data: settingRows, error: versionError } = await admin
      .from("system_settings")
      .select("setting_key, setting_value")
      .in("setting_key", [versionKey, deviceKey]);
    if (versionError) throw versionError;
    const settingValue = (key) => (settingRows || []).find((row) => row.setting_key === key)?.setting_value;
    let installed = parseUserApkVersion(settingValue(versionKey));

    const device = platform === "android" ? "android" : appRolloutDeviceFromUserAgent(request.headers.get("user-agent"));
    if (device && device !== parseAppRolloutDevice(settingValue(deviceKey))) {
      // Device type only feeds the rollout report, so a failed save is ignored.
      await admin.from("system_settings").upsert({
        setting_key: deviceKey,
        setting_value: JSON.stringify({ device, recordedAt: new Date().toISOString() }),
      }, { onConflict: "setting_key" });
    }

    if (platform === "android") {
      const reported = parseUserApkVersion({ versionCode: body?.versionCode, versionName: body?.versionName });
      if (reported.versionCode && reported.versionCode !== installed.versionCode) {
        installed = { ...reported, recordedAt: new Date().toISOString() };
        const { error: saveError } = await admin.from("system_settings").upsert({
          setting_key: versionKey,
          setting_value: JSON.stringify(installed),
        }, { onConflict: "setting_key" });
        if (saveError) throw saveError;
      }
    }

    if (platform === "web" && !installed.versionCode && !forcedUser) {
      return Response.json({ success: true, applies: true, blocked: false, reason: "no_app_recorded" });
    }

    const policy = await loadAppOnlyPolicy(admin);
    const decision = evaluateAppOnlyWebBlock({
      enabled: policy.enabled,
      userId: user.id,
      role,
      platform,
      passwordSession,
      installedVersionCode: installed.versionCode,
      requiredVersionCode: policy.requiredVersionCode,
    });

    if (decision.blocked) {
      // Revoke only this browser session; the Android app session stays signed in.
      await admin.auth.admin.signOut(token, "local").catch(() => {});
    }

    return Response.json({
      success: true,
      applies: true,
      blocked: decision.blocked,
      reason: decision.reason,
      installedVersionCode: installed.versionCode,
      requiredVersionCode: policy.requiredVersionCode,
    });
  } catch (error) {
    return Response.json(
      { success: false, error: error.message || "Unable to check app access" },
      { status: 500 },
    );
  }
}
