import { createClient } from "@supabase/supabase-js";
import { canViewManagementReports } from "../../lib/moduleAccess.js";
import { buildDailyWorkingHoursReport } from "../../lib/dailyWorkingHoursReportServer.js";
import { getKsaDateString } from "../../lib/workdayActivity.js";
import { parseMultiSelectParam } from "../../lib/multiSelect.js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const maxDuration = 60;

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

async function getProfile(admin, userId) {
  const { data, error } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name,email")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("No profile found for this user");
  return data;
}

function canViewAllUsers(profile) {
  const role = String(profile?.role || "").toLowerCase().replace(/_/g, "-");
  return canViewManagementReports(role) || role === "collector";
}

function parseReportDate(value) {
  const date = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Invalid report date. Use YYYY-MM-DD.");
  }
  return date;
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return Response.json(
        { success: false, error: "Server configuration is incomplete" },
        { status: 500 },
      );
    }

    const user = await getAuthUser(request);
    const url = new URL(request.url);
    const date = parseReportDate(url.searchParams.get("date") || getKsaDateString());
    const userIds = parseMultiSelectParam(url.searchParams.getAll("userId"));

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const profile = await getProfile(admin, user.id);
    const viewAll = canViewAllUsers(profile);
    const userIdFilter = userIds.length ? userIds : (!viewAll ? user.id : "");

    if (!viewAll && userIds.some((id) => id !== user.id)) {
      return Response.json(
        { success: false, error: "Not authorized to view other users" },
        { status: 403 },
      );
    }

    // Salesmen are not granted the module; keep API aligned with moduleAccess.
    if (!viewAll) {
      return Response.json(
        { success: false, error: "Not authorized" },
        { status: 403 },
      );
    }

    const report = await buildDailyWorkingHoursReport(admin, {
      date,
      userIdFilter,
    });

    return Response.json({ success: true, report });
  } catch (error) {
    return Response.json(
      { success: false, error: error.message || "Unable to load working hours" },
      { status: 400 },
    );
  }
}
